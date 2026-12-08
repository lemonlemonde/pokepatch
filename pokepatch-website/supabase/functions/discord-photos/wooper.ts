/**
 * "wooper" — upload before/after restoration photos onto an order card.
 *
 * Flow: post images in chat → right-click message → Apps → wooper → modal
 * (before/after, order / card / optional append). Default is replace
 * that side's photos. Check **Append** to add the message's images after the
 * ones already on that side. Replace keeps the old files for 7 days and
 * puts an **Undo replace** button on the result.
 *
 * DB trigger flips card/order status on first after → completed (order →
 * ready when all active cards are done). Before photos are upload-only.
 * The customer is emailed only when the *order* status changes (not
 * per-card flips).
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getServiceClient } from "../_shared/adminSession.ts";
import {
  ButtonStyle,
  CallbackType,
  EPHEMERAL,
  actionRow,
  button,
  checkboxGroup,
  collectModalFields,
  editOriginal,
  ephemeralReply,
  fieldValue,
  fieldValues,
  json,
  labeled,
  radioGroup,
  textInput,
  type Interaction,
  type Json,
} from "../_shared/discord.ts";
import {
  customerOrderStatusLabel,
  notifyOrderStatusAfterChange,
  snapshotFromOrderRow,
} from "../_shared/orderStatusNotify.ts";
import { BUCKET } from "../_shared/discordOrderMessages.ts";
import {
  OWNER_ORDER_DISPLAY_ID,
  isAllowedOrderDisplayId,
  isOwnerOrderDisplayId,
} from "../_shared/ownerOrder.ts";

const PENDING_PREFIX = "wooper-pending/";
const UNDO_PREFIX = "wooper-undo/";
const MAX_IMAGE_UPLOAD_BYTES = 15 * 1024 * 1024;
/** Match admin MAX_ADMIN_PHOTOS_PER_CARD — per side (before or after). */
const MAX_PHOTOS_PER_SIDE = 20;
/** Cap auto-created slots on the owner portfolio so a typo can't flood cards. */
const MAX_OWNER_CARD_INDEX = 100;
const IMMUTABLE_CACHE_CONTROL = "604800";
/** Replaced photos stay recoverable from the Discord result button. */
const UNDO_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const WOOPER_MODAL_PREFIX = "wooper:";
export const WOOPER_UNDO_PREFIX = "wooper-undo:";

/** Replace/append on a side includes these legacy types in that group. */
const SIDE_IMAGE_TYPES: Record<string, string[]> = {
  before: ["before", "progress_front", "progress_back"],
  after: ["after", "final_front", "final_back"],
};

/** Customer-facing labels — keep in sync with src/lib/orderStatus.js. */
const CARD_STATUS_LABEL: Record<string, string> = {
  todo: "In queue",
  in_progress: "In progress",
  completed: "Completed",
  canceled: "Canceled",
};

type DiscordAttachment = {
  id: string;
  filename: string;
  url: string;
  content_type?: string | null;
  size?: number | null;
};

function normalizeCardStatus(value: unknown): string {
  const status = String(value ?? "").trim().toLowerCase();
  if (status === "cancelled") return "canceled";
  if (
    status === "todo" ||
    status === "in_progress" ||
    status === "completed" ||
    status === "canceled"
  ) {
    return status;
  }
  return "todo";
}

function cardStatusLabel(status: string): string {
  return CARD_STATUS_LABEL[normalizeCardStatus(status)] ?? status;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
}

/** Storage objects to remove for a photo: the original plus any derived thumb. */
function storagePathsFor(storagePath: string): string[] {
  if (storagePath.endsWith(".thumb.webp")) return [storagePath];
  return [storagePath, `${storagePath}.thumb.webp`];
}

type SidePhotoRow = {
  id: unknown;
  storage_path: unknown;
  sort_order?: unknown;
  image_type?: unknown;
};

type UndoPhoto = {
  image_type: string;
  storage_path: string;
  sort_order: number;
};

type UndoNewPhoto = {
  id: number;
  storage_path: string;
};

type UndoBatch = {
  version: 1;
  undoId: string;
  createdAt: string;
  expiresAt: string;
  cardId: string;
  side: string;
  orderDisplayId: number;
  cardIndex: number;
  cardName: string;
  oldPhotos: UndoPhoto[];
  newPhotos: UndoNewPhoto[];
};

async function existingSidePhotos(
  supabase: SupabaseClient,
  cardId: string,
  side: string
): Promise<SidePhotoRow[]> {
  const { data, error } = await supabase
    .from("card_images")
    .select("id, storage_path, sort_order, image_type")
    .eq("card_id", cardId)
    .in("image_type", SIDE_IMAGE_TYPES[side]);
  if (error) throw error;
  return data ?? [];
}

/** Next `before-N-` / `after-N-` index that won't collide with existing paths. */
function nextPhotoIndex(paths: string[], side: string): number {
  const re = new RegExp(`(?:^|/)${side}-(\\d+)-`);
  let max = paths.length;
  for (const path of paths) {
    const match = path.match(re);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max + 1;
}

function undoMetaPath(undoId: string): string {
  return `${UNDO_PREFIX}${undoId}.json`;
}

function undoFilePath(undoId: string, originalPath: string): string {
  return `${UNDO_PREFIX}${undoId}/${originalPath}`;
}

function latestUndoPointerPath(cardId: string, side: string): string {
  return `${UNDO_PREFIX}latest/${cardId}/${side}.json`;
}

function undoButtonRow(undoId: string) {
  return actionRow([
    button({
      customId: `${WOOPER_UNDO_PREFIX}${undoId}`,
      label: "Undo replace",
      style: ButtonStyle.DANGER,
    }),
  ]);
}

async function wooperResult(
  applicationId: string,
  token: string,
  content: string,
  undoId?: string | null
): Promise<void> {
  if (!undoId) {
    await editOriginal(applicationId, token, content);
    return;
  }
  await editOriginal(applicationId, token, {
    content,
    components: [undoButtonRow(undoId)],
  });
}

function isMissingStorageError(error: {
  message?: string;
  statusCode?: string | number;
}): boolean {
  const status = String(error.statusCode ?? "");
  const message = String(error.message ?? "");
  return status === "404" || /not found|does not exist/i.test(message);
}

async function moveStorageObject(
  supabase: SupabaseClient,
  fromPath: string,
  toPath: string,
  required: boolean
): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).move(fromPath, toPath);
  if (!error) return;
  if (!required && isMissingStorageError(error)) return;
  throw error;
}

async function loadUndoBatch(
  supabase: SupabaseClient,
  undoId: string
): Promise<UndoBatch | null> {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .download(undoMetaPath(undoId));
  if (error || !data) return null;
  try {
    const parsed = JSON.parse(await data.text()) as UndoBatch;
    if (parsed?.version !== 1 || parsed.undoId !== undoId) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function saveUndoBatch(
  supabase: SupabaseClient,
  batch: UndoBatch
): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).upload(
    undoMetaPath(batch.undoId),
    new TextEncoder().encode(JSON.stringify(batch)),
    {
      upsert: true,
      contentType: "application/json",
      cacheControl: "60",
    }
  );
  if (error) throw error;
}

async function discardUndoBatch(
  supabase: SupabaseClient,
  undoId: string
): Promise<void> {
  const batch = await loadUndoBatch(supabase, undoId);
  const paths = [undoMetaPath(undoId)];
  for (const photo of batch?.oldPhotos ?? []) {
    paths.push(...storagePathsFor(undoFilePath(undoId, photo.storage_path)));
  }
  const { error } = await supabase.storage.from(BUCKET).remove(paths);
  if (error) {
    console.error("wooper undo discard failed", error, paths);
  }
}

async function loadLatestUndoId(
  supabase: SupabaseClient,
  cardId: string,
  side: string
): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .download(latestUndoPointerPath(cardId, side));
  if (error || !data) return null;
  try {
    const parsed = JSON.parse(await data.text()) as { undoId?: string };
    return UUID_RE.test(parsed.undoId ?? "") ? String(parsed.undoId) : null;
  } catch {
    return null;
  }
}

async function saveLatestUndoId(
  supabase: SupabaseClient,
  cardId: string,
  side: string,
  undoId: string
): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).upload(
    latestUndoPointerPath(cardId, side),
    new TextEncoder().encode(JSON.stringify({ undoId })),
    {
      upsert: true,
      contentType: "application/json",
      cacheControl: "60",
    }
  );
  if (error) throw error;
}

async function clearLatestUndoId(
  supabase: SupabaseClient,
  cardId: string,
  side: string,
  undoId: string
): Promise<void> {
  const current = await loadLatestUndoId(supabase, cardId, side);
  if (current !== undoId) return;
  await supabase.storage
    .from(BUCKET)
    .remove([latestUndoPointerPath(cardId, side)])
    .catch(() => {});
}

/** Move this side's photos aside (not delete) so replace can be undone. */
async function archiveSideForUndo(
  supabase: SupabaseClient,
  params: {
    cardId: string;
    side: string;
    orderDisplayId: number;
    cardIndex: number;
    cardName: string;
  }
): Promise<{ count: number; undoId: string; batch: UndoBatch } | null> {
  const existing = await existingSidePhotos(
    supabase,
    params.cardId,
    params.side
  );
  if (existing.length === 0) return null;

  const previousUndoId = await loadLatestUndoId(
    supabase,
    params.cardId,
    params.side
  );
  if (previousUndoId) await discardUndoBatch(supabase, previousUndoId);

  const undoId = crypto.randomUUID();
  const now = Date.now();
  const oldPhotos: UndoPhoto[] = existing.map((row) => ({
    image_type: String(row.image_type ?? params.side),
    storage_path: String(row.storage_path),
    sort_order: Number(row.sort_order) || 0,
  }));
  const batch: UndoBatch = {
    version: 1,
    undoId,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + UNDO_TTL_MS).toISOString(),
    cardId: params.cardId,
    side: params.side,
    orderDisplayId: params.orderDisplayId,
    cardIndex: params.cardIndex,
    cardName: params.cardName,
    oldPhotos,
    newPhotos: [],
  };
  await saveUndoBatch(supabase, batch);

  for (const photo of oldPhotos) {
    await moveStorageObject(
      supabase,
      photo.storage_path,
      undoFilePath(undoId, photo.storage_path),
      true
    );
    const thumb = `${photo.storage_path}.thumb.webp`;
    if (thumb !== photo.storage_path) {
      await moveStorageObject(
        supabase,
        thumb,
        undoFilePath(undoId, thumb),
        false
      );
    }
  }

  const { error: deleteError } = await supabase
    .from("card_images")
    .delete()
    .in(
      "id",
      existing.map((row) => row.id)
    );
  if (deleteError) throw deleteError;

  await saveLatestUndoId(supabase, params.cardId, params.side, undoId);
  return { count: existing.length, undoId, batch };
}

function imageAttachmentsFromMessage(
  message: Json | undefined
): DiscordAttachment[] {
  const raw = (message?.attachments ?? []) as DiscordAttachment[];
  return raw.filter((attachment) => {
    const type = String(attachment.content_type ?? "").toLowerCase();
    if (type) return type.startsWith("image/");
    return /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(attachment.filename ?? "");
  });
}

function wooperModal(pendingId: string, imageCount: number): Json {
  return {
    type: CallbackType.MODAL,
    data: {
      custom_id: `${WOOPER_MODAL_PREFIX}${pendingId}`,
      title: `Upload ${imageCount} photo(s)`,
      components: [
        labeled(
          "Side",
          radioGroup({
            customId: "side",
            required: true,
            options: [
              { value: "before", label: "Before" },
              { value: "after", label: "After" },
            ],
          }),
          "Tap one"
        ),
        labeled(
          "Order number",
          textInput({
            customId: "order",
            required: true,
            placeholder: "e.g. 42 or -1 (my cards)",
            maxLength: 10,
          })
        ),
        labeled(
          "Card number in order",
          textInput({
            customId: "card",
            required: true,
            placeholder: "1 = first card",
            maxLength: 4,
          }),
          "1 = first card in the order"
        ),
        labeled(
          "Append to existing photos",
          checkboxGroup({
            customId: "append",
            options: [
              {
                value: "yes",
                label: "Append",
                description: "Keep current photos; add these after them",
              },
            ],
          }),
          "Unchecked replaces that side. Undo is on the result for 7 days."
        ),
      ],
    },
  };
}

async function savePendingAttachments(
  files: DiscordAttachment[]
): Promise<string> {
  const pendingId = crypto.randomUUID();
  const supabase = getServiceClient();
  const path = `${PENDING_PREFIX}${pendingId}.json`;
  const payload = JSON.stringify({
    attachments: files.map((file) => ({
      id: file.id,
      filename: file.filename,
      url: file.url,
      content_type: file.content_type ?? null,
      size: file.size ?? null,
    })),
  });
  const { error } = await supabase.storage.from(BUCKET).upload(
    path,
    new TextEncoder().encode(payload),
    {
      upsert: false,
      contentType: "application/json",
      cacheControl: "60",
    }
  );
  if (error) throw error;
  return pendingId;
}

async function loadPendingAttachments(
  pendingId: string
): Promise<DiscordAttachment[]> {
  const supabase = getServiceClient();
  const path = `${PENDING_PREFIX}${pendingId}.json`;
  const { data, error } = await supabase.storage.from(BUCKET).download(path);
  if (error || !data) {
    throw new Error("Upload session expired. Right-click the photos again.");
  }
  const text = await data.text();
  const parsed = JSON.parse(text) as { attachments?: DiscordAttachment[] };
  return parsed.attachments ?? [];
}

async function clearPending(pendingId: string): Promise<void> {
  const supabase = getServiceClient();
  await supabase.storage
    .from(BUCKET)
    .remove([`${PENDING_PREFIX}${pendingId}.json`])
    .catch(() => {});
}

async function uploadAttachments(params: {
  applicationId: string;
  token: string;
  orderDisplayId: number;
  cardIndex: number;
  /** `before` or `after`. */
  side: string;
  /** Keep existing photos on that side and add these after them. */
  append: boolean;
  files: DiscordAttachment[];
}): Promise<void> {
  const {
    applicationId,
    token,
    orderDisplayId,
    cardIndex,
    side,
    append,
    files,
  } = params;

  let undoId: string | null = null;
  let undoBatch: UndoBatch | null = null;
  try {
    if (!isAllowedOrderDisplayId(orderDisplayId)) {
      await editOriginal(applicationId, token, "Invalid order number.");
      return;
    }
    if (
      !Number.isFinite(cardIndex) ||
      cardIndex < 1 ||
      !Number.isInteger(cardIndex)
    ) {
      await editOriginal(
        applicationId,
        token,
        "Card must be a 1-based index within the order (1, 2, 3…)."
      );
      return;
    }
    if (!(side in SIDE_IMAGE_TYPES)) {
      await editOriginal(
        applicationId,
        token,
        "Pick **Before** or **After**."
      );
      return;
    }
    if (files.length === 0) {
      await editOriginal(applicationId, token, "No images found on that message.");
      return;
    }

    const supabase = getServiceClient();
    const ownerPortfolio = isOwnerOrderDisplayId(orderDisplayId);

    const { data: order, error: orderError } = await supabase
      .from("orders")
      .select(
        "id, display_id, status, pending_kind, delivery_method, customer_email, user_id"
      )
      .eq("display_id", orderDisplayId)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order) {
      await editOriginal(
        applicationId,
        token,
        ownerPortfolio
          ? `My cards order (#${OWNER_ORDER_DISPLAY_ID}) is missing. Run migrations.`
          : `Order #${orderDisplayId} not found.`
      );
      return;
    }

    const fromOrder = snapshotFromOrderRow(order);
    const fromOrderLabel = customerOrderStatusLabel(
      order.status,
      order.pending_kind,
      order.delivery_method,
    );

    let { data: cards, error: cardsError } = await supabase
      .from("cards")
      .select("id, card_name, sort_order, status")
      .eq("order_id", order.id)
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (cardsError) throw cardsError;

    const orderLabel = ownerPortfolio
      ? `My cards (**#${OWNER_ORDER_DISPLAY_ID}**)`
      : `Order **#${orderDisplayId}**`;

    // Owner portfolio: create missing card slots through N so Discord-only
    // uploads never need a pre-created customer order.
    if (ownerPortfolio && cardIndex > (cards?.length ?? 0)) {
      if (cardIndex > MAX_OWNER_CARD_INDEX) {
        await editOriginal(
          applicationId,
          token,
          `Card number too high for my cards (max ${MAX_OWNER_CARD_INDEX}).`
        );
        return;
      }
      const existingCount = cards?.length ?? 0;
      const toInsert = [];
      for (let n = existingCount + 1; n <= cardIndex; n += 1) {
        toInsert.push({
          id: crypto.randomUUID(),
          order_id: order.id,
          card_name: `My card ${n}`,
          sort_order: n - 1,
          damage_tags: [],
          status: "todo",
        });
      }
      const { error: insertCardsError } = await supabase
        .from("cards")
        .insert(toInsert);
      if (insertCardsError) throw insertCardsError;

      const reloaded = await supabase
        .from("cards")
        .select("id, card_name, sort_order, status")
        .eq("order_id", order.id)
        .order("sort_order", { ascending: true })
        .order("id", { ascending: true });
      if (reloaded.error) throw reloaded.error;
      cards = reloaded.data;
    }

    const card = (cards ?? [])[cardIndex - 1];
    if (!card) {
      await editOriginal(
        applicationId,
        token,
        `${orderLabel} has ${cards?.length ?? 0} card(s); card ${cardIndex} is out of range.`
      );
      return;
    }

    const cardLabel = (card.card_name || `Card ${cardIndex}`).trim();
    const cardId = String(card.id);
    const fromCardStatus = normalizeCardStatus(card.status);

    // Replace archives lazily, once the first new photo has downloaded, so a
    // dead CDN link can't leave the side empty. Old files stay under
    // wooper-undo/ for the Undo button. Append leaves existing rows.
    let replaced: number | null = null;
    let existingPhotoCount = 0;
    let remainingSlots = MAX_PHOTOS_PER_SIDE;
    let nextIndex = 1;
    let nextSortOrder = 0;
    if (append) {
      const existing = await existingSidePhotos(supabase, cardId, side);
      existingPhotoCount = existing.length;
      remainingSlots = Math.max(0, MAX_PHOTOS_PER_SIDE - existingPhotoCount);
      nextIndex = nextPhotoIndex(
        existing.map((row) => String(row.storage_path)),
        side
      );
      nextSortOrder =
        existing.reduce(
          (max, row) => Math.max(max, Number(row.sort_order) || 0),
          -1
        ) + 1;
      if (remainingSlots === 0) {
        await editOriginal(
          applicationId,
          token,
          `${orderLabel} · ${cardLabel} already has **${existingPhotoCount}** ${side} photo(s) (max ${MAX_PHOTOS_PER_SIDE}). Nothing appended.`
        );
        return;
      }
    }
    let uploaded = 0;
    const errors: string[] = [];
    const toUpload = files.slice(0, remainingSlots);
    if (files.length > toUpload.length) {
      errors.push(
        `max ${MAX_PHOTOS_PER_SIDE} ${side} photos; skipped ${files.length - toUpload.length}`
      );
    }

    for (const attachment of toUpload) {
      const filename = attachment.filename || `photo-${nextIndex}.jpg`;
      let bytes: Uint8Array;
      let declaredType = "";
      let downloadedContentType = "";
      try {
        declaredType = String(attachment.content_type ?? "");
        if (declaredType && !declaredType.startsWith("image/")) {
          errors.push(`${filename}: not an image`);
          continue;
        }
        if (
          typeof attachment.size === "number" &&
          attachment.size > MAX_IMAGE_UPLOAD_BYTES
        ) {
          errors.push(`${filename}: too large (max 15MB)`);
          continue;
        }

        const download = await fetch(attachment.url);
        if (!download.ok) {
          errors.push(`${filename}: download failed (${download.status})`);
          continue;
        }
        bytes = new Uint8Array(await download.arrayBuffer());
        if (bytes.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
          errors.push(`${filename}: too large (max 15MB)`);
          continue;
        }
        downloadedContentType = download.headers.get("content-type") || "";
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push(`${filename}: ${message}`);
        continue;
      }

      // Archive is not a per-file skip: a failed move must stop the replace.
      if (!append && replaced === null) {
        const archived = await archiveSideForUndo(supabase, {
          cardId,
          side,
          orderDisplayId,
          cardIndex,
          cardName: cardLabel,
        });
        replaced = archived?.count ?? 0;
        undoId = archived?.undoId ?? null;
        undoBatch = archived?.batch ?? null;
      }

      try {
        const path =
          `order-${order.id}/card-${card.id}/${side}-${nextIndex}-${sanitizeFilename(filename)}`;
        const contentType =
          declaredType || downloadedContentType || "application/octet-stream";

        const { error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(path, bytes, {
            // Replace just archived the side; overwrite lingering objects.
            // Append must not clobber an existing photo at the same path.
            upsert: !append,
            contentType,
            cacheControl: IMMUTABLE_CACHE_CONTROL,
          });
        if (uploadError) throw uploadError;

        const { data: inserted, error: insertError } = await supabase
          .from("card_images")
          .insert({
            card_id: card.id,
            image_type: side,
            storage_path: path,
            sort_order: nextSortOrder,
          })
          .select("id, storage_path")
          .single();
        if (insertError) {
          await supabase.storage.from(BUCKET).remove([path]).catch(() => {});
          throw insertError;
        }
        if (undoBatch && inserted?.id != null) {
          undoBatch.newPhotos.push({
            id: Number(inserted.id),
            storage_path: String(inserted.storage_path ?? path),
          });
        }

        uploaded += 1;
        nextIndex += 1;
        nextSortOrder += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push(`${filename}: ${message}`);
      }
    }

    if (undoBatch) {
      await saveUndoBatch(supabase, undoBatch);
    }

    const lines = [
      uploaded > 0
        ? `Uploaded **${uploaded}** ${side} photo(s) → ${orderLabel} · ${cardLabel} (card ${cardIndex}).`
        : `No photos uploaded for ${orderLabel} · ${cardLabel}.`,
    ];

    // DB trigger flips card/order status on after → completed (order → ready
    // when every active card is done). Before photos are upload-only.
    // Customer email only when the *order* status changes — not for mid-job
    // per-card flips.
    if (uploaded > 0) {
      const [{ data: cardAfter }, { data: orderAfter }] = await Promise.all([
        supabase.from("cards").select("status").eq("id", cardId).maybeSingle(),
        supabase
          .from("orders")
          .select(
            "id, display_id, status, pending_kind, delivery_method, customer_email, user_id"
          )
          .eq("id", String(order.id))
          .maybeSingle(),
      ]);
      const toCardStatus = normalizeCardStatus(cardAfter?.status);
      const toOrderLabel = customerOrderStatusLabel(
        orderAfter?.status ?? order.status,
        orderAfter?.pending_kind ?? order.pending_kind,
        orderAfter?.delivery_method ?? order.delivery_method,
      );

      if (fromCardStatus !== toCardStatus) {
        lines.push(
          `Card **${cardStatusLabel(fromCardStatus)}** → **${cardStatusLabel(toCardStatus)}**.`
        );
      }
      if (fromOrderLabel !== toOrderLabel) {
        lines.push(
          `Order **${fromOrderLabel}** → **${toOrderLabel}**.`
        );
      }

      if (fromOrderLabel !== toOrderLabel && !ownerPortfolio) {
        const notifyResult = await notifyOrderStatusAfterChange(
          supabase,
          String(order.id),
          fromOrder,
        );
        if (notifyResult.error) {
          lines.push(`Customer notify failed: ${notifyResult.error}`);
        } else if (
          notifyResult.sent ||
          notifyResult.skipped === "already_notified"
        ) {
          lines.push("Customer notified.");
        } else if (notifyResult.skipped === "no_email") {
          lines.push("Customer not notified (no email on order).");
        }
      }
    }

    if (append && uploaded > 0) {
      lines.push(
        `Appended to **${existingPhotoCount}** existing ${side} photo(s) (now **${existingPhotoCount + uploaded}**).`
      );
    }
    if (replaced) {
      lines.push(`Replaced ${replaced} previous ${side} photo(s).`);
      if (undoId) {
        lines.push("Tap **Undo replace** within 7 days to put them back.");
      }
    }
    if (errors.length > 0) {
      lines.push(`Issues: ${errors.join("; ")}`);
    }
    await wooperResult(applicationId, token, lines.join("\n"), undoId);
  } catch (err) {
    console.error("wooper failed", err);
    const message = err instanceof Error ? err.message : String(err);
    const extra = undoId
      ? "\nPrevious photos were moved aside — tap **Undo replace** to restore them."
      : "";
    await wooperResult(
      applicationId,
      token,
      `Upload failed: ${message}${extra}`,
      undoId
    );
  }
}

function parseUndoId(customId: string): string | null {
  if (!customId.startsWith(WOOPER_UNDO_PREFIX)) return null;
  const id = customId.slice(WOOPER_UNDO_PREFIX.length);
  return UUID_RE.test(id) ? id : null;
}

async function restoreUndoBatch(
  supabase: SupabaseClient,
  batch: UndoBatch
): Promise<{ restored: number; removed: number }> {
  const newIds = batch.newPhotos
    .map((photo) => photo.id)
    .filter((id) => Number.isFinite(id));
  if (newIds.length > 0) {
    const { error: deleteError } = await supabase
      .from("card_images")
      .delete()
      .in("id", newIds);
    if (deleteError) throw deleteError;
    const newPaths = batch.newPhotos.flatMap((photo) =>
      storagePathsFor(photo.storage_path)
    );
    const { error: removeError } = await supabase.storage
      .from(BUCKET)
      .remove(newPaths);
    if (removeError) {
      console.error("wooper undo remove new photos failed", removeError, newPaths);
    }
  }

  for (const photo of batch.oldPhotos) {
    try {
      await moveStorageObject(
        supabase,
        undoFilePath(batch.undoId, photo.storage_path),
        photo.storage_path,
        true
      );
    } catch (err) {
      // Retry after a partial undo: the object is already back at the live path.
      if (!isMissingStorageError(err as { message?: string })) throw err;
    }
    const thumb = `${photo.storage_path}.thumb.webp`;
    if (thumb !== photo.storage_path) {
      await moveStorageObject(
        supabase,
        undoFilePath(batch.undoId, thumb),
        thumb,
        false
      );
    }
  }

  const existing = await existingSidePhotos(supabase, batch.cardId, batch.side);
  const existingPaths = new Set(
    existing.map((row) => String(row.storage_path))
  );
  const toInsert = batch.oldPhotos.filter(
    (photo) => !existingPaths.has(photo.storage_path)
  );
  if (toInsert.length > 0) {
    const { error: insertError } = await supabase.from("card_images").insert(
      toInsert.map((photo) => ({
        card_id: batch.cardId,
        image_type: photo.image_type,
        storage_path: photo.storage_path,
        sort_order: photo.sort_order,
      }))
    );
    if (insertError) throw insertError;
  }

  await clearLatestUndoId(supabase, batch.cardId, batch.side, batch.undoId);
  await discardUndoBatch(supabase, batch.undoId);
  return { restored: batch.oldPhotos.length, removed: batch.newPhotos.length };
}

/** Message command (right-click message → Apps → wooper) or legacy slash. */
export async function handleWooperCommand(interaction: Interaction): Promise<Response> {
  const data = (interaction.data ?? {}) as Json;
  const commandType = Number(data.type ?? 1);

  if (commandType !== 3) {
    return ephemeralReply(
      "Post your photos in chat, then **right-click the message → Apps → wooper** and pick before or after plus order / card (check **Append** to add instead of replace)."
    );
  }

  const targetId = String(data.target_id ?? "");
  const resolved = (data.resolved ?? {}) as Json;
  const messages = (resolved.messages ?? {}) as Record<string, Json>;
  const message = messages[targetId];
  const files = imageAttachmentsFromMessage(message);

  if (files.length === 0) {
    return ephemeralReply(
      "That message has no images. Attach photos in chat first, then right-click → Apps → wooper."
    );
  }

  try {
    const pendingId = await savePendingAttachments(files);
    return json(wooperModal(pendingId, files.length));
  } catch (err) {
    console.error("wooper pending save failed", err);
    return ephemeralReply("Couldn't start upload. Try again.");
  }
}

async function processWooperModal(interaction: Interaction): Promise<void> {
  const applicationId = String(interaction.application_id ?? "");
  const token = String(interaction.token ?? "");
  const data = (interaction.data ?? {}) as Json;
  const customId = String(data.custom_id ?? "");
  const pendingId = customId.startsWith(WOOPER_MODAL_PREFIX)
    ? customId.slice(WOOPER_MODAL_PREFIX.length)
    : "";

  try {
    if (!pendingId) {
      await editOriginal(applicationId, token, "Invalid upload session.");
      return;
    }

    const fields = collectModalFields(data.components);
    const orderDisplayId = Number(fieldValue(fields, "order"));
    const cardIndex = Number(fieldValue(fields, "card"));
    const side = (
      fieldValue(fields, "side") || fieldValues(fields, "side")[0] || ""
    ).toLowerCase();
    const append = fieldValues(fields, "append").includes("yes");

    const files = await loadPendingAttachments(pendingId);
    await clearPending(pendingId);

    await uploadAttachments({
      applicationId,
      token,
      orderDisplayId,
      cardIndex,
      side,
      append,
      files,
    });
  } catch (err) {
    console.error("wooper modal failed", err);
    const message = err instanceof Error ? err.message : String(err);
    await editOriginal(applicationId, token, `Upload failed: ${message}`);
  }
}

/** Modal submit: ACK now, upload in the background. */
export function handleWooperModal(
  interaction: Interaction,
  waitUntil: (promise: Promise<unknown>) => void
): Response {
  waitUntil(
    processWooperModal(interaction).catch((err) => {
      console.error("wooper modal background failed", err);
    })
  );
  return json({
    type: CallbackType.DEFERRED_CHANNEL_MESSAGE,
    data: { flags: EPHEMERAL },
  });
}

async function processWooperUndo(interaction: Interaction): Promise<void> {
  const applicationId = String(interaction.application_id ?? "");
  const token = String(interaction.token ?? "");
  const data = (interaction.data ?? {}) as Json;
  const undoId = parseUndoId(String(data.custom_id ?? ""));

  const done = (content: string) =>
    editOriginal(applicationId, token, { content, components: [] });

  try {
    if (!undoId) {
      await done("Invalid undo.");
      return;
    }

    const supabase = getServiceClient();
    const batch = await loadUndoBatch(supabase, undoId);
    if (!batch) {
      await done(
        "Nothing to undo — already undone, expired, or replaced again."
      );
      return;
    }
    if (Date.parse(batch.expiresAt) <= Date.now()) {
      await discardUndoBatch(supabase, undoId);
      await clearLatestUndoId(supabase, batch.cardId, batch.side, undoId);
      await done("Undo expired (photos are kept for 7 days).");
      return;
    }

    const result = await restoreUndoBatch(supabase, batch);
    const cardLabel = (batch.cardName || `Card ${batch.cardIndex}`).trim();
    const orderLabel = isOwnerOrderDisplayId(batch.orderDisplayId)
      ? `My cards (**#${OWNER_ORDER_DISPLAY_ID}**)`
      : `**#${batch.orderDisplayId}**`;
    await done(
      `Undid replace on ${orderLabel} · ${cardLabel}. Restored **${result.restored}** previous ${batch.side} photo(s); removed **${result.removed}** replacement(s).`
    );
  } catch (err) {
    console.error("wooper undo failed", err);
    const message = err instanceof Error ? err.message : String(err);
    await editOriginal(applicationId, token, {
      content: `Undo failed: ${message}`,
    });
  }
}

/** Undo button on a replace result. ACK now, restore in the background. */
export function handleWooperUndo(
  interaction: Interaction,
  waitUntil: (promise: Promise<unknown>) => void
): Response {
  waitUntil(
    processWooperUndo(interaction).catch((err) => {
      console.error("wooper undo background failed", err);
    })
  );
  return json({ type: CallbackType.DEFERRED_UPDATE_MESSAGE });
}
