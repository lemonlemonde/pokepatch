/**
 * Nano Banana 3 (Gemini Interactions API) edits for clamperl.
 *
 * One photo per call. The before photo is regenerated on black at its own
 * angle. The after photo is the image being edited (tagged base_image);
 * the before photo is only a camera-angle guide. If neither image is tagged,
 * Nano Banana picks which photo to redraw and copies the before photo into
 * both carousel slots. Condition and lighting stay as they are in the photo
 * being edited.
 */

import { headerImageSize } from "./instaCarousel.ts";

const MODEL = "gemini-nano-banana-3";
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
const IMAGE_SIZE = "2K";
const POLL_TIMEOUT_MS = 100_000;
const POLL_INTERVAL_MS = 3_000;

const ASPECT_RATIOS: { name: string; value: number }[] = [
  { name: "1:1", value: 1 },
  { name: "2:3", value: 2 / 3 },
  { name: "3:2", value: 3 / 2 },
  { name: "3:4", value: 3 / 4 },
  { name: "4:3", value: 4 / 3 },
  { name: "4:5", value: 4 / 5 },
  { name: "5:4", value: 5 / 4 },
  { name: "9:16", value: 9 / 16 },
  { name: "16:9", value: 16 / 9 },
  { name: "21:9", value: 21 / 9 },
  { name: "1:8", value: 1 / 8 },
  { name: "8:1", value: 8 },
  { name: "1:4", value: 1 / 4 },
  { name: "4:1", value: 4 },
];

/** What "condition" covers. Shared so both prompts lock the same details. */
const CONDITION_DETAILS =
  "every scratch, patch of whitening, dent, crease, stain, edge and corner wear, and every print and holo detail, in the same place and at the same severity";

const NO_RETOUCH =
  "Do not repair, clean, sharpen, smooth, recolour, relight, remove, add, or move anything on the card.";

const BEFORE_PROMPT = [
  "This is the before photo of one Pokémon card. Regenerate it as a single photo.",
  "The only thing that changes is the background: everything outside the card becomes pure #000000, with no table, shadow, gradient, or floor.",
  "The card keeps the exact angle, rotation, zoom, and placement it has in this photo.",
  "The lighting stays exactly as it is in this photo: the same exposure, colour, white balance, glare, and reflections.",
  `The card’s actual condition must match this photo exactly: ${CONDITION_DETAILS}.`,
  NO_RETOUCH,
].join(" ");

const AFTER_PROMPT = [
  "Image 1 is the after photo. Edit Image 1 only. Image 2 is not the photo to redraw.",
  "Image 2 is only a camera guide: copy its angle, rotation, zoom, and placement onto the card in Image 1. Copy nothing else from Image 2.",
  "The output must show Image 1’s card, not Image 2’s card. A result that looks like Image 2 is wrong.",
  "Change only two things on Image 1: put that same card at Image 2’s angle, rotation, zoom, and placement, and make everything outside the card pure #000000, with no table, shadow, gradient, or floor.",
  "The lighting stays exactly as it is in Image 1: the same exposure, colour, white balance, glare, and reflections. Do not take lighting or colour from Image 2.",
  `The card’s actual condition must match Image 1 exactly: ${CONDITION_DETAILS}.`,
  "Do not copy any damage, wear, artwork, or surface detail from Image 2 onto the card.",
  NO_RETOUCH,
].join(" ");

type ContentBlock = {
  type?: string;
  text?: string;
  data?: string;
  uri?: string;
  mime_type?: string;
  annotations?: { type: string; reference_type: string }[];
};

type InteractionStep = {
  type?: string;
  content?: ContentBlock[];
};

type InteractionBody = {
  id?: string;
  status?: string;
  error?: { message?: string } | string;
  steps?: InteractionStep[];
};

export function geminiApiKey(): string {
  const key = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
  if (!key) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add a paid Gemini API key as a Supabase secret, then run /clamperl again."
    );
  }
  return key;
}

export function imageMime(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return "image/jpeg";
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45
  ) {
    return "image/webp";
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return "image/heic";
  }
  return "image/jpeg";
}

/** Closest Interactions API aspect ratio. Falls back to 3:4 when the header cannot be read. */
export function outputAspectRatio(bytes: Uint8Array): string {
  const size = headerImageSize(bytes);
  if (!size || size.w < 1 || size.h < 1) return "3:4";
  const ratio = size.w / size.h;
  let best = "3:4";
  let bestErr = Infinity;
  for (const aspect of ASPECT_RATIOS) {
    const err = Math.abs(Math.log(ratio / aspect.value));
    if (err < bestErr) {
      best = aspect.name;
      bestErr = err;
    }
  }
  return best;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const comma = b64.indexOf(",");
  const payload =
    b64.startsWith("data:") && comma !== -1 ? b64.slice(comma + 1) : b64;
  const binary = atob(payload);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(body: InteractionBody, status: number): string {
  if (typeof body.error === "string" && body.error.trim()) return body.error;
  if (body.error && typeof body.error === "object" && body.error.message) {
    return body.error.message;
  }
  const text = (body.steps ?? [])
    .flatMap((step) => step.content ?? [])
    .filter((block) => block.type === "text" && block.text)
    .map((block) => block.text)
    .join(" ")
    .trim();
  if (text) return text.slice(0, 400);
  return `Nano Banana request failed (${status}${body.status ? `, ${body.status}` : ""})`;
}

function imageBlock(block: ContentBlock | undefined): ContentBlock | null {
  if (block?.type === "image" && (block.data || block.uri)) return block;
  return null;
}

/**
 * The generated image only. A completed GET includes the user_input photos,
 * and the before photo is the last of those. Taking the last image in the
 * payload saves that before photo into the after slot.
 */
function modelOutputImage(body: InteractionBody): ContentBlock | null {
  const direct = imageBlock(
    (body as InteractionBody & { output_image?: ContentBlock }).output_image
  );
  if (direct) return direct;

  const steps = body.steps ?? [];
  const typed = steps.some(
    (step) => step.type === "model_output" || step.type === "user_input"
  );
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (typed && step.type !== "model_output") continue;
    const content = step.content ?? [];
    for (let j = content.length - 1; j >= 0; j -= 1) {
      const block = imageBlock(content[j]);
      if (block) return block;
    }
  }
  return null;
}

async function geminiFetch(
  url: string,
  init?: RequestInit
): Promise<InteractionBody> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "x-goog-api-key": geminiApiKey(),
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let body: InteractionBody;
  try {
    body = JSON.parse(text) as InteractionBody;
  } catch {
    throw new Error(`Nano Banana returned ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(`Nano Banana ${res.status}: ${errorMessage(body, res.status)}`);
  }
  return body;
}

async function imageBytes(block: ContentBlock): Promise<Uint8Array> {
  if (block.data) return base64ToBytes(block.data);
  if (!block.uri) throw new Error("Nano Banana returned no image");
  const res = await fetch(block.uri, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    throw new Error(`Nano Banana image download failed (${res.status})`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function waitForImage(initial: InteractionBody): Promise<Uint8Array> {
  let body = initial;
  const started = Date.now();
  while (
    body.status === "in_progress" ||
    body.status === "requires_continuation"
  ) {
    if (Date.now() - started > POLL_TIMEOUT_MS) {
      throw new Error("Nano Banana timed out before returning an image");
    }
    if (!body.id) throw new Error("Nano Banana returned no interaction id");
    await sleep(POLL_INTERVAL_MS);
    body = await geminiFetch(
      `${ENDPOINT}/${encodeURIComponent(body.id)}`
    );
  }
  if (body.status && body.status !== "completed" && body.status !== "incomplete") {
    throw new Error(errorMessage(body, 200));
  }
  const image = modelOutputImage(body);
  if (!image) {
    throw new Error("Nano Banana finished without a generated image");
  }
  return imageBytes(image);
}

function imageInput(
  bytes: Uint8Array,
  mime: string,
  role?: "base_image"
): ContentBlock {
  return {
    type: "image",
    mime_type: mime,
    data: bytesToBase64(bytes),
    ...(role
      ? { annotations: [{ type: "image_metadata", reference_type: role }] }
      : {}),
  };
}

/**
 * Regenerate one side. `beforeBytes` is the pose reference.
 * The after call also needs `afterBytes`.
 */
export async function regenerateCardPhoto(params: {
  side: "before" | "after";
  aspectRatio: string;
  beforeBytes: Uint8Array;
  beforeMime: string;
  afterBytes?: Uint8Array;
  afterMime?: string;
}): Promise<Uint8Array> {
  const input: ContentBlock[] = [];
  if (params.side === "before") {
    input.push({ type: "text", text: BEFORE_PROMPT });
    input.push(imageInput(params.beforeBytes, params.beforeMime));
  } else {
    if (!params.afterBytes || !params.afterMime) {
      throw new Error("After regeneration needs the after photo");
    }
    // Image 1 is the after photo and is the one to edit. Image 2 is the
    // angle guide. Text comes last so those numbers match the image order.
    input.push(imageInput(params.afterBytes, params.afterMime, "base_image"));
    input.push(imageInput(params.beforeBytes, params.beforeMime));
    input.push({ type: "text", text: AFTER_PROMPT });
  }

  const created = await geminiFetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      store: true,
      background: true,
      input,
      response_format: {
        type: "image",
        mime_type: "image/png",
        image_size: IMAGE_SIZE,
        background: "opaque",
        aspect_ratio: params.aspectRatio,
      },
    }),
  });
  return waitForImage(created);
}
