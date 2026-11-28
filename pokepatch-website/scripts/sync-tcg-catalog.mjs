#!/usr/bin/env node
/**
 * Mirror the Pokémon and Yu-Gi-Oh! card catalogs into public.tcg_cards.
 *
 * English Pokémon source: https://github.com/PokemonTCG/pokemon-tcg-data
 * (same ids as api.pokemontcg.io). Japanese Pokémon and Yu-Gi-Oh! source:
 * https://tcgcsv.com, a daily mirror of TCGplayer's catalogs (ids are
 * jp-{TCGplayer product id} and ygo-{TCGplayer product id}, so they never
 * collide with English Pokémon rows).
 *
 * Downloads each source, flattens to the slim columns admin search needs, and
 * upserts in batches. Idempotent — safe to re-run any time; a failed run
 * leaves the previous catalog in place. A complete read of a tcgcsv catalog
 * also removes that catalog's rows the source no longer lists.
 *
 * Usage:
 *   node --env-file=.env.local.prod scripts/sync-tcg-catalog.mjs
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... node scripts/sync-tcg-catalog.mjs
 *
 * Env: SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY.
 * Optional: TCG_DATA_ZIP_URL; TCG_JP_SET_IDS / TCG_YGO_SET_IDS (comma-separated
 * set codes such as SV2a or LOB, or tcgcsv group ids) to ingest a subset;
 * TCG_SKIP_EN=1, TCG_SKIP_JP=1, TCG_SKIP_YGO=1.
 */

import { createClient } from "@supabase/supabase-js";
import JSZip from "jszip";
import {
  englishCardNameToJapanese,
  loadSpeciesNameMaps,
} from "./lib/tcgJapaneseNames.mjs";

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const zipUrl =
  process.env.TCG_DATA_ZIP_URL ||
  "https://codeload.github.com/PokemonTCG/pokemon-tcg-data/zip/refs/heads/master";
const TCGCSV_URL = "https://tcgcsv.com/tcgplayer";
/**
 * TCGplayer catalogs read from tcgcsv. categoryId is TCGplayer's; skipEnv and
 * setsEnv name the env vars that skip a catalog or narrow it to some sets.
 */
const TCGCSV_CATALOGS = [
  {
    label: "Japanese Pokémon",
    categoryId: 85,
    idPrefix: "jp-",
    game: "pokemon",
    printRegion: "jp",
    skipEnv: "TCG_SKIP_JP",
    setsEnv: "TCG_JP_SET_IDS",
  },
  {
    label: "Yu-Gi-Oh!",
    categoryId: 2,
    idPrefix: "ygo-",
    game: "yugioh",
    printRegion: "en",
    skipEnv: "TCG_SKIP_YGO",
    setsEnv: "TCG_YGO_SET_IDS",
  },
];
/** A set also lists sealed product (boxes, decks); only cards carry these. */
const SINGLE_CARD_FIELDS = ["Number", "Rarity", "CardType"];
const SET_FETCH_CONCURRENCY = 4;

const BATCH_SIZE = 500;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const JSON_TIMEOUT_MS = 30_000;

if (!url || !key) {
  console.error("Missing SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

function toIsoDate(value) {
  const raw = String(value ?? "").trim();
  const slashed = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(raw);
  if (slashed) return `${slashed[1]}-${slashed[2]}-${slashed[3]}`;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(resource, { timeout = JSON_TIMEOUT_MS, attempts = 4 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(resource, {
        signal: controller.signal,
        headers: { "user-agent": "pokepatch-tcg-sync" },
      });
      if (response.status === 429 || response.status >= 500) {
        lastError = new Error(`HTTP ${response.status} for ${resource}`);
        await sleep(400 * 2 ** attempt);
        continue;
      }
      return response;
    } catch (err) {
      lastError = err;
      await sleep(400 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError ?? new Error(`fetch failed: ${resource}`);
}

async function fetchJson(resource, options) {
  const response = await fetchWithTimeout(resource, options);
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} for ${resource}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function downloadZip() {
  const response = await fetchWithTimeout(zipUrl, {
    timeout: DOWNLOAD_TIMEOUT_MS,
    attempts: 3,
  });
  if (!response.ok) {
    throw new Error(`download failed: HTTP ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

function fileName(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}

async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index], index);
    }
  }
  const n = Math.min(Math.max(concurrency, 1), Math.max(items.length, 1));
  await Promise.all(Array.from({ length: n }, worker));
  return results;
}

async function readEnglishCatalog(zipBuffer, maps) {
  const zip = await JSZip.loadAsync(zipBuffer);
  const files = Object.values(zip.files).filter((f) => !f.dir);

  const setsFile = files.find((f) => f.name.endsWith("/sets/en.json"));
  if (!setsFile) throw new Error("sets/en.json not found in archive");
  const sets = new Map(
    JSON.parse(await setsFile.async("string")).map((set) => [set.id, set])
  );

  const cardFiles = files.filter(
    (f) => /\/cards\/en\/[^/]+\.json$/.test(f.name)
  );
  if (cardFiles.length === 0) throw new Error("no cards/en/*.json in archive");

  const rows = [];
  const syncedAt = new Date().toISOString();
  for (const file of cardFiles) {
    const setId = fileName(file.name).replace(/\.json$/, "");
    const set = sets.get(setId);
    if (!set) {
      console.warn(`skip ${setId}: no entry in sets/en.json`);
      continue;
    }
    const cards = JSON.parse(await file.async("string"));
    for (const card of cards) {
      const id = String(card.id ?? "").trim();
      if (!id) continue;
      const name = String(card.name ?? id).trim();
      const nameJa = maps ? englishCardNameToJapanese(name, maps) : "";
      rows.push({
        id,
        name,
        name_ja: nameJa,
        number: String(card.number ?? "").trim(),
        set_id: setId,
        set_name: String(set.name ?? "").trim(),
        set_name_ja: "",
        set_series: set.series ? String(set.series).trim() : null,
        game: "pokemon",
        print_region: "en",
        release_date: toIsoDate(set.releaseDate),
        image_small: String(card.images?.small ?? "").trim(),
        image_large: String(card.images?.large ?? "").trim(),
        synced_at: syncedAt,
      });
    }
  }

  return { rows, setCount: cardFiles.length };
}

function parseSetIdFilter(envName) {
  const raw = String(process.env[envName] ?? "").trim();
  if (!raw) return null;
  return new Set(
    raw
      .split(",")
      .map((id) => id.trim().toLowerCase())
      .filter(Boolean)
  );
}

/** tcgcsv nests a product's number, rarity, etc. as [{ name, value }]. */
function extendedDataOf(product) {
  return Object.fromEntries(
    (product.extendedData ?? []).map((entry) => [
      entry.name,
      String(entry.value ?? "").trim(),
    ])
  );
}

/** TCGplayer gives some promo sets no code; the group id keeps set_id unique. */
function tcgplayerSetId(group) {
  return String(group.abbreviation ?? "").trim() || `tcgp-${group.groupId}`;
}

/** Listings repeat the printed number to tell printings apart ("Mew ex - 205/165"). */
function listedCardName(product, printedNumber) {
  const listed = String(product.name ?? "").trim();
  return printedNumber
    ? listed.replace(` - ${printedNumber}`, "").trim()
    : listed;
}

function tcgplayerImageUrls(imageUrl) {
  const small = String(imageUrl ?? "").trim();
  return { small, large: small.replace(/_200w\.jpg$/, "_in_1000x1000.jpg") };
}

/** A catalog's sets from tcgcsv, narrowed to its set filter when one is given. */
async function listCatalogSets(catalog, filter) {
  const listing = await fetchJson(`${TCGCSV_URL}/${catalog.categoryId}/groups`, {
    timeout: 60_000,
  });
  const groups = listing?.results;
  if (!Array.isArray(groups) || groups.length === 0) {
    throw new Error(`tcgcsv returned no ${catalog.label} sets`);
  }
  if (!filter) return groups;
  return groups.filter(
    (group) =>
      filter.has(tcgplayerSetId(group).toLowerCase()) ||
      filter.has(String(group.groupId))
  );
}

async function fetchSetProducts(catalog, groupId) {
  const detail = await fetchJson(
    `${TCGCSV_URL}/${catalog.categoryId}/${groupId}/products`
  );
  if (!Array.isArray(detail?.results)) throw new Error("no product list");
  return detail.results;
}

function catalogCardRow(catalog, product, printedNumber, set, maps, syncedAt) {
  const name = listedCardName(product, printedNumber);
  const images = tcgplayerImageUrls(product.imageUrl);
  return {
    id: `${catalog.idPrefix}${product.productId}`,
    name,
    // Pokémon only. Translate without the trailing variant label
    // ("(Master Ball Pattern)").
    name_ja:
      catalog.game === "pokemon"
        ? englishCardNameToJapanese(name.replace(/\s*\([^)]*\)$/, ""), maps)
        : "",
    number: printedNumber.split("/")[0].trim(),
    set_id: set.id,
    set_name: set.name,
    set_name_ja: "",
    set_series: null,
    game: catalog.game,
    print_region: catalog.printRegion,
    release_date: set.releaseDate,
    image_small: images.small,
    image_large: images.large,
    synced_at: syncedAt,
  };
}

async function readTcgcsvCatalog(catalog, maps) {
  const filter = parseSetIdFilter(catalog.setsEnv);
  const groups = await listCatalogSets(catalog, filter);
  if (filter) console.log(`  ${catalog.setsEnv} filter: ${groups.length} set(s)`);

  const syncedAt = new Date().toISOString();
  const rows = [];
  let skippedNoImage = 0;
  let skippedSets = 0;

  await mapPool(groups, SET_FETCH_CONCURRENCY, async (group) => {
    const set = {
      id: tcgplayerSetId(group),
      name: String(group.name ?? "").trim(),
      releaseDate: toIsoDate(group.publishedOn),
    };
    let products;
    try {
      products = await fetchSetProducts(catalog, group.groupId);
    } catch (err) {
      skippedSets += 1;
      console.warn(`skip ${catalog.label} set ${set.id}: ${err.message}`);
      return;
    }
    for (const product of products) {
      const details = extendedDataOf(product);
      if (!SINGLE_CARD_FIELDS.some((field) => field in details)) continue;
      // imageUrl is always filled in; imageCount says whether it resolves.
      if (!product.imageCount) {
        skippedNoImage += 1;
        continue;
      }
      rows.push(
        catalogCardRow(catalog, product, details.Number ?? "", set, maps, syncedAt)
      );
    }
  });

  return {
    catalog,
    rows,
    setCount: groups.length - skippedSets,
    skippedNoImage,
    skippedSets,
    syncedAt,
    // Only a full read may prune: a filtered or partial one would drop good rows.
    complete: !filter && skippedSets === 0 && rows.length > 0,
  };
}

/** Delete a catalog's rows that its latest full read did not write. */
async function pruneCatalogRowsBefore(catalog, syncedAt) {
  const { count, error } = await supabase
    .from("tcg_cards")
    .delete({ count: "exact" })
    .eq("game", catalog.game)
    .eq("print_region", catalog.printRegion)
    .lt("synced_at", syncedAt);
  if (error) throw new Error(`prune failed: ${error.message}`);
  return count ?? 0;
}

async function upsertAll(rows) {
  let written = 0;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    const { error } = await supabase
      .from("tcg_cards")
      .upsert(batch, { onConflict: "id" });
    if (error) {
      throw new Error(`upsert failed at row ${i}: ${error.message}`);
    }
    written += batch.length;
    if (written % 5000 === 0 || written === rows.length) {
      console.log(`  ${written}/${rows.length}`);
    }
  }
  return written;
}

function newestRelease(rows) {
  return rows.reduce(
    (acc, row) => (row.release_date && row.release_date > acc ? row.release_date : acc),
    ""
  );
}

const skipEn = process.env.TCG_SKIP_EN === "1";
const started = Date.now();

console.log("loading Pokémon species name map");
const maps = await loadSpeciesNameMaps((resource) =>
  fetchWithTimeout(resource, { timeout: 60_000 })
);
console.log(`  ${maps.enToJa.size} English → Japanese species names`);

const allRows = [];
const tcgcsvReads = [];

if (!skipEn) {
  console.log(`downloading English catalog ${zipUrl}`);
  const zipBuffer = await downloadZip();
  console.log(`  ${(zipBuffer.length / 1024 / 1024).toFixed(1)} MB`);
  const english = await readEnglishCatalog(zipBuffer, maps);
  console.log(
    `parsed ${english.rows.length} English cards across ${english.setCount} sets (newest ${newestRelease(english.rows) || "?"})`
  );
  allRows.push(...english.rows);
}

for (const catalog of TCGCSV_CATALOGS) {
  if (process.env[catalog.skipEnv] === "1") continue;
  console.log(
    `fetching ${catalog.label} catalog ${TCGCSV_URL}/${catalog.categoryId}`
  );
  const read = await readTcgcsvCatalog(catalog, maps);
  console.log(
    `parsed ${read.rows.length} ${catalog.label} cards across ${read.setCount} sets (newest ${newestRelease(read.rows) || "?"}; skipped ${read.skippedNoImage} without art, ${read.skippedSets} missing sets)`
  );
  allRows.push(...read.rows);
  tcgcsvReads.push(read);
}

if (allRows.length === 0) {
  console.error("nothing to upsert");
  process.exit(1);
}

console.log(`upserting ${allRows.length} rows into tcg_cards`);
const written = await upsertAll(allRows);

for (const read of tcgcsvReads) {
  if (!read.complete) continue;
  const pruned = await pruneCatalogRowsBefore(read.catalog, read.syncedAt);
  console.log(
    `removed ${pruned} ${read.catalog.label} rows the source no longer lists`
  );
}

const { count, error: countError } = await supabase
  .from("tcg_cards")
  .select("id", { count: "exact", head: true });
if (countError) throw countError;

console.log(
  `done: ${written} upserted, ${count} rows in tcg_cards, ${((Date.now() - started) / 1000).toFixed(1)}s`
);
