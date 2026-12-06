/**
 * Official card renders. English Pokémon ids resolve on the Scrydex CDN;
 * Japanese Pokémon (jp-*) and Yu-Gi-Oh! (ygo-*) printings use the image URLs
 * stored on the catalog row (TCGplayer). Both CDNs send
 * `access-control-allow-origin: *`, so Studio can fetch into a File and draw
 * onto the export canvas without a proxy.
 */

/** Ids whose only images are the URLs stored on the catalog row. */
const STORED_IMAGE_ID_PREFIXES = ["jp-", "ygo-"];

/** Thumbnail-sized render (~50KB) — search results, list UI. */
export const TCG_IMAGE_SMALL = "small";
/** Full-sized render (~900KB) — anything that gets drawn into an export. */
export const TCG_IMAGE_LARGE = "large";

export function tcgCardImageUrl(card, size = TCG_IMAGE_SMALL) {
  const large = String(card?.image_large ?? "").trim();
  const small = String(card?.image_small ?? "").trim();
  if (size === TCG_IMAGE_LARGE) {
    if (large) return large;
    if (small) return small;
  } else if (small) {
    return small;
  }
  const id = String(card?.id ?? "").trim();
  if (!id || STORED_IMAGE_ID_PREFIXES.some((prefix) => id.startsWith(prefix))) {
    return "";
  }
  return `https://images.scrydex.com/pokemon/${id}/${size}`;
}

/**
 * Published thumbnail for an order card: the stored catalog image (TCG art or
 * an admin upload), else the render derived from its TCG id. "" when neither.
 */
export function orderCardCatalogImageUrl(card) {
  const url = String(card?.catalog_image_url ?? "").trim();
  if (url) return url;
  const tcgId = String(card?.tcg_card_id ?? "").trim();
  return tcgId ? tcgCardImageUrl({ id: tcgId }) : "";
}

/** First non-canceled card in quote order, or "" when none has published art. */
export function firstActiveCardCatalogImageUrl(cards) {
  const list = Array.isArray(cards) ? [...cards] : [];
  list.sort((a, b) => {
    const ao = Number(a?.sort_order);
    const bo = Number(b?.sort_order);
    if (Number.isFinite(ao) && Number.isFinite(bo) && ao !== bo) return ao - bo;
    return String(a?.id ?? "").localeCompare(String(b?.id ?? ""));
  });
  for (const card of list) {
    const status = String(card?.status ?? "").trim().toLowerCase();
    if (status === "canceled" || status === "cancelled") continue;
    const url = orderCardCatalogImageUrl(card);
    if (url) return url;
  }
  return "";
}

function extensionForType(mimeType) {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

/**
 * Download a card's full-sized render as a File, ready to drop into an upload
 * slot. Large rather than small because the Studio card-info chip is drawn at
 * the supersampled export scale, where the small render would be upscaled.
 */
export async function fetchTcgCardImageFile(card) {
  const url = tcgCardImageUrl(card, TCG_IMAGE_LARGE);
  if (!url) throw new Error("That card has no image.");

  const response = await fetch(url);
  if (!response.ok) throw new Error("Couldn't download that card image.");

  const blob = await response.blob();
  const type = blob.type || "image/png";
  const name = `${card.id}.${extensionForType(type)}`;
  return new File([blob], name, { type, lastModified: Date.now() });
}
