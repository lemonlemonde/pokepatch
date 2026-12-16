/**
 * Pose guide for clamperl's after photo.
 *
 * Nano Banana copies the before card when it is shown the before photo: the
 * after slot came back as the before photo redrawn. So the after call never
 * sees the before card. It gets this instead: a white line drawing, on black,
 * of the regenerated before image. The lines carry where the card's outline
 * and printed features sit, and none of its colour, lighting, or surface.
 *
 * A blurred copy of the before image was tried and rejected: the model redrew
 * the before card's crease from it. A bare outline was also rejected: on a
 * close-up the model left the card where it was and padded the border out to
 * the outline.
 */

import { Image } from "npm:imagescript@3.12.2";

/** Longest side of the guide. The model does not need more to place a card. */
const GUIDE_MAX_SIDE = 1200;
/** Lines closer than this to the frame are dropped: the frame is not a card edge. */
const FRAME_MARGIN = 3;
/**
 * Minimum edge strength that becomes a line. High enough that paper texture
 * and light wear stay out of the guide; print edges and the card outline pass.
 */
const EDGE_THRESHOLD = 40;

/** One 3-tap box blur pass, horizontal then vertical. Edges clamp. */
function boxBlur(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const l = src[row + (x > 0 ? x - 1 : x)];
      const r = src[row + (x < w - 1 ? x + 1 : x)];
      tmp[row + x] = (l + src[row + x] + r) / 3;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const up = (y > 0 ? y - 1 : y) * w;
    const mid = y * w;
    const down = (y < h - 1 ? y + 1 : y) * w;
    for (let x = 0; x < w; x += 1) {
      out[mid + x] = (tmp[up + x] + tmp[mid + x] + tmp[down + x]) / 3;
    }
  }
  return out;
}

/**
 * `cardOnBlack` is a regenerated before image (card on a black background).
 * Returns a small PNG: white lines on black.
 */
export async function buildPoseGuidePng(
  cardOnBlack: Uint8Array
): Promise<Uint8Array> {
  const src = await Image.decode(cardOnBlack);
  const factor = Math.max(
    1,
    Math.ceil(Math.max(src.width, src.height) / GUIDE_MAX_SIDE)
  );
  const w = Math.floor(src.width / factor);
  const h = Math.floor(src.height / factor);
  if (w < 16 || h < 16) throw new Error("Before image is too small for a pose guide");

  // Downscale to grey by averaging each factor x factor block.
  const rgba = src.bitmap;
  const stride = src.width * 4;
  let grey: Float32Array = new Float32Array(w * h);
  const samples = factor * factor;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      for (let dy = 0; dy < factor; dy += 1) {
        let i = (y * factor + dy) * stride + x * factor * 4;
        for (let dx = 0; dx < factor; dx += 1) {
          sum += rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114;
          i += 4;
        }
      }
      grey[y * w + x] = sum / samples;
    }
  }

  // Three passes approximate a Gaussian and remove grain before edge finding.
  for (let pass = 0; pass < 3; pass += 1) grey = boxBlur(grey, w, h);

  const guide = new Image(w, h);
  const out = guide.bitmap;
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  for (let y = FRAME_MARGIN; y < h - FRAME_MARGIN; y += 1) {
    for (let x = FRAME_MARGIN; x < w - FRAME_MARGIN; x += 1) {
      const c = y * w + x;
      const around =
        grey[c - w - 1] + grey[c - w] + grey[c - w + 1] +
        grey[c - 1] + grey[c + 1] +
        grey[c + w - 1] + grey[c + w] + grey[c + w + 1];
      if (Math.abs(grey[c] * 8 - around) > EDGE_THRESHOLD) {
        const o = c * 4;
        out[o] = 255;
        out[o + 1] = 255;
        out[o + 2] = 255;
      }
    }
  }
  return await guide.encode(3);
}
