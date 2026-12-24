import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import {
  billableQuoteCards,
  billableQuoteItems,
  isPriorityAdjustmentRow,
  quoteAdjustmentLines,
} from "@/lib/servicePricing";
import { QUEUE_SPEED_FEE, cardQueueSpeed } from "@/lib/queueSpeed";
import {
  PSA_READY_FEE,
  cardIsPsaReady,
  isPsaReadyAdjustmentRow,
} from "@/lib/psaReady";

export const ORDER_CONTRACTS_BUCKET = "order-contracts";
export const POKEPATCH_REPRESENTATIVE_NAME = "Ray Li";

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN_X = 50;
const MARGIN_TOP = 46;
const MARGIN_BOTTOM = 46;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const FONT_SIZE = 9.5;
const TITLE_SIZE = 18;
const SUBTITLE_SIZE = 10.5;
const SECTION_SIZE = 10;
const LINE_HEIGHT = 12.5;
const TABLE_ROW_HEIGHT = 16;
const TABLE_HEADER_SIZE = 7.5;

const INK = rgb(0.12, 0.12, 0.14);
const INK_MUTED = rgb(0.32, 0.32, 0.35);
const RULE = rgb(0.72, 0.72, 0.74);
const RULE_SOFT = rgb(0.86, 0.86, 0.87);
const HEADER_BAND = rgb(0.95, 0.95, 0.96);

/** Shared agreement copy for the PDF and on-page customer review. */
export const CONTRACT_AGREEMENT_INTRO =
  'This Agreement is between PokéPatch ("Restorer") and the undersigned customer ("Customer") regarding the Pokémon card(s) submitted for restoration under this Agreement.';

export const AGREEMENT_PARAS = [
  "Customer agrees to pay PokéPatch the Restoration Fee listed for each card for the restoration services described or agreed upon. Restoration Fees are separate from the Near Mint Raw Market Values.",
  "The Restoration Fee listed for each card is based on the information available at the time of this Agreement and is subject to change as described under \"Additional Damage & Price Changes\" below.",
  "Customer provides the card(s) to PokéPatch for restoration. Customer retains ownership of the card(s) while they are in PokéPatch's possession, except as stated below for unpaid completed cards.",
  "Before restoration, PokéPatch will photograph each card and upload those photographs to Customer's order on the PokéPatch website, where Customer can access them (the \"Before Photos\"). The Before Photos document each card's condition when PokéPatch received it. PokéPatch will also photograph each card after restoration and before returning it to Customer.",
  "Each card is covered and insured under this Agreement based only on its condition as shown in its Before Photos. The Before Photos, taken by PokéPatch and uploaded to Customer's order on the PokéPatch website, are the only photographs used to establish a card's condition for coverage and to determine whether a card was damaged while in PokéPatch's possession. Photographs from any other source, including photographs taken by Customer or submitted when requesting a quote, will not be used for that purpose.",
  "Any damage, wear, or defect that is shown in the Before Photos, or that otherwise existed before PokéPatch received the card, is pre-existing. Pre-existing damage is not covered and is not PokéPatch's responsibility.",
  "PokéPatch will use reasonable care when handling and restoring the card(s).",
  "If a card is lost, stolen, misplaced, destroyed, or otherwise cannot be returned to Customer, PokéPatch will pay Customer the Near Mint Raw Market Value as stated in this contract.",
  "If PokéPatch damages a card so that its condition is materially worse than the condition shown in its Before Photos, Customer may choose either:",
];

export const AGREEMENT_DAMAGE_CHOICES = [
  "1. Receive the damaged card back, with no payment from PokéPatch;",
  "2. Receive the Near Mint Raw Market Value as stated in this contract, in which case PokéPatch will retain the damaged card.",
];

export const DAMAGES = [
  "New creases",
  "Deep scratches",
  "Whitening or edge damage",
  "Discoloration",
  "Staining",
  "Tears",
  "Dents",
];

export const AGREEMENT_TAIL = [
  "The Near Mint Raw Market Value is the mutually agreed market value of each card in raw Near Mint condition at the time this Agreement is signed. The parties may use recent eBay sold listings or another mutually agreed source to determine this amount. Once agreed upon and entered above, the Near Mint Raw Market Value will control regardless of future changes in market value.",
  "Once a card has been handed directly back to Customer, PokéPatch's responsibility and coverage for that card under this Agreement ends. After a card has been returned to Customer, it is no longer covered or insured by PokéPatch.",
];

export const PRICE_CHANGE_PARAS = [
  "If PokéPatch finds additional damage after taking a closer look at a card or once restoration begins, the Restoration Fee for that card is subject to change.",
  "Before performing any additional restoration or adding any additional charge, PokéPatch will message Customer to describe the additional damage and the additional charge. PokéPatch will perform the additional restoration and add the additional charge only if Customer approves.",
  "If Customer approves, the additional charge becomes part of the Restoration Fee for that card. If Customer does not approve, PokéPatch will not perform the additional restoration or add the additional charge.",
  "PokéPatch will also tell Customer if any charge should be removed.",
];

export const UNPAID_COMPLETED_CARDS_PARAS = [
  "If the Restoration Fee for a card is not paid in full within 30 days after PokéPatch completes restoration of that card, Customer gives up all rights to that unpaid card.",
  "PokéPatch then owns the card and may sell it, keep it, or otherwise deal with it as PokéPatch chooses, without further notice or payment to Customer.",
];

export const RESULTS_AND_ALTERATION_PARAS = [
  "PokéPatch does not guarantee that a restored card will be considered unaltered by a grading company, marketplace, collector, or any other third party. There is always a risk that a restored card may be identified, labeled, or graded as altered. Customer accepts that risk and agrees that PokéPatch is not responsible for any such determination, or for any resulting loss in value, salability, or collectibility.",
  "Whitening restoration carries particular risk. Whether a card treated for whitening will pass PSA grading or later be identified as altered depends on the nature of the whitening itself, and often cannot be known until after restoration is complete, including after ink is applied.",
  "Customer accepts that restoration may not perfectly repair every form of damage on a card. Some damage may remain visible or incompletely corrected after restoration.",
  "The Restoration Fee is payment for a reasonable attempt to restore the card(s) and for reasonable results, not for perfect or guaranteed results. Payment remains due on that basis even if the outcome is not perfect, or if a card is later graded or otherwise treated as altered.",
];

export const ACKNOWLEDGMENT_PARAS = [
  "By signing below, Customer confirms that the card information is accurate, each card has been photographed before restoration, and all Restoration Fees and Near Mint Raw Market Values have been reviewed and mutually accepted.",
  "Customer understands and agrees that each card is covered and insured based only on its condition as shown in the Before Photos taken by PokéPatch and uploaded to Customer's order on the PokéPatch website, and that no other photographs will be used to determine coverage.",
  "Customer confirms that they have read and understood this Agreement and agree to all of its terms.",
];

/** Parse a money field without rounding. Empty → null. */
export function parseExactMoney(value) {
  if (value === "" || value == null) return null;
  if (typeof value === "string") {
    const trimmed = value.trim().replace(/^\$/, "");
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Dollar string for display/PDF. Negatives render as -$1.25, not $-1.25. */
export function formatContractMoney(value) {
  const n = parseExactMoney(value);
  if (n == null) return "";
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toFixed(2)}`;
}

function formatAdjustmentPercent(percent) {
  const n = Number(percent);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n % 1 === 0 ? String(n) : n.toFixed(2);
}

/** Customer-facing adjustment label, with percent when the row used one. */
export function formatContractAdjustmentLabel(row) {
  const description =
    String(row?.description ?? "").trim() || "Adjustment";
  const percentLabel = formatAdjustmentPercent(row?.amount_percent);
  return percentLabel ? `${description} (${percentLabel}%)` : description;
}

function contractTotalMoney(cards, field) {
  let cents = 0;
  let hasAny = false;
  for (const row of cards ?? []) {
    const n = parseExactMoney(row?.[field]);
    if (n == null) continue;
    cents += Math.round(n * 100);
    hasAny = true;
  }
  return hasAny ? cents / 100 : null;
}

/** Sum of per-card restoration fees. Null when no parseable fees. */
export function contractTotalRestorationFee(cards) {
  return contractTotalMoney(cards, "restoration_fee");
}

/** Sum of per-card Near Mint Raw market values. Null when no parseable values. */
export function contractTotalMarketValue(cards) {
  return contractTotalMoney(cards, "market_value_raw_nm");
}

/**
 * Amount the customer pays: restoration fees + order-level adjustments.
 * Queue-speed and PSA-ready fees already live on each card's restoration fee,
 * so those auto-synced adjustment rows are excluded when the payload is built.
 */
export function contractCustomerTotal(cards, adjustments) {
  const fee = contractTotalRestorationFee(cards);
  const adj = contractTotalMoney(adjustments, "amount");
  if (fee == null && adj == null) return null;
  return Math.round(((fee ?? 0) + (adj ?? 0)) * 100) / 100;
}

/** Manual quote adjustments from the live order (excludes queue/PSA auto rows). */
export function contractAdjustmentLinesFromDraft(draft) {
  const items = billableQuoteItems(
    draft?.quote_items ?? [],
    draft?.cards ?? []
  );
  const rows = (draft?.quote_adjustments ?? []).filter(
    (row) => !isPriorityAdjustmentRow(row) && !isPsaReadyAdjustmentRow(row)
  );
  return quoteAdjustmentLines(rows, items).map((line) => ({
    description: line.description,
    amount: line.amount,
    amount_percent: line.amountPercent ?? null,
  }));
}

/**
 * Helvetica is WinAnsi-encoded. pdf-lib throws
 * `WinAnsi cannot encode "★" (0x2605)` on TCG glyphs in card names
 * (Gold Star ★, Prism Star ◇, Nidoran♀/♂, Delta Species δ).
 */
const WINANSI_REPLACEMENTS = {
  "\u2605": "*", // ★
  "\u2606": "*", // ☆
  "\u25C7": "*", // ◇
  "\u2640": "(F)", // ♀
  "\u2642": "(M)", // ♂
  "\u03B4": "d", // δ
  "\u0394": "D",
};

// CP1252 0x80–0x9F: not Latin-1, but Helvetica can still draw them.
const WINANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

function isWinAnsiChar(ch) {
  const code = ch.codePointAt(0);
  if (code >= 0x20 && code <= 0x7e) return true;
  if (code >= 0xa0 && code <= 0xff) return true;
  return WINANSI_EXTRA.has(ch);
}

function toWinAnsi(text) {
  let out = "";
  for (const ch of String(text ?? "")) {
    const mapped = WINANSI_REPLACEMENTS[ch];
    if (mapped != null) {
      out += mapped;
      continue;
    }
    const code = ch.codePointAt(0);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += " ";
      continue;
    }
    if (isWinAnsiChar(ch)) {
      out += ch;
      continue;
    }
    const folded = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
    if (folded && folded !== ch) {
      out += toWinAnsi(folded);
      continue;
    }
    out += "?";
  }
  return out;
}

function wrapText(text, font, size, maxWidth) {
  const words = toWinAnsi(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const next = `${current} ${words[i]}`;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) {
      current = next;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function truncateToWidth(text, font, size, maxWidth) {
  const raw = toWinAnsi(text);
  if (font.widthOfTextAtSize(raw, size) <= maxWidth) return raw;
  let out = raw;
  while (out.length > 0 && font.widthOfTextAtSize(`${out}…`, size) > maxWidth) {
    out = out.slice(0, -1);
  }
  return out ? `${out}…` : "";
}

/** Exact per-card restoration fee: coded services + HV + priority (if on). */
export function contractRestorationFeeForCard(card, draft) {
  const cardId = String(card?.id ?? "");
  let fee = 0;
  for (const item of draft?.quote_items ?? []) {
    if (String(item?.card_pick ?? "") !== cardId) continue;
    const amount = parseExactMoney(item.quote_base_amount);
    if (amount != null) fee += amount;
  }
  const hvEntry = draft?.quote_card_hv?.[cardId];
  const hv = parseExactMoney(hvEntry?.amount_dollars);
  if (hv != null && hv > 0) fee += hv;
  const speedFee = QUEUE_SPEED_FEE[cardQueueSpeed(card)] ?? 0;
  if (speedFee > 0) fee += speedFee;
  if (cardIsPsaReady(card)) fee += PSA_READY_FEE;
  return fee;
}

/** Build contract PDF payload from the live order draft (read-only source). */
export function buildContractPrefillFromDraft(draft) {
  const cards = billableQuoteCards(draft?.cards ?? []);
  const rows = [];

  for (const card of cards) {
    const name = String(card.card_name ?? "").trim();
    const set = String(card.set_name ?? "").trim();
    const restorationFee = contractRestorationFeeForCard(card, draft);
    const nm = parseExactMoney(card.market_value_raw_nm);
    rows.push({
      id: String(card.id),
      card_name: name,
      set_name: set,
      restoration_fee: restorationFee,
      market_value_raw_nm: nm == null ? "" : nm,
    });
  }

  return {
    // Customer signs offline — leave Name blank for them to fill in.
    customer_name: "",
    representative_name: POKEPATCH_REPRESENTATIVE_NAME,
    agreement_date: formatContractDate(),
    cards: rows,
    adjustments: contractAdjustmentLinesFromDraft(draft),
  };
}

/** Normalize money for equality checks (two-decimal currency). */
function normalizeMoneyForCompare(value) {
  const n = parseExactMoney(value);
  if (n == null) return null;
  return Math.round(n * 100) / 100;
}

/**
 * Snapshot of order fields that affect the unsigned PDF (excludes date/name).
 * Used to tell whether a prepared contract still matches the live order.
 */
export function contractOrderSnapshot(payload) {
  const cards = Array.isArray(payload?.cards) ? payload.cards : [];
  const adjustments = Array.isArray(payload?.adjustments)
    ? payload.adjustments
    : [];
  return {
    representative_name: String(payload?.representative_name ?? "").trim(),
    cards: cards
      .map((row) => ({
        id: String(row?.id ?? ""),
        card_name: String(row?.card_name ?? "").trim(),
        set_name: String(row?.set_name ?? "").trim(),
        restoration_fee: normalizeMoneyForCompare(row?.restoration_fee),
        market_value_raw_nm: normalizeMoneyForCompare(row?.market_value_raw_nm),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    adjustments: adjustments.map((row) => ({
      description: String(row?.description ?? "").trim(),
      amount: normalizeMoneyForCompare(row?.amount),
      amount_percent: normalizeMoneyForCompare(row?.amount_percent),
    })),
  };
}

/** True when stored prepared payload matches the live order draft snapshot. */
export function isContractPayloadUpToDate(storedPayload, livePayload) {
  return (
    JSON.stringify(contractOrderSnapshot(storedPayload)) ===
    JSON.stringify(contractOrderSnapshot(livePayload))
  );
}

export function formatContractDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export const REP_SIGNATURE_PUBLIC_PATH =
  "/contracts/pokepatch-rep-signature.png";

/** Load the PokéPatch rep signature PNG (transparent bg) for stamping. */
export async function loadRepSignaturePngBytes() {
  if (typeof fetch !== "function") return null;
  try {
    const response = await fetch(REP_SIGNATURE_PUBLIC_PATH);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

function ensureSpace(ctx, needed) {
  if (ctx.y - needed >= MARGIN_BOTTOM) return;
  ctx.page = ctx.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  ctx.y = PAGE_HEIGHT - MARGIN_TOP;
}

function drawRule(ctx, { soft = false } = {}) {
  ctx.page.drawLine({
    start: { x: MARGIN_X, y: ctx.y },
    end: { x: PAGE_WIDTH - MARGIN_X, y: ctx.y },
    thickness: soft ? 0.5 : 1,
    color: soft ? RULE_SOFT : RULE,
  });
}

function drawHeader(ctx) {
  ensureSpace(ctx, 72);
  ctx.page.drawText("POKÉPATCH", {
    x: MARGIN_X,
    y: ctx.y,
    size: TITLE_SIZE,
    font: ctx.bold,
    color: INK,
  });
  ctx.y -= 16;
  ctx.page.drawText(
    "Pokémon Card Restoration — Customer Property & Liability Agreement",
    {
      x: MARGIN_X,
      y: ctx.y,
      size: SUBTITLE_SIZE,
      font: ctx.bold,
      color: INK_MUTED,
    }
  );
  ctx.y -= 8;
  drawRule(ctx);
  ctx.y -= 14;

  for (const line of wrapText(
    CONTRACT_AGREEMENT_INTRO,
    ctx.font,
    FONT_SIZE,
    CONTENT_WIDTH
  )) {
    ensureSpace(ctx, LINE_HEIGHT + 2);
    ctx.page.drawText(line, {
      x: MARGIN_X,
      y: ctx.y,
      size: FONT_SIZE,
      font: ctx.font,
      color: INK,
    });
    ctx.y -= LINE_HEIGHT;
  }
  ctx.y -= 10;
}

function drawSectionTitle(ctx, title) {
  ensureSpace(ctx, 28);
  ctx.page.drawText(title, {
    x: MARGIN_X,
    y: ctx.y,
    size: SECTION_SIZE,
    font: ctx.bold,
    color: INK,
  });
  ctx.y -= 5;
  drawRule(ctx);
  ctx.y -= 12;
}

function drawWrappedParagraph(ctx, text, { indent = 0, bullet = false } = {}) {
  const bulletGap = bullet ? 12 : 0;
  const maxWidth = CONTENT_WIDTH - indent - bulletGap;
  const lines = wrapText(text, ctx.font, FONT_SIZE, maxWidth);
  for (let i = 0; i < lines.length; i += 1) {
    ensureSpace(ctx, LINE_HEIGHT + 2);
    if (bullet && i === 0) {
      ctx.page.drawText("•", {
        x: MARGIN_X + indent,
        y: ctx.y,
        size: FONT_SIZE,
        font: ctx.font,
        color: INK,
      });
    }
    ctx.page.drawText(lines[i], {
      x: MARGIN_X + indent + bulletGap,
      y: ctx.y,
      size: FONT_SIZE,
      font: ctx.font,
      color: INK,
    });
    ctx.y -= LINE_HEIGHT;
  }
  ctx.y -= 5;
}

function drawTable(ctx, cards, adjustments = []) {
  // Widths must sum to CONTENT_WIDTH.
  const cols = [
    { label: "Card Name", width: 170, align: "left" },
    { label: "Set / Expansion", width: 140, align: "left" },
    {
      label: "Restoration Fee",
      lines: ["Restoration", "Fee"],
      width: 96,
      align: "right",
    },
    {
      label: "Near Mint Raw Market Value",
      lines: ["Near Mint Raw", "Market Value"],
      width: 106,
      align: "right",
    },
  ];

  const headerLines = cols.map((col) =>
    Array.isArray(col.lines)
      ? col.lines
      : wrapText(col.label, ctx.bold, TABLE_HEADER_SIZE, col.width - 8)
  );
  const headerLineCount = Math.max(
    1,
    ...headerLines.map((lines) => lines.length)
  );
  const headerPadY = 5;
  const headerBlockHeight = headerLineCount * 9 + headerPadY * 2;

  ensureSpace(ctx, headerBlockHeight + TABLE_ROW_HEIGHT * 2);

  // Header band
  ctx.page.drawRectangle({
    x: MARGIN_X,
    y: ctx.y - headerBlockHeight + 4,
    width: CONTENT_WIDTH,
    height: headerBlockHeight,
    color: HEADER_BAND,
  });

  let x = MARGIN_X;
  for (let i = 0; i < cols.length; i += 1) {
    const col = cols[i];
    const lines = headerLines[i];
    let lineY = ctx.y - headerPadY;
    for (const line of lines) {
      const textWidth = ctx.bold.widthOfTextAtSize(line, TABLE_HEADER_SIZE);
      const textX =
        col.align === "right"
          ? x + col.width - 6 - textWidth
          : x + 6;
      ctx.page.drawText(line, {
        x: textX,
        y: lineY,
        size: TABLE_HEADER_SIZE,
        font: ctx.bold,
        color: INK_MUTED,
      });
      lineY -= 9;
    }
    x += col.width;
  }

  ctx.y -= headerBlockHeight;
  drawRule(ctx);
  ctx.y -= TABLE_ROW_HEIGHT;

  const rows =
    cards.length > 0
      ? cards
      : [
          {
            card_name: "",
            set_name: "",
            restoration_fee: "",
            market_value_raw_nm: "",
          },
        ];

  const adjRows = Array.isArray(adjustments) ? adjustments : [];
  const totalFee = contractTotalRestorationFee(cards);
  const customerTotal = contractCustomerTotal(cards, adjRows);

  rows.forEach((row, rowIndex) => {
    ensureSpace(ctx, TABLE_ROW_HEIGHT + 4);
    if (rowIndex % 2 === 1) {
      ctx.page.drawRectangle({
        x: MARGIN_X,
        y: ctx.y - 4,
        width: CONTENT_WIDTH,
        height: TABLE_ROW_HEIGHT,
        color: rgb(0.985, 0.985, 0.988),
      });
    }

    const values = [
      truncateToWidth(row.card_name, ctx.font, FONT_SIZE, cols[0].width - 12),
      truncateToWidth(row.set_name, ctx.font, FONT_SIZE, cols[1].width - 12),
      truncateToWidth(
        row.restoration_fee === "" || row.restoration_fee == null
          ? ""
          : formatContractMoney(row.restoration_fee),
        ctx.font,
        FONT_SIZE,
        cols[2].width - 12
      ),
      truncateToWidth(
        row.market_value_raw_nm === "" || row.market_value_raw_nm == null
          ? ""
          : formatContractMoney(row.market_value_raw_nm),
        ctx.font,
        FONT_SIZE,
        cols[3].width - 12
      ),
    ];

    let cx = MARGIN_X;
    for (let i = 0; i < cols.length; i += 1) {
      const col = cols[i];
      const value = values[i];
      const textWidth = ctx.font.widthOfTextAtSize(value, FONT_SIZE);
      const textX =
        col.align === "right" ? cx + col.width - 6 - textWidth : cx + 6;
      ctx.page.drawText(value, {
        x: textX,
        y: ctx.y,
        size: FONT_SIZE,
        font: ctx.font,
        color: INK,
      });
      cx += col.width;
    }

    ctx.y -= 4;
    drawRule(ctx, { soft: true });
    ctx.y -= TABLE_ROW_HEIGHT - 4;
  });

  if (totalFee != null) {
    drawTableTotalRow(ctx, cols, "Total Restoration Fee", totalFee);
  }
  if (adjRows.length > 0) {
    for (const adj of adjRows) {
      drawAdjustmentRow(ctx, cols, adj);
    }
    if (customerTotal != null) {
      drawTableTotalRow(ctx, cols, "Total", customerTotal);
    }
  }

  ctx.y -= 8;
}

function feeColumnEnd(cols) {
  return MARGIN_X + cols[0].width + cols[1].width + cols[2].width;
}

/** Shaded footer row inside the card table: label beside the fee column, amount in it. */
function drawTableTotalRow(ctx, cols, label, amount) {
  ensureSpace(ctx, TABLE_ROW_HEIGHT + 8);
  ctx.page.drawRectangle({
    x: MARGIN_X,
    y: ctx.y - 4,
    width: CONTENT_WIDTH,
    height: TABLE_ROW_HEIGHT,
    color: HEADER_BAND,
  });

  const value = formatContractMoney(amount);
  const feeColStart = MARGIN_X + cols[0].width + cols[1].width;
  const feeColEnd = feeColumnEnd(cols);

  ctx.page.drawText(label, {
    x: feeColStart - 6 - ctx.bold.widthOfTextAtSize(label, FONT_SIZE),
    y: ctx.y,
    size: FONT_SIZE,
    font: ctx.bold,
    color: INK,
  });
  ctx.page.drawText(value, {
    x: feeColEnd - 6 - ctx.bold.widthOfTextAtSize(value, FONT_SIZE),
    y: ctx.y,
    size: FONT_SIZE,
    font: ctx.bold,
    color: INK,
  });

  ctx.y -= 4;
  drawRule(ctx);
  ctx.y -= TABLE_ROW_HEIGHT - 4;
}

function drawAdjustmentRow(ctx, cols, row) {
  ensureSpace(ctx, TABLE_ROW_HEIGHT + 4);
  const labelWidth = cols[0].width + cols[1].width - 12;
  const label = truncateToWidth(
    formatContractAdjustmentLabel(row),
    ctx.font,
    FONT_SIZE,
    labelWidth
  );
  const value = formatContractMoney(row?.amount);
  const feeColEnd = feeColumnEnd(cols);

  ctx.page.drawText(label, {
    x: MARGIN_X + 6,
    y: ctx.y,
    size: FONT_SIZE,
    font: ctx.font,
    color: INK,
  });
  ctx.page.drawText(value, {
    x: feeColEnd - 6 - ctx.font.widthOfTextAtSize(value, FONT_SIZE),
    y: ctx.y,
    size: FONT_SIZE,
    font: ctx.font,
    color: INK,
  });

  ctx.y -= 4;
  drawRule(ctx, { soft: true });
  ctx.y -= TABLE_ROW_HEIGHT - 4;
}

function drawLabeledLine(ctx, label, value = "", { lineWidth = 280 } = {}) {
  ensureSpace(ctx, 22);
  ctx.page.drawText(label, {
    x: MARGIN_X,
    y: ctx.y,
    size: FONT_SIZE,
    font: ctx.font,
    color: INK,
  });
  const labelWidth = ctx.font.widthOfTextAtSize(label, FONT_SIZE);
  const startX = MARGIN_X + labelWidth + 6;
  if (value) {
    ctx.page.drawText(toWinAnsi(value), {
      x: startX,
      y: ctx.y,
      size: FONT_SIZE,
      font: ctx.font,
      color: INK,
    });
  } else {
    ctx.page.drawLine({
      start: { x: startX, y: ctx.y - 1 },
      end: { x: Math.min(startX + lineWidth, PAGE_WIDTH - MARGIN_X), y: ctx.y - 1 },
      thickness: 0.7,
      color: RULE,
    });
  }
  ctx.y -= 20;
}

function drawInkSignature(ctx, label, signatureImage) {
  ensureSpace(ctx, signatureImage ? 70 : 22);
  ctx.page.drawText(label, {
    x: MARGIN_X,
    y: ctx.y,
    size: FONT_SIZE,
    font: ctx.font,
    color: INK,
  });
  const labelWidth = ctx.font.widthOfTextAtSize(label, FONT_SIZE);
  const sigX = MARGIN_X + labelWidth + 8;

  if (signatureImage) {
    const maxWidth = 150;
    const maxHeight = 42;
    const scale = Math.min(
      maxWidth / signatureImage.width,
      maxHeight / signatureImage.height
    );
    const drawWidth = signatureImage.width * scale;
    const drawHeight = signatureImage.height * scale;
    // Drop below the label so the image never intersects text above.
    ctx.y -= 8;
    ctx.page.drawImage(signatureImage, {
      x: sigX,
      y: ctx.y - drawHeight,
      width: drawWidth,
      height: drawHeight,
    });
    ctx.y -= drawHeight + 14;
  } else {
    ctx.page.drawLine({
      start: { x: sigX, y: ctx.y - 1 },
      end: { x: PAGE_WIDTH - MARGIN_X, y: ctx.y - 1 },
      thickness: 0.7,
      color: RULE,
    });
    ctx.y -= 22;
  }
}

function drawSignatureBlock(
  ctx,
  payload,
  { repSignatureImage = null, customerSignatureImage = null } = {}
) {
  drawSectionTitle(ctx, "ACKNOWLEDGMENT & SIGNATURES");
  for (const para of ACKNOWLEDGMENT_PARAS) {
    drawWrappedParagraph(ctx, para);
  }

  const customerName = String(payload.customer_name ?? "").trim();
  const customerDate = String(payload.customer_signed_date ?? "").trim();
  const repName =
    String(payload.representative_name ?? "").trim() ||
    POKEPATCH_REPRESENTATIVE_NAME;
  const agreementDate =
    String(payload.agreement_date ?? "").trim() || formatContractDate();

  // Name/signature/date × 2 parties; ink images need extra vertical room.
  ensureSpace(ctx, customerSignatureImage || repSignatureImage ? 260 : 200);
  ctx.y -= 4;

  ctx.page.drawText("Customer", {
    x: MARGIN_X,
    y: ctx.y,
    size: 8,
    font: ctx.bold,
    color: INK_MUTED,
  });
  ctx.y -= 14;
  drawLabeledLine(ctx, "Name:", customerName, { lineWidth: 320 });
  drawInkSignature(ctx, "Signature:", customerSignatureImage);
  drawLabeledLine(ctx, "Date:", customerDate, { lineWidth: 160 });

  ctx.y -= 8;
  ctx.page.drawText("PokéPatch", {
    x: MARGIN_X,
    y: ctx.y,
    size: 8,
    font: ctx.bold,
    color: INK_MUTED,
  });
  ctx.y -= 14;
  drawLabeledLine(ctx, "Representative:", repName, { lineWidth: 260 });
  drawInkSignature(ctx, "Signature:", repSignatureImage);
  drawLabeledLine(ctx, "Date:", agreementDate, { lineWidth: 160 });
}

function drawPageNumbers(doc, font) {
  const pages = doc.getPages();
  const total = pages.length;
  if (total <= 1) return;
  for (let i = 0; i < total; i += 1) {
    const page = pages[i];
    const label = `${i + 1} / ${total}`;
    const width = font.widthOfTextAtSize(label, 8);
    page.drawText(label, {
      x: PAGE_WIDTH - MARGIN_X - width,
      y: 24,
      size: 8,
      font,
      color: INK_MUTED,
    });
  }
}

/**
 * Build a filled liability-agreement PDF for the given payload.
 * Table grows with card count (no 6-row cap).
 * @param {object} payload
 * @param {{ customerSignaturePngBytes?: Uint8Array|null }} [options]
 * @returns {Promise<Uint8Array>}
 */
export async function buildOrderContractPdf(payload, options = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const ctx = {
    doc,
    page,
    font,
    bold,
    y: PAGE_HEIGHT - MARGIN_TOP,
  };

  async function embedPngOrNull(bytes) {
    if (!bytes?.length) return null;
    try {
      return await doc.embedPng(bytes);
    } catch {
      return null;
    }
  }

  const [repSignatureImage, customerSignatureImage] = await Promise.all([
    embedPngOrNull(await loadRepSignaturePngBytes()),
    embedPngOrNull(options.customerSignaturePngBytes),
  ]);

  drawHeader(ctx);

  drawSectionTitle(ctx, "RESTORATION ORDER");
  drawTable(
    ctx,
    Array.isArray(payload?.cards) ? payload.cards : [],
    Array.isArray(payload?.adjustments) ? payload.adjustments : []
  );

  drawSectionTitle(ctx, "AGREEMENT");
  for (const para of AGREEMENT_PARAS) {
    drawWrappedParagraph(ctx, para);
  }
  for (const choice of AGREEMENT_DAMAGE_CHOICES) {
    drawWrappedParagraph(ctx, choice, { indent: 10 });
  }
  drawWrappedParagraph(ctx, "Covered damage includes:");
  for (const item of DAMAGES) {
    drawWrappedParagraph(ctx, item, { bullet: true, indent: 10 });
  }
  for (const para of AGREEMENT_TAIL) {
    drawWrappedParagraph(ctx, para);
  }

  drawSectionTitle(ctx, "ADDITIONAL DAMAGE & PRICE CHANGES");
  for (const para of PRICE_CHANGE_PARAS) {
    drawWrappedParagraph(ctx, para);
  }

  drawSectionTitle(ctx, "UNPAID COMPLETED CARDS");
  for (const para of UNPAID_COMPLETED_CARDS_PARAS) {
    drawWrappedParagraph(ctx, para);
  }

  drawSectionTitle(ctx, "RESTORATION RESULTS & ALTERATION RISK");
  for (const para of RESULTS_AND_ALTERATION_PARAS) {
    drawWrappedParagraph(ctx, para);
  }

  drawSignatureBlock(ctx, payload ?? {}, {
    repSignatureImage,
    customerSignatureImage,
  });
  drawPageNumbers(doc, font);

  return doc.save();
}

export function signedContractPath(orderId) {
  return `${orderId}/signed.pdf`;
}

export const DEFAULT_CONTRACT_NOTIFY_SUBJECT =
  "Your PokéPatch restoration agreement is ready";

export function defaultContractNotifyBody(displayId) {
  const orderLine =
    displayId != null && String(displayId).trim() !== ""
      ? ` for order #${displayId}`
      : "";
  return [
    `Your property & liability agreement${orderLine} is ready on My Orders.`,
    "",
    "Open that order page to read the agreement and sign it at the bottom.",
    "",
    "Thanks,",
    "PokéPatch",
  ].join("\n");
}
