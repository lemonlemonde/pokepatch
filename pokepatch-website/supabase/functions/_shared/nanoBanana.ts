/**
 * Nano Banana 3 (Gemini Interactions API) edits for clamperl.
 *
 * One photo per call. The before photo is regenerated on black at its own
 * angle. The after photo is regenerated on black at the before card's angle,
 * rotation, zoom, and placement.
 *
 * The after call is never given the before photo. Given both photos, the
 * model returned the before photo redrawn, whatever the prompt said. It gets
 * a line-drawing pose guide instead (see cardPoseGuide.ts), so the after
 * photo is the only source of the card's condition and lighting.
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

/**
 * Image 1 is the after photo. Image 2 is the line-drawing pose guide.
 * Each sentence here answers a failure seen in a live run:
 * - without "moved, rotated, and rescaled", a close-up kept the after
 *   photo's own placement;
 * - without "do not stretch, widen, or extend", the model left the card in
 *   place and padded its border out to the guide's outline;
 * - "never add a mark" keeps a stray guide line from becoming damage.
 */
const AFTER_PROMPT = [
  "Image 1 is a photo of one Pokémon card. Image 2 is a layout guide, not a photo: a white line drawing on black of the framing the result must have. Its lines show where the card’s edges, corners, and printed features must sit.",
  "Redraw the card from Image 1 as a single photo in which the card’s outline and printed features sit exactly on the matching lines in Image 2.",
  "The card in Image 1 sits at a different position, angle, and zoom, so the whole card, with everything printed on it, must be moved, rotated, and rescaled together to fit. Do not keep its placement from Image 1.",
  "Do not stretch, widen, or extend any part of the card to reach the guide: the card keeps its real proportions. A result with the card where it is in Image 1 is wrong.",
  "Take only position, angle, and zoom from Image 2. If a line in Image 2 has no matching printed feature on the card in Image 1, ignore it: never add a mark to the card because of a line.",
  "Take every colour, every surface detail, and all lighting from Image 1. Do not draw the white lines themselves.",
  "Everything outside the card is pure #000000, with no table, shadow, gradient, or floor.",
  `The card’s actual condition must match Image 1 exactly: ${CONDITION_DETAILS}.`,
  "The lighting stays exactly as it is in Image 1: the same exposure, colour, white balance, glare, and reflections.",
  // Not NO_RETOUCH: that one forbids moving anything on the card, and this
  // card must move. Only its surface is locked.
  "Do not repair, clean, sharpen, smooth, recolour, relight, remove, add, or move anything on the card’s surface.",
].join(" ");

type ContentBlock = {
  type?: string;
  text?: string;
  data?: string;
  uri?: string;
  mime_type?: string;
};

type InteractionStep = {
  type?: string;
  content?: ContentBlock[];
};

type InteractionBody = {
  id?: string;
  status?: string;
  /** HTTP-level failures (4xx/5xx). */
  error?: { message?: string } | string;
  /** A job that was accepted and then failed reports here, with HTTP 200. */
  errors?: { message?: string; code?: string }[];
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

/**
 * A polled job echoes the request back in a `user_input` step, so text and
 * images must be read from `model_output` steps only. Reading every step
 * showed the prompt as the error, and would save an uploaded photo as the
 * result when the model returned no image.
 */
function modelOutput(body: InteractionBody): ContentBlock[] {
  return (body.steps ?? [])
    .filter((step) => step.type === "model_output")
    .flatMap((step) => step.content ?? []);
}

function errorMessage(body: InteractionBody, status: number): string {
  const failed = (body.errors ?? [])
    .map((item) => item?.message)
    .filter(Boolean)
    .join(" ");
  if (failed) return failed.slice(0, 400);
  if (typeof body.error === "string" && body.error.trim()) return body.error;
  if (body.error && typeof body.error === "object" && body.error.message) {
    return body.error.message;
  }
  const text = modelOutput(body)
    .filter((block) => block.type === "text" && block.text)
    .map((block) => block.text)
    .join(" ")
    .trim();
  if (text) return text.slice(0, 400);
  return `Nano Banana request failed (${status}${body.status ? `, ${body.status}` : ""})`;
}

function modelOutputImage(body: InteractionBody): ContentBlock | null {
  const blocks = modelOutput(body);
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    if (block.type === "image" && (block.data || block.uri)) return block;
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

function imageInput(bytes: Uint8Array, mime: string): ContentBlock {
  return {
    type: "image",
    mime_type: mime,
    data: bytesToBase64(bytes),
  };
}

/**
 * Regenerate one photo on black.
 *
 * - `before`: the photo keeps its own pose.
 * - `after`: the photo is re-posed to `poseGuidePng`, a line drawing made
 *   from the regenerated before image (`buildPoseGuidePng`). Never pass the
 *   before photo itself here: the model copies it.
 */
export async function regenerateCardPhoto(
  params:
    | {
        side: "before";
        aspectRatio: string;
        photoBytes: Uint8Array;
        photoMime: string;
      }
    | {
        side: "after";
        aspectRatio: string;
        photoBytes: Uint8Array;
        photoMime: string;
        poseGuidePng: Uint8Array;
      }
): Promise<Uint8Array> {
  const input: ContentBlock[] = [];
  if (params.side === "before") {
    input.push({ type: "text", text: BEFORE_PROMPT });
    input.push(imageInput(params.photoBytes, params.photoMime));
  } else {
    // Images first, then the prompt, so "Image 1" and "Image 2" match the
    // order sent.
    input.push(imageInput(params.photoBytes, params.photoMime));
    input.push(imageInput(params.poseGuidePng, "image/png"));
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
