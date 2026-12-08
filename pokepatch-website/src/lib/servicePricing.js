/**
 * Single source of truth for PokePatch pricing.
 *
 * Per-card list rates and high-value surcharges all live here.
 * Homepage marketing cards, admin quote defaults, HV auto-fill, and receipt math
 * read from these constants — update prices here only, then mirror keys /
 * titles / list prices / HV rate in supabase/functions/_shared/servicePricing.ts
 * (Discord quote flow). PSA ready sleeve fee lives in src/lib/psaReady.js.
 */

import {
  QUEUE_SPEED_STANDARD,
  PAID_QUEUE_SPEEDS,
  cardQueueSpeed,
  hasMixedQueueSpeed,
  isPaidQueueSpeed,
  isQueueSpeedAdjustmentRow,
  normalizeQueueSpeed,
  paidQueueSpeedsFromCards,
  queueSpeedAdjustmentLabel,
  queueSpeedDescription,
  queueSpeedFee,
  uniqueQueueSpeeds,
} from "@/lib/queueSpeed";
import {
  PSA_READY_FEE,
  PSA_READY_LABEL,
  cardIsPsaReady,
  isPsaReadyAdjustmentRow,
  marketingPsaReadyPanel,
  psaReadyFeeFromCards,
  psaReadyFeeRows,
} from "@/lib/psaReady";
import { isPendingOrderStatus } from "@/lib/orderStatus";

export const SERVICE_KEYS = {
  SURFACE: "surface_restoration",
  PRESSING: "precision_pressing",
  ADVANCED: "advanced_restoration",
  WHITENING: "card_whitening",
  WHITENING_MAJOR: "card_whitening_major",
  SLAB: "slab_cracking",
  CUSTOM: "custom",
};

const SERVICE_UNIT = "/ card";

/**
 * Short risk line for Card Whitening (service cards, quote form notes, admin).
 * Full customer copy lives in WHITENING_FAQ_* and the homepage FAQ.
 */
export const CARD_WHITENING_WARNING =
  "The more whitening there is, the higher the risk that PSA may mark the card as altered.";

/** Homepage FAQ hash and quote-form link target. */
export const WHITENING_FAQ_ID = "faq-whitening";
export const WHITENING_FAQ_HREF = `/#${WHITENING_FAQ_ID}`;
export const WHITENING_FAQ_QUESTION = "Can whitening on cards be fixed?";

/** Full whitening FAQ body, without the pricing sentence. */
export const WHITENING_FAQ_PARAGRAPHS = [
  "Whitening restoration is not guaranteed. Whether a specific area of whitening can be improved cannot be determined until after ink is applied — and even then, the ink may not stick, and the result may not come out perfect.",
  "We've successfully graded many cards through PSA and BGS that have been colored in the past. That does not mean there is no alteration risk. Every card with restored whitening carries an alteration risk. The more whitening there is, the higher that risk.",
  "The whitening fee is due whether or not the fix is successful.",
];

/** True for either Card Whitening tier (shared risk copy applies to both). */
export function isWhiteningServiceKey(serviceKey) {
  return (
    serviceKey === SERVICE_KEYS.WHITENING ||
    serviceKey === SERVICE_KEYS.WHITENING_MAJOR
  );
}

/**
 * Customer-facing service names. PRESSING / ADVANCED must stay
 * "Minor Damage" / "Major Damage" in titles, and WHITENING stays
 * "Minor Whitening" — keys stay for DB compatibility.
 */
export const QUOTE_SERVICES = [
  {
    key: SERVICE_KEYS.SURFACE,
    title: "Surface Cleaning",
    listPrice: 20,
    features: ["Dirt", "Scratches"],
    accent: "ink",
  },
  {
    key: SERVICE_KEYS.PRESSING,
    title: "Minor Damage",
    listPrice: 30,
    features: ["Bends", "Warping", "Minor edge lift"],
    accent: "lavender",
  },
  {
    key: SERVICE_KEYS.ADVANCED,
    title: "Major Damage",
    listPrice: 50,
    priceSuffix: "+",
    features: ["Creases", "Dents", "Peeling", "Water damage"],
    accent: "peach",
  },
  {
    key: SERVICE_KEYS.WHITENING,
    title: "Minor Whitening",
    listPrice: 25,
    features: ["Tiny edge & corner dots"],
    warning: CARD_WHITENING_WARNING,
    accent: "ink",
  },
  {
    key: SERVICE_KEYS.WHITENING_MAJOR,
    title: "Major Whitening",
    listPrice: 40,
    features: ["Large whitening throughout the card"],
    warning: CARD_WHITENING_WARNING,
    accent: "ink",
  },
  {
    key: SERVICE_KEYS.SLAB,
    title: "Slab Cracking",
    listPrice: 10,
    features: [],
    accent: "sky",
  },
  {
    key: SERVICE_KEYS.CUSTOM,
    title: "Custom",
    listPrice: null,
    features: [],
    accent: "mint",
  },
];

/** Old stored labels → current customer-facing titles. */
const LEGACY_SERVICE_DISPLAY_TITLES = {
  "Precision Pressing": "Minor Damage",
  Flattening: "Minor Damage",
  "Advanced Restoration": "Major Damage",
  "Heavy Damage": "Major Damage",
  "Card Whitening": "Minor Whitening",
};

/** Normalize a quote line label for display (receipts, changelog). */
export function normalizeServiceDisplayTitle(title) {
  const trimmed = (title || "").trim();
  if (!trimmed) return trimmed;
  return LEGACY_SERVICE_DISPLAY_TITLES[trimmed] ?? trimmed;
}

/** Format a list rate for display (homepage cards, admin labels). */
export function formatListPrice(listPrice, priceSuffix = "") {
  if (listPrice == null) return null;
  return `$${listPrice}${priceSuffix ?? ""}`;
}

export function servicePriceDisplay(service) {
  if (!service || service.listPrice == null) return null;
  return formatListPrice(service.listPrice, service.priceSuffix ?? "");
}

/** Admin/customer-facing service picker label, e.g. "Surface Cleaning ($20)". */
export function serviceSelectLabel(service) {
  const price = servicePriceDisplay(service);
  return price ? `${service.title} (${price})` : service.title;
}

export function priorityBillableCards(cards) {
  return billableQuoteCards(cards).filter((card) =>
    isPaidQueueSpeed(cardQueueSpeed(card))
  );
}

export function hasMixedCardPriority(cards) {
  return hasMixedQueueSpeed(cards);
}

export function orderQueueSpeedFromCards(cards) {
  const billable = billableQuoteCards(cards);
  const speeds = uniqueQueueSpeeds(billable.length ? billable : cards);
  if (speeds.length === 1) return speeds[0];
  return QUEUE_SPEED_STANDARD;
}

export function orderIsPriorityFromCards(cards) {
  return isPaidQueueSpeed(orderQueueSpeedFromCards(cards));
}

export function isPriorityAdjustmentRow(row) {
  return isQueueSpeedAdjustmentRow(row);
}

export function hasPriorityAdjustment(adjustments) {
  return (adjustments ?? []).some(isQueueSpeedAdjustmentRow);
}

export function resolveQueueSpeedFees({
  cards = null,
  adjustments = null,
  queueSpeed = null,
  isPriority = false,
  cardCount = null,
} = {}) {
  const counts = Object.fromEntries(PAID_QUEUE_SPEEDS.map((speed) => [speed, 0]));
  if (Array.isArray(cards) && cards.length > 0) {
    Object.assign(counts, paidQueueSpeedsFromCards(cards));
    if (PAID_QUEUE_SPEEDS.every((speed) => counts[speed] === 0)) {
      const speed = normalizeQueueSpeed(queueSpeed, {
        isPriority: Boolean(isPriority) || hasPriorityAdjustment(adjustments),
      });
      if (speed in counts) {
        counts[speed] = billableQuoteCards(cards).length;
      }
    }
  } else {
    const speed = normalizeQueueSpeed(queueSpeed, {
      isPriority: Boolean(isPriority) || hasPriorityAdjustment(adjustments),
    });
    if (speed in counts) {
      counts[speed] = Math.max(0, Number(cardCount) || 0);
    }
  }
  return PAID_QUEUE_SPEEDS.filter((speed) => counts[speed] > 0).map((speed) => ({
    speed,
    count: counts[speed],
    fee: queueSpeedFee(speed, counts[speed]),
    description: queueSpeedDescription(speed, counts[speed]),
  }));
}

export function resolvePriorityCardCount({
  cards = null,
  adjustments = null,
  isPriority = false,
  queueSpeed = null,
  cardCount = null,
} = {}) {
  return resolveQueueSpeedFees({
    cards,
    adjustments,
    isPriority,
    queueSpeed,
    cardCount,
  }).reduce((sum, row) => sum + row.count, 0);
}

export function queueSpeedQuoteAdjustment(speed, cardCount, existing = null) {
  const fee = queueSpeedFee(speed, cardCount);
  const next = {
    ...emptyQuoteAdjustment("surcharge"),
    description: queueSpeedAdjustmentLabel(speed),
    amount_dollars: String(fee),
    amount_percent: "",
  };
  if (existing?.id) next.id = existing.id;
  return next;
}

export function syncQueueSpeedQuoteAdjustments(cards, adjustments = []) {
  const list = adjustments ?? [];
  const without = list.filter((row) => !isQueueSpeedAdjustmentRow(row));
  const counts = paidQueueSpeedsFromCards(cards);
  const next = [...without];
  for (const speed of PAID_QUEUE_SPEEDS) {
    if (counts[speed] <= 0) continue;
    const existing = list.find((row) => isQueueSpeedAdjustmentRow(row, speed));
    next.push(queueSpeedQuoteAdjustment(speed, counts[speed], existing));
  }
  return next;
}

export function syncDraftPriorityQuote(draft) {
  if (!draft) return draft;
  const queueSpeed = orderQueueSpeedFromCards(draft.cards);
  const isPriority = isPaidQueueSpeed(queueSpeed);
  const nextAdjustments = syncQueueSpeedQuoteAdjustments(
    draft.cards,
    draft.quote_adjustments ?? []
  );
  if (
    draft.is_priority === isPriority &&
    draft.queue_speed === queueSpeed &&
    JSON.stringify(nextAdjustments) ===
      JSON.stringify(draft.quote_adjustments ?? [])
  ) {
    return draft;
  }
  return {
    ...draft,
    queue_speed: queueSpeed,
    is_priority: isPriority,
    quote_adjustments: nextAdjustments,
  };
}

/** Flat HV fee: this % of Raw NM market value on every card (Pending quotes). */
export const HV_SURCHARGE_PERCENT = 10;

/** Short admin/customer hint for the HV market-value fee. */
export const HV_TIER_RANGES_LABEL = `${HV_SURCHARGE_PERCENT}% of market value on every card`;

/** Orders that entered To do before this keep 4%/8% HV; later To-do keeps 10%. */
const HV_FLAT_PERCENT_SINCE = "2026-12-05T04:22:00-08:00";

/** Pre-flat HV: 4% at $200–499, 8% at $500+. */
const LEGACY_HV_SURCHARGE_TIERS = [
  { minValue: 200, maxExclusive: 500, percent: 4 },
  { minValue: 500, maxExclusive: null, percent: 8 },
];

function serviceByKey(key) {
  return QUOTE_SERVICES.find((service) => service.key === key) ?? null;
}

/** Accent token for a service key (Custom → mint). */
export function serviceAccent(serviceKey) {
  return serviceByKey(serviceKey)?.accent ?? "mint";
}

/** Quiet form-option shell + soft accent wash (not solid pastel badges). */
const SERVICE_ACCENT_CHIP_STYLES = {
  ink: {
    idle: "border-ink/10 bg-ink/[0.03] text-ink hover:border-ink/35 hover:bg-ink/10",
    selected: "border-ink/45 bg-ink/20 text-ink ring-1 ring-ink/25",
  },
  lavender: {
    idle: "border-ink/10 bg-ink/[0.03] text-ink hover:border-lavender/35 hover:bg-lavender/10",
    selected: "border-lavender/45 bg-lavender/20 text-ink ring-1 ring-lavender/25",
  },
  peach: {
    idle: "border-ink/10 bg-ink/[0.03] text-ink hover:border-peach/40 hover:bg-peach/10",
    selected: "border-peach/50 bg-peach/20 text-ink ring-1 ring-peach/25",
  },
  sky: {
    idle: "border-ink/10 bg-ink/[0.03] text-ink hover:border-sky/40 hover:bg-sky/10",
    selected: "border-sky/50 bg-sky/20 text-ink ring-1 ring-sky/25",
  },
  mint: {
    idle: "border-ink/10 bg-ink/[0.03] text-ink hover:border-mint/35 hover:bg-mint/10",
    selected: "border-mint/45 bg-mint/20 text-ink ring-1 ring-mint/25",
  },
};

/** Soft panel tint for admin expanded quote lines. */
const SERVICE_ACCENT_PANEL_STYLES = {
  ink: "border-ink/30 bg-ink/10",
  lavender: "border-lavender/30 bg-lavender/10",
  peach: "border-peach/35 bg-peach/10",
  sky: "border-sky/35 bg-sky/10",
  mint: "border-mint/30 bg-mint/10",
};

const SERVICE_ACCENT_DOT = {
  ink: "bg-ink",
  lavender: "bg-lavender",
  peach: "bg-peach",
  sky: "bg-sky",
  mint: "bg-mint",
};

export function serviceAccentChipClass(accent, selected = false) {
  const styles =
    SERVICE_ACCENT_CHIP_STYLES[accent] ?? SERVICE_ACCENT_CHIP_STYLES.ink;
  return selected ? styles.selected : styles.idle;
}

export function serviceAccentPanelClass(accent) {
  return SERVICE_ACCENT_PANEL_STYLES[accent] ?? "border-ink/15 bg-night/30";
}

export function serviceAccentDotClass(accent) {
  return SERVICE_ACCENT_DOT[accent] ?? SERVICE_ACCENT_DOT.mint;
}

/** Both whitening tiers as one homepage card: price range + per-tier rows. */
function whiteningMarketingCard() {
  const minor = serviceByKey(SERVICE_KEYS.WHITENING);
  const major = serviceByKey(SERVICE_KEYS.WHITENING_MAJOR);
  return {
    title: "Card Whitening",
    price: `${servicePriceDisplay(minor)}–${servicePriceDisplay(major)}`,
    unit: SERVICE_UNIT,
    priceStacked: true,
    features: [
      ...minor.features.map((feature) => `Minor — ${feature}`),
      ...major.features.map((feature) => `Major — ${feature}`),
    ],
    featuresLabel: "Includes",
    warning: CARD_WHITENING_WARNING,
    bulk: [
      { label: minor.title, value: servicePriceDisplay(minor) },
      { label: major.title, value: servicePriceDisplay(major) },
    ],
    bulkLabel: "Pricing",
  };
}

/**
 * Homepage restoration-tier cards (excludes slab add-on and custom).
 * The two whitening tiers share a single card.
 */
export function marketingServices() {
  const singleTierCards = QUOTE_SERVICES.filter(
    (s) =>
      s.key !== SERVICE_KEYS.CUSTOM &&
      s.key !== SERVICE_KEYS.SLAB &&
      !isWhiteningServiceKey(s.key)
  ).map((service) => ({
    title: service.title,
    price: servicePriceDisplay(service),
    unit: SERVICE_UNIT,
    features: service.features,
    featuresLabel: "Includes",
    warning: service.warning ?? null,
  }));
  return [...singleTierCards, whiteningMarketingCard()];
}

function slabMarketingPanel() {
  const service = QUOTE_SERVICES.find((s) => s.key === SERVICE_KEYS.SLAB);
  if (!service) return null;
  return {
    title: service.title,
    features: [],
    bulk: [
      {
        label: "Per card",
        value: formatListPrice(service.listPrice, service.priceSuffix ?? ""),
      },
    ],
    bulkLabel: "Pricing",
  };
}

/** Homepage extras — purchasable add-ons. Queue lives in its own section. */
export function marketingExtras() {
  return [slabMarketingPanel(), marketingPsaReadyPanel()].filter(Boolean);
}

/** Homepage high-value fee module — same visual weight as extras. */
export function marketingHighValue() {
  return {
    title: "High-Value Handling",
    features: ["Fee on every card, based on market price"],
    bulk: [{ label: "Every card", value: `+${HV_SURCHARGE_PERCENT}%` }],
    bulkLabel: "Fee",
  };
}

export function defaultBaseAmount(serviceKey) {
  const service = serviceByKey(serviceKey);
  return service?.listPrice ?? null;
}

export function defaultServiceLabel(serviceKey) {
  const service = serviceByKey(serviceKey);
  if (!service || service.key === SERVICE_KEYS.CUSTOM) return "";
  return service.title;
}

export function highValueSurchargeFromValue(cardValue, percent) {
  const value = Number(cardValue);
  const pct = Number(percent);
  if (!Number.isFinite(value) || value < 0 || !Number.isFinite(pct) || pct <= 0) {
    return null;
  }
  return Math.round(value * (pct / 100) * 100) / 100;
}

/** HV surcharge % from Raw NM market value; 0 when empty or invalid. Pending quotes only. */
export function hvPercentFromMarketValue(marketValue) {
  if (marketValue == null || marketValue === "") return 0;
  const value = Number(marketValue);
  if (!Number.isFinite(value) || value < 0) return 0;
  return HV_SURCHARGE_PERCENT;
}

/** Dollar HV from market value using the flat percent; null when 0% or $0. */
export function hvSurchargeFromMarketValue(marketValue) {
  const percent = hvPercentFromMarketValue(marketValue);
  if (percent <= 0) return null;
  const amount = highValueSurchargeFromValue(marketValue, percent);
  if (amount == null || amount <= 0) return null;
  return amount;
}

/** HV % from the pre-flat $200 / $500 tiers; 0 when below $200. */
function hvPercentFromLegacyMarketValue(marketValue) {
  const value = Number(marketValue);
  if (!Number.isFinite(value)) return 0;
  let percent = 0;
  for (const tier of LEGACY_HV_SURCHARGE_TIERS) {
    if (
      value >= tier.minValue &&
      (tier.maxExclusive == null || value < tier.maxExclusive)
    ) {
      percent = tier.percent;
    }
  }
  return percent;
}

function cardHvEntry(marketValue, percent) {
  const amount = highValueSurchargeFromValue(marketValue, percent);
  if (amount == null || amount <= 0) return null;
  return {
    percent: String(percent),
    amount_dollars: String(amount),
  };
}

/** Build card HV map from market values at the current flat %. Pending quotes only. */
function quoteCardHvFromMarkets(cards) {
  const out = {};
  for (const card of cards ?? []) {
    if (card?.id == null) continue;
    const market = parseMoneyInput(card.market_value_raw_nm);
    const entry = cardHvEntry(market, hvPercentFromMarketValue(market));
    if (entry) out[String(card.id)] = entry;
  }
  return out;
}

/** True when this order entered To do after the 10% HV quote rule took effect. */
function orderQuotedUnderFlatHv(order) {
  const entered = order?.todo_entered_at;
  if (!entered) return false;
  const at = new Date(entered).getTime();
  if (!Number.isFinite(at)) return false;
  return at >= new Date(HV_FLAT_PERCENT_SINCE).getTime();
}

/**
 * If a grandfathered (already past Pending) order was rewritten to 10%, put
 * each flattened card back on the old $200 / $500 tiers from market value.
 */
function restoreGrandfatheredQuoteCardHv(storedHv, cards) {
  const stored = storedHv ?? {};
  const out = { ...stored };
  for (const card of cards ?? []) {
    if (card?.id == null) continue;
    const id = String(card.id);
    const percent = Number(stored[id]?.percent);
    if (percent !== HV_SURCHARGE_PERCENT) continue;
    const market = parseMoneyInput(card.market_value_raw_nm);
    if (market == null) continue;
    const entry = cardHvEntry(market, hvPercentFromLegacyMarketValue(market));
    if (entry) out[id] = entry;
    else delete out[id];
  }
  return out;
}

/**
 * HV map for an order: 10% from market while Pending; stored (and restored
 * legacy tiers) once the order has left the Pending column.
 */
export function quoteCardHvMapForOrder(order, cards) {
  const list = cards ?? order?.cards ?? [];
  const stored = unpackQuoteCardHv(order?.quote_bulk_counts);
  if (isPendingOrderStatus(order?.status)) {
    const derived = quoteCardHvFromMarkets(list);
    if (Object.keys(derived).length === 0 && Object.keys(stored).length > 0) {
      return stored;
    }
    return derived;
  }
  if (orderQuotedUnderFlatHv(order)) return stored;
  return restoreGrandfatheredQuoteCardHv(stored, list);
}

export function formatMoney(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toFixed(2)}`;
}

export function parseMoneyInput(value) {
  if (value === "" || value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeCardKey(name, setName) {
  return `${(name || "").trim().toLowerCase()}|${(setName || "").trim().toLowerCase()}`;
}

/** Card id from card_id / card_pick when present; otherwise null. */
function quoteItemExplicitCardId(item) {
  const explicitId =
    item?.card_id ??
    (item?.card_pick && item.card_pick !== "custom" ? item.card_pick : null);
  if (explicitId == null || String(explicitId) === "") return null;
  return String(explicitId);
}

/** True when a card is canceled and must not contribute to quote totals. */
export function cardIsCanceledForQuote(card) {
  const status = String(card?.status ?? "")
    .trim()
    .toLowerCase();
  return status === "canceled" || status === "cancelled";
}

/** Cards that still count toward quote totals / priority card count. */
export function billableQuoteCards(cards = []) {
  return (cards ?? []).filter((card) => !cardIsCanceledForQuote(card));
}

/**
 * Drop quote lines that belong to canceled cards (by card_pick id, else name/set).
 * When `cards` is empty/unknown, returns items unchanged.
 */
export function billableQuoteItems(items = [], cards = []) {
  const list = items ?? [];
  const cardList = cards ?? [];
  if (cardList.length === 0) return list;

  const canceledById = new Set();
  const canceledByKey = new Set();
  for (const card of cardList) {
    if (!cardIsCanceledForQuote(card)) continue;
    if (card.id != null && String(card.id) !== "") {
      canceledById.add(String(card.id));
    }
    const key = normalizeCardKey(card.card_name, card.set_name);
    if (key !== "|") canceledByKey.add(key);
  }
  if (canceledById.size === 0 && canceledByKey.size === 0) return list;

  return list.filter((item) => {
    const explicitId = quoteItemExplicitCardId(item);
    if (explicitId) return !canceledById.has(explicitId);
    const key = normalizeCardKey(item?.card_name, item?.set_name);
    if (key !== "|" && canceledByKey.has(key)) return false;
    return true;
  });
}

export function quoteItemsSubtotal(items) {
  let sum = 0;
  for (const item of items ?? []) {
    sum += Number(item.quote_base_amount) || 0;
  }
  return Math.round(sum * 100) / 100;
}

/**
 * Card-level HV dollar amount from an explicit quote HV entry on the card
 * (`hv_amount`), not auto-derived unless that entry exists.
 */
export function quoteCardHvAmount(card) {
  if (!card) return 0;
  if (card.hv_amount == null || card.hv_amount === "") return 0;
  const n = Number(card.hv_amount);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

export function quoteCardsHvTotal(cards = []) {
  return Math.round(
    (cards ?? []).reduce((sum, card) => sum + quoteCardHvAmount(card), 0) * 100
  ) / 100;
}

/** Normalize one stored card HV row from quote_bulk_counts.card_hv. */
export function normalizeCardHvEntry(row) {
  if (!row || typeof row !== "object") return null;
  const card_id = row.card_id != null ? String(row.card_id) : "";
  if (!card_id) return null;
  const percent =
    row.percent === "" || row.percent == null
      ? null
      : Number.isFinite(Number(row.percent))
        ? Math.abs(Number(row.percent))
        : null;
  const amount_dollars =
    row.amount_dollars === "" || row.amount_dollars == null
      ? null
      : Number.isFinite(Number(row.amount_dollars))
        ? Math.abs(Number(row.amount_dollars))
        : null;
  if (amount_dollars == null || amount_dollars <= 0) return null;
  return { card_id, percent, amount_dollars };
}

const ADJUSTMENT_KINDS = new Set([
  // Generic signed adjustment (admin UI).
  "adjustment",
  // Legacy kinds — still read from stored rows.
  "discount",
  "delivery",
  "shipping",
  "surcharge",
]);

const ADJUSTMENT_KIND_LABELS = {
  adjustment: "Adjustment",
  discount: "Discount",
  delivery: "Delivery",
  shipping: "Shipping",
  surcharge: "Surcharge",
};

export function adjustmentKindLabel(kind) {
  return ADJUSTMENT_KIND_LABELS[kind] ?? "Adjustment";
}

function newAdjustmentId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `adj-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function emptyQuoteAdjustment(kind = "adjustment") {
  return {
    id: newAdjustmentId(),
    kind: ADJUSTMENT_KINDS.has(kind) ? kind : "adjustment",
    description: "",
    amount_dollars: "",
    amount_percent: "",
  };
}

export function percentToDollars(percent, subtotal) {
  const pct = Math.abs(Number(percent));
  const base = Number(subtotal);
  if (!Number.isFinite(pct) || !Number.isFinite(base) || base < 0) {
    return null;
  }
  return Math.round(base * (pct / 100) * 100) / 100;
}

/**
 * Normalize one editor/storage adjustment row.
 * amount_dollars is signed (negative = credit/discount). Legacy rows stored
 * absolute $ with kind "discount"; those are converted to a negative amount.
 */
export function normalizeQuoteAdjustment(row) {
  if (!row || typeof row !== "object") return null;
  const kind = ADJUSTMENT_KINDS.has(row.kind) ? row.kind : "adjustment";
  const description =
    row.description != null ? String(row.description).trim() : "";
  const dollarsRaw = row.amount_dollars;
  const percentRaw = row.amount_percent;
  let dollars =
    dollarsRaw === "" || dollarsRaw == null
      ? null
      : Number.isFinite(Number(dollarsRaw))
        ? Number(dollarsRaw)
        : null;
  if (dollars != null && dollars !== 0 && dollars > 0 && kind === "discount") {
    // Legacy abs storage + discount kind → signed negative.
    dollars = -dollars;
  }
  const percent =
    percentRaw === "" || percentRaw == null
      ? null
      : Number.isFinite(Number(percentRaw))
        ? Math.abs(Number(percentRaw))
        : null;
  return {
    id: row.id != null ? String(row.id) : newAdjustmentId(),
    kind,
    description,
    amount_dollars: dollars,
    amount_percent: percent,
  };
}

export function quoteAdjustmentHasContent(row) {
  const normalized = normalizeQuoteAdjustment(row);
  if (!normalized) return false;
  if (normalized.description) return true;
  if (normalized.amount_dollars != null && normalized.amount_dollars !== 0) {
    return true;
  }
  if (normalized.amount_percent != null && normalized.amount_percent > 0) {
    return true;
  }
  return false;
}

/** Signed $ applied to the total (negative reduces the quote). */
export function quoteAdjustmentSignedAmount(row, subtotal = null) {
  const normalized = normalizeQuoteAdjustment(row);
  if (!normalized) return 0;
  let dollars = normalized.amount_dollars;
  if (
    (dollars == null || dollars === 0) &&
    normalized.amount_percent != null &&
    subtotal != null
  ) {
    const fromPercent =
      percentToDollars(normalized.amount_percent, subtotal) ?? 0;
    // Legacy percent rows used kind to encode sign.
    dollars =
      normalized.kind === "discount" ? -fromPercent : fromPercent;
  }
  if (dollars == null || !Number.isFinite(dollars) || dollars === 0) return 0;
  return Math.round(dollars * 100) / 100;
}

export function quoteAdjustmentsTotal(adjustments, items = []) {
  const subtotal = quoteItemsSubtotal(items);
  return Math.round(
    (adjustments ?? []).reduce(
      (sum, row) => sum + quoteAdjustmentSignedAmount(row, subtotal),
      0
    ) * 100
  ) / 100;
}

/** Receipt-ready rows with non-zero signed amounts. */
export function quoteAdjustmentLines(adjustments, items = []) {
  const subtotal = quoteItemsSubtotal(items);
  const lines = [];
  for (const row of adjustments ?? []) {
    const normalized = normalizeQuoteAdjustment(row);
    if (!normalized) continue;
    const signed = quoteAdjustmentSignedAmount(normalized, subtotal);
    if (signed === 0 && !normalized.description) continue;
    if (signed === 0) continue;
    lines.push({
      id: normalized.id,
      kind: normalized.kind,
      description:
        normalized.description || adjustmentKindLabel(normalized.kind),
      amount: signed,
      amountDollars: Math.abs(signed),
      amountPercent: normalized.amount_percent,
    });
  }
  return lines;
}

/**
 * Persist shape stored in orders.quote_bulk_counts (jsonb object).
 * New format: { version: 2, adjustments: [...], card_hv: [...] }
 * Legacy format: { service_key: { count, per_card_off, enabled } }
 */
export function packQuoteAdjustments(adjustments, cardHv = null) {
  const rows = (adjustments ?? [])
    .map((row) => normalizeQuoteAdjustment(row))
    .filter((row) => row && quoteAdjustmentHasContent(row))
    .map((row) => ({
      id: row.id,
      kind: isPriorityAdjustmentRow(row) ? "surcharge" : "adjustment",
      description: row.description,
      amount_dollars: row.amount_dollars,
      amount_percent: row.amount_percent,
    }));

  const hvRows = [];
  if (cardHv && typeof cardHv === "object" && !Array.isArray(cardHv)) {
    for (const [card_id, entry] of Object.entries(cardHv)) {
      const normalized = normalizeCardHvEntry({
        card_id,
        percent: entry?.percent,
        amount_dollars: entry?.amount_dollars,
      });
      if (normalized) hvRows.push(normalized);
    }
  }

  if (rows.length === 0 && hvRows.length === 0) return null;
  return {
    version: 2,
    adjustments: rows,
    ...(hvRows.length > 0 ? { card_hv: hvRows } : {}),
  };
}

/** Editor map: cardId → { percent, amount_dollars } as strings. */
export function unpackQuoteCardHv(stored) {
  if (
    !stored ||
    typeof stored !== "object" ||
    Array.isArray(stored) ||
    stored.version !== 2 ||
    !Array.isArray(stored.card_hv)
  ) {
    return {};
  }
  const out = {};
  for (const row of stored.card_hv) {
    const normalized = normalizeCardHvEntry(row);
    if (!normalized) continue;
    out[normalized.card_id] = {
      percent:
        normalized.percent != null ? String(normalized.percent) : "",
      amount_dollars: String(normalized.amount_dollars),
    };
  }
  return out;
}

/** Attach quote HV fields onto cards for receipt/total helpers. */
export function cardsWithQuoteHv(cards = [], cardHv = {}) {
  return (cards ?? []).map((card) => {
    const entry = cardHv?.[String(card.id)];
    if (!entry) return { ...card, hv_percent: null, hv_amount: null };
    return {
      ...card,
      hv_percent:
        entry.percent === "" || entry.percent == null
          ? null
          : Number(entry.percent),
      hv_amount:
        entry.amount_dollars === "" || entry.amount_dollars == null
          ? null
          : Number(entry.amount_dollars),
    };
  });
}

/**
 * Cards ready for QuoteReceipt / computeQuoteTotal from a stored order.
 * Pending uses 10% from market; later columns keep stored HV (restoring
 * pre-flat 4%/8% when a grandfathered order was rewritten to 10%).
 */
export function quoteCardsFromStoredOrder(order) {
  if (!order) return [];
  const storedHv = unpackQuoteCardHv(order.quote_bulk_counts);
  const baseCards =
    Array.isArray(order.cards) && order.cards.length > 0
      ? order.cards
      : Object.keys(storedHv).map((id) => ({ id }));
  return cardsWithQuoteHv(
    baseCards,
    quoteCardHvMapForOrder(order, baseCards)
  );
}

function legacyBulkEntry(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const count = Math.max(0, Math.floor(Number(value.count) || 0));
    const per_card_off = Number(value.per_card_off) || 0;
    const enabled = value.enabled !== false;
    return { count, per_card_off, enabled };
  }
  const count = Math.max(0, Math.floor(Number(value) || 0));
  return { count, per_card_off: 0, enabled: true };
}

/** Convert legacy per-service bulk map into adjustment rows. */
export function legacyBulkToAdjustments(bulkCalcs) {
  if (!bulkCalcs || typeof bulkCalcs !== "object" || Array.isArray(bulkCalcs)) {
    return [];
  }
  if (bulkCalcs.version === 2) return [];
  const rows = [];
  for (const service of QUOTE_SERVICES) {
    if (service.key === SERVICE_KEYS.CUSTOM) continue;
    const entry = legacyBulkEntry(bulkCalcs[service.key]);
    if (!entry.enabled || entry.count <= 0 || entry.per_card_off <= 0) {
      continue;
    }
    const total =
      Math.round(entry.count * entry.per_card_off * 100) / 100;
    if (total <= 0) continue;
    rows.push({
      id: newAdjustmentId(),
      kind: "discount",
      description: `${service.title} bulk (${entry.count} × $${Number(
        entry.per_card_off
      ).toFixed(2)}/card)`,
      amount_dollars: total,
      amount_percent: null,
    });
  }
  return rows;
}

export function legacyOverrideToAdjustment(label, amount) {
  if (amount == null || !Number.isFinite(Number(amount))) return null;
  const n = Number(amount);
  if (n === 0) return null;
  const text = label != null ? String(label).trim() : "";
  return {
    id: newAdjustmentId(),
    kind: n >= 0 ? "surcharge" : "discount",
    description: text || (n >= 0 ? "Surcharge" : "Discount"),
    amount_dollars: Math.abs(n),
    amount_percent: null,
  };
}

/**
 * Load adjustments from stored quote_bulk_counts (+ optional legacy override).
 * Returns editor-ready rows (string money fields).
 */
export function unpackQuoteAdjustments(
  stored,
  { overrideLabel = "", overrideAmount = null } = {}
) {
  const fromOverride = legacyOverrideToAdjustment(
    overrideLabel,
    overrideAmount
  );
  let rows = [];

  if (
    stored &&
    typeof stored === "object" &&
    !Array.isArray(stored) &&
    stored.version === 2
  ) {
    rows = (Array.isArray(stored.adjustments) ? stored.adjustments : [])
      .map((row) => normalizeQuoteAdjustment(row))
      .filter(Boolean);
    // Only fold leftover override columns when v2 payload is empty.
    if (rows.length === 0 && fromOverride) {
      rows = [normalizeQuoteAdjustment(fromOverride)];
    }
  } else if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    rows = legacyBulkToAdjustments(stored)
      .map((row) => normalizeQuoteAdjustment(row))
      .filter(Boolean);
    if (fromOverride) {
      rows = [...rows, normalizeQuoteAdjustment(fromOverride)];
    }
  } else if (fromOverride) {
    rows = [normalizeQuoteAdjustment(fromOverride)];
  }

  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    description: row.description,
    amount_dollars:
      row.amount_dollars != null ? String(row.amount_dollars) : "",
    amount_percent:
      row.amount_percent != null ? String(row.amount_percent) : "",
  }));
}

export function computeQuoteTotal({
  items,
  cards = null,
  adjustments = null,
  isPriority = false,
  queueSpeed = null,
  cardCount = null,
} = {}) {
  const billableCards = billableQuoteCards(cards);
  const billableItems = billableQuoteItems(items, cards);
  const subtotal = quoteItemsSubtotal(billableItems);
  const cardHv = quoteCardsHvTotal(billableCards);
  const hasCardList = Array.isArray(cards);
  const nonQueueAdjustments = (adjustments ?? []).filter((row) => {
    if (isQueueSpeedAdjustmentRow(row)) return false;
    if (hasCardList && isPsaReadyAdjustmentRow(row)) return false;
    return true;
  });
  const adjustmentTotal = quoteAdjustmentsTotal(
    nonQueueAdjustments,
    billableItems
  );
  const queueFee = resolveQueueSpeedFees({
    cards,
    adjustments,
    isPriority,
    queueSpeed,
    cardCount,
  }).reduce((sum, row) => sum + row.fee, 0);
  const psaFee = hasCardList ? psaReadyFeeFromCards(cards) : 0;
  return (
    Math.round((subtotal + cardHv + adjustmentTotal + queueFee + psaFee) * 100) /
    100
  );
}

/**
 * Quote total from stored order fields (list rows or full order graphs).
 * Uses quote_items + quote_bulk_counts (+ legacy override columns).
 * When `order.cards` include status, canceled cards are excluded from the total.
 */
export function orderQuoteTotalFromStored(order) {
  if (!order) return 0;
  const items = order.quote_items ?? [];
  const adjustments = unpackQuoteAdjustments(order.quote_bulk_counts, {
    overrideLabel: order.quote_override_label ?? "",
    overrideAmount: order.quote_override_amount,
  });
  const cards = quoteCardsFromStoredOrder(order);
  const cardCount = Array.isArray(order.cards)
    ? billableQuoteCards(order.cards).length
    : (order.card_count ?? null);
  return computeQuoteTotal({
    items,
    cards,
    adjustments,
    isPriority: Boolean(order.is_priority),
    queueSpeed: order.queue_speed,
    cardCount,
  });
}

function newAdminLedgerId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `ledger-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** Empty after-completion / restoration-cost row for the admin order editor. */
export function emptyAdminLedgerEntry() {
  return {
    id: newAdminLedgerId(),
    description: "",
    amount_dollars: "",
  };
}

/** Normalize one admin ledger row (after-completion or restoration costs). */
export function normalizeAdminLedgerEntry(row) {
  if (!row || typeof row !== "object") return null;
  const description =
    row.description != null ? String(row.description).trim() : "";
  const dollarsRaw = row.amount_dollars;
  const dollars =
    dollarsRaw === "" || dollarsRaw == null
      ? null
      : Number.isFinite(Number(dollarsRaw))
        ? Number(dollarsRaw)
        : null;
  return {
    id: row.id != null ? String(row.id) : newAdminLedgerId(),
    description,
    amount_dollars: dollars,
  };
}

function adminLedgerEntryHasContent(row) {
  if (!row) return false;
  if ((row.description ?? "").trim()) return true;
  return row.amount_dollars != null && row.amount_dollars !== 0;
}

/** Persist after-completion / restoration costs as a jsonb array. */
export function packAdminLedger(rows) {
  return (rows ?? [])
    .map((row) => normalizeAdminLedgerEntry(row))
    .filter((row) => row && adminLedgerEntryHasContent(row))
    .map((row) => ({
      id: row.id,
      description: row.description,
      amount_dollars: row.amount_dollars,
    }));
}

/** Load after-completion / restoration costs into editor string fields. */
export function unpackAdminLedger(stored) {
  if (!Array.isArray(stored)) return [];
  return stored
    .map((row) => normalizeAdminLedgerEntry(row))
    .filter(Boolean)
    .map((row) => ({
      id: row.id,
      description: row.description,
      amount_dollars:
        row.amount_dollars != null ? String(row.amount_dollars) : "",
    }));
}

export function adminLedgerTotal(rows) {
  return (
    Math.round(
      (rows ?? []).reduce((sum, row) => {
        const normalized = normalizeAdminLedgerEntry(row);
        const amount = normalized?.amount_dollars;
        return sum + (Number.isFinite(amount) ? amount : 0);
      }, 0) * 100
    ) / 100
  );
}

/**
 * Money earned for admin totals: quote + after-completion − restoration spend.
 * After-completion / spend never affect the customer quote.
 */
export function orderEarnedTotalFromStored(order) {
  const quote = orderQuoteTotalFromStored(order);
  const afterCompletion = adminLedgerTotal(order?.after_completion_amounts);
  const costs = adminLedgerTotal(order?.restoration_costs);
  return Math.round((quote + afterCompletion - costs) * 100) / 100;
}

export function hasQuoteData({
  items,
  cards = null,
  adjustments = null,
  isPriority = false,
  queueSpeed = null,
} = {}) {
  const billableItems = billableQuoteItems(items, cards);
  const billableCards = billableQuoteCards(cards);
  if (billableItems.length > 0) return true;
  if (quoteCardsHvTotal(billableCards) > 0) return true;
  if (quoteAdjustmentLines(adjustments, billableItems).length > 0) return true;
  if (isPriority || isPaidQueueSpeed(queueSpeed)) return true;
  if (resolveQueueSpeedFees({ cards, adjustments, isPriority, queueSpeed }).length > 0) {
    return true;
  }
  if (psaReadyFeeRows({ cards, adjustments }).length > 0) return true;
  return false;
}

export function quoteItemCardLabel(item) {
  const name = (item?.card_name || "").trim() || "Card";
  const set = (item?.set_name || "").trim();
  return set ? `${name} (${set})` : name;
}

export function quoteItemLineTotal(item) {
  return Math.round((Number(item?.quote_base_amount) || 0) * 100) / 100;
}

function quoteItemGroupKey(item) {
  const explicitId = quoteItemExplicitCardId(item);
  if (explicitId) return `id:${explicitId}`;
  return `name:${normalizeCardKey(item?.card_name, item?.set_name)}`;
}

/** Group quote lines by card id (preferred) or name/set, preserving first-seen order.
 * Canceled cards are omitted (their amounts are excluded from the quote).
 */
export function groupQuoteItemsByCard(items = [], cards = []) {
  const billableItems = billableQuoteItems(items, cards);
  const billableCards = billableQuoteCards(cards);
  const cardById = new Map(
    billableCards
      .filter((card) => card?.id != null)
      .map((card) => [String(card.id), card])
  );
  const cardByKey = new Map(
    billableCards.map((card) => [
      normalizeCardKey(card.card_name, card.set_name),
      card,
    ])
  );
  const groups = [];
  const indexByKey = new Map();
  for (const item of billableItems) {
    const key = quoteItemGroupKey(item);
    let group = indexByKey.get(key);
    if (!group) {
      const explicitId = quoteItemExplicitCardId(item);
      const card =
        (explicitId ? cardById.get(explicitId) : null) ??
        cardByKey.get(normalizeCardKey(item?.card_name, item?.set_name)) ??
        null;
      const highValueSurcharge = quoteCardHvAmount(card);
      const psaReadyFee = cardIsPsaReady(card) ? PSA_READY_FEE : 0;
      group = {
        key,
        label: quoteItemCardLabel(item),
        items: [],
        servicesSubtotal: 0,
        highValueSurcharge,
        psaReadyFee,
        subtotal: Math.round((highValueSurcharge + psaReadyFee) * 100) / 100,
        card,
      };
      indexByKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
    group.servicesSubtotal =
      Math.round((group.servicesSubtotal + quoteItemLineTotal(item)) * 100) /
      100;
    group.subtotal =
      Math.round(
        (group.servicesSubtotal +
          group.highValueSurcharge +
          (group.psaReadyFee || 0)) *
          100
      ) / 100;
  }

  // Cards with HV or PSA ready but no quote services still need a receipt row.
  for (const card of billableCards) {
    const key =
      card?.id != null
        ? `id:${String(card.id)}`
        : `name:${normalizeCardKey(card.card_name, card.set_name)}`;
    if (indexByKey.has(key)) continue;
    // Legacy name-keyed groups may already cover this card.
    if (
      card?.id != null &&
      indexByKey.has(`name:${normalizeCardKey(card.card_name, card.set_name)}`)
    ) {
      continue;
    }
    const highValueSurcharge = quoteCardHvAmount(card);
    const psaReadyFee = cardIsPsaReady(card) ? PSA_READY_FEE : 0;
    if (highValueSurcharge <= 0 && psaReadyFee <= 0) continue;
    groups.push({
      key,
      label: quoteItemCardLabel(card),
      items: [],
      servicesSubtotal: 0,
      highValueSurcharge,
      psaReadyFee,
      subtotal: Math.round((highValueSurcharge + psaReadyFee) * 100) / 100,
      card,
    });
  }

  return groups;
}

/** True when a stored/email quote receipt has any customer-facing lines. */
export function quoteReceiptHasContent(receipt) {
  if (!receipt || typeof receipt !== "object") return false;
  if ((receipt.cards ?? []).length > 0) return true;
  if ((receipt.adjustments ?? []).length > 0) return true;
  if ((receipt.queueFees ?? []).some((row) => Number(row?.amount) > 0)) {
    return true;
  }
  if ((receipt.psaReadyFees ?? []).some((row) => Number(row?.amount) > 0)) {
    return true;
  }
  return false;
}

/** Paid queue-speed rows on a receipt snapshot. */
export function receiptQueueFeeRows(receipt) {
  return (receipt?.queueFees ?? []).filter((row) => Number(row?.amount) > 0);
}

/** PSA ready rows on a receipt snapshot. */
export function receiptPsaReadyFeeRows(receipt) {
  return (receipt?.psaReadyFees ?? []).filter((row) => Number(row?.amount) > 0);
}

/**
 * Snapshot of the admin QuoteReceipt for emails.
 * Same grouping and totals as the admin order page receipt.
 */
export function buildQuoteReceiptPayload({
  items,
  cards = null,
  adjustments = null,
  isPriority = false,
  queueSpeed = null,
  cardCount = null,
  includeNotes = false,
} = {}) {
  const groups = groupQuoteItemsByCard(items, cards);
  const billableItems = billableQuoteItems(items, cards);
  const hasCardList = Array.isArray(cards);
  const nonPriorityAdjustments = (adjustments ?? []).filter((row) => {
    if (isPriorityAdjustmentRow(row)) return false;
    if (hasCardList && isPsaReadyAdjustmentRow(row)) return false;
    return true;
  });
  const adjustmentLines = quoteAdjustmentLines(
    nonPriorityAdjustments,
    billableItems
  );
  const queueFees = resolveQueueSpeedFees({
    cards,
    adjustments,
    isPriority,
    queueSpeed,
    cardCount,
  }).map((row) => ({
    speed: row.speed,
    description: row.description,
    amount: row.fee,
  }));
  const total = computeQuoteTotal({
    items,
    cards,
    adjustments,
    isPriority,
    queueSpeed,
    cardCount,
  });

  return {
    cards: groups.map((group) => {
      const note = includeNotes
        ? String(group.card?.admin_note ?? "").trim()
        : "";
      return {
        cardId: group.card?.id != null ? String(group.card.id) : null,
        label: group.label,
        subtotal: group.subtotal,
        lines: [
          ...group.items.map((item) => ({
            label:
              normalizeServiceDisplayTitle(item.service_label) || "Service",
            amount: quoteItemLineTotal(item),
          })),
          ...(group.highValueSurcharge > 0
            ? [
                {
                  label: "High-value fee",
                  amount: group.highValueSurcharge,
                },
              ]
            : []),
          ...(group.psaReadyFee > 0
            ? [
                {
                  label: PSA_READY_LABEL,
                  amount: group.psaReadyFee,
                },
              ]
            : []),
        ],
        ...(note ? { note } : {}),
      };
    }),
    adjustments: adjustmentLines.map((line) => ({
      description: line.description,
      amount: line.amount,
      amountPercent: line.amountPercent ?? null,
    })),
    queueFees,
    total,
  };
}
