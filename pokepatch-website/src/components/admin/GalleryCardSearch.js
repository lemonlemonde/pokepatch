"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { adminSearchGalleryTcg } from "@/lib/adminApi";
import { CARD_THUMB_ASPECT_CLASS, CARD_THUMB_IMAGE_CLASS } from "@/lib/gallery";
import { tcgCardImageUrl } from "@/lib/tcgCardImage";

/** Fetch up to this many matches per request (API/server also cap at 100). */
const PAGE_SIZE = 100;
const MIN_SET_LENGTH = 2;
const MIN_NAME_ONLY_LENGTH = 3;
/**
 * Client ceiling so a hung edge function cannot leave Search spinning forever.
 * Must exceed server catalog budget (~28s) plus cold-start / network slack.
 */
const CLIENT_SEARCH_TIMEOUT_MS = 40_000;
/** Debounce for auto-search so typing doesn't fire a request per keystroke. */
const AUTO_SEARCH_DEBOUNCE_MS = 400;
const GAME_STORAGE_KEY = "pokepatch.tcgGame";
const GAMES = [
  { id: "pokemon", label: "Pokémon" },
  { id: "yugioh", label: "Yu-Gi-Oh!" },
];
const PRINT_REGION_STORAGE_KEY = "pokepatch.tcgPrintRegion";
const PRINT_REGIONS = [
  { id: "en", label: "English" },
  { id: "jp", label: "Japanese" },
];
const SEARCH_PLACEHOLDERS = {
  yugioh: {
    cardName: "e.g. Blue-Eyes White Dragon",
    setName: "e.g. LOB, Rarity Collection",
  },
  jp: { cardName: "e.g. Pikachu, ピカチュウ", setName: "e.g. SV2a, 151" },
  en: {
    cardName: "e.g. Pikachu ex, Sylveon-GX",
    setName: "e.g. Ascended Heroes, Guardians Rising",
  },
};

/** The stored choice for `key`, or the first option when none is stored. */
function readStoredOption(key, options) {
  try {
    const raw = window.localStorage.getItem(key);
    if (options.some((option) => option.id === raw)) return raw;
  } catch {
    // private mode / blocked storage
  }
  return options[0].id;
}

function storeOption(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

/** Only the Pokémon catalog is split by language. */
function searchPrintRegion(game, printRegion) {
  return game === "pokemon" ? printRegion : "";
}

function fieldClassName() {
  return "w-full rounded-lg border border-ink/15 bg-cream px-4 py-2 text-ink outline-none focus:border-ink/40";
}

function normalizeSearchInput(value) {
  return value.trim().toLowerCase();
}

function canSearch(cardName, setName) {
  const name = normalizeSearchInput(cardName);
  const set = normalizeSearchInput(setName);
  if (name.length >= 2 && set.length >= MIN_SET_LENGTH) return true;
  if (set.length >= MIN_SET_LENGTH) return true;
  return name.length >= MIN_NAME_ONLY_LENGTH;
}

function searchInputError(cardName, setName) {
  const name = normalizeSearchInput(cardName);
  const set = normalizeSearchInput(setName);
  if (!name && !set) return "Enter a card name or set to search.";
  if (set.length > 0 && name.length < 2) {
    return "Enter a card name, or at least 2 characters in set.";
  }
  if (name.length > 0 && set.length === 0 && name.length < MIN_NAME_ONLY_LENGTH) {
    return `Enter at least ${MIN_NAME_ONLY_LENGTH} characters in card name, or add a set.`;
  }
  if (!canSearch(name, set)) {
    return `Type at least ${MIN_SET_LENGTH} characters in card name or set.`;
  }
  return "";
}

function friendlySearchError(err, append) {
  const message = err instanceof Error ? err.message : String(err ?? "");
  if (/timed out|abort/i.test(message)) {
    return append
      ? "Couldn't load more cards (timed out). Try again."
      : "Card lookup timed out. Try again.";
  }
  if (/rate limited|429/i.test(message)) {
    return "Card lookup is rate limited. Wait a moment and try again.";
  }
  if (message && !/^request failed/i.test(message) && message.length < 120) {
    return message;
  }
  return append
    ? "Couldn't load more cards. Try again."
    : "Card lookup failed. Try again.";
}

function isJapaneseCard(card) {
  return card?.print_region === "jp" || String(card?.id ?? "").startsWith("jp-");
}

function JpBadge() {
  return (
    <span className="absolute left-1 top-1 rounded bg-ink/80 px-1 py-px font-mono text-[9px] uppercase tracking-[0.14em] text-night">
      JP
    </span>
  );
}

function OptionToggle({ label, options, value, onChange, disabled = false }) {
  return (
    <div
      className="inline-flex shrink-0 rounded-lg border border-ink/15 bg-ink/[0.03] p-0.5"
      role="group"
      aria-label={label}
    >
      {options.map((option) => {
        const active = value === option.id;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(option.id)}
            className={`rounded-md px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] transition disabled:opacity-50 ${
              active ? "bg-ink text-night" : "text-ink/55 hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function CardResultButton({ card, selected, onSelect }) {
  const isSelected = selected && card.id === selected.id;
  const imageUrl = tcgCardImageUrl(card);
  return (
    <button
      type="button"
      onClick={() => onSelect(card)}
      className={`flex flex-col overflow-hidden rounded-lg border text-left transition ${
        isSelected
          ? "border-ink/45 bg-ink/15 ring-1 ring-ink/25"
          : "border-ink/10 bg-ink/[0.03] hover:border-ink/25 hover:bg-ink/[0.05]"
      }`}
    >
      <div className={`relative ${CARD_THUMB_ASPECT_CLASS} bg-night/20`}>
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className={`h-full w-full ${CARD_THUMB_IMAGE_CLASS}`}
          />
        ) : null}
        {isJapaneseCard(card) ? <JpBadge /> : null}
      </div>
      <div className="space-y-0.5 p-2">
        <p className="line-clamp-2 text-xs font-semibold leading-tight text-ink">
          {card.name}
        </p>
        <p className="line-clamp-1 text-[10px] text-ink/55">
          {card.set_name || "Unknown set"} · #{card.number}
        </p>
      </div>
    </button>
  );
}

/**
 * Search the mirrored card catalog (Pokémon in English or Japanese, or
 * Yu-Gi-Oh!) and pick one card.
 *
 * Optional Studio-style mode:
 * - `hideFields` — parent owns card/set inputs; pass `cardName`/`setName` (+ change handlers)
 * - `autoSearch` — search after a short debounce when the query is valid
 * - `collapseOnSelect` — hide the results grid once a card is selected
 */
export default function GalleryCardSearch({
  selectedCard,
  appliedCardId = "",
  onSelect,
  onConfirm,
  onClear,
  confirming = false,
  initialCardName = "",
  initialSetName = "",
  cardName: controlledCardName,
  setName: controlledSetName,
  onCardNameChange,
  onSetNameChange,
  hideFields = false,
  autoSearch = false,
  collapseOnSelect = false,
  disabled = false,
}) {
  const isControlled =
    controlledCardName !== undefined && controlledSetName !== undefined;
  const [internalCardName, setInternalCardName] = useState(initialCardName);
  const [internalSetName, setInternalSetName] = useState(initialSetName);
  const cardName = isControlled ? controlledCardName : internalCardName;
  const setName = isControlled ? controlledSetName : internalSetName;

  function updateCardName(next) {
    if (isControlled) onCardNameChange?.(next);
    else setInternalCardName(next);
  }

  function updateSetName(next) {
    if (isControlled) onSetNameChange?.(next);
    else setInternalSetName(next);
  }

  const [game, setGame] = useState("pokemon");
  const [printRegion, setPrintRegion] = useState("en");
  const [catalogReady, setCatalogReady] = useState(false);
  const [lastQuery, setLastQuery] = useState({
    cardName: "",
    setName: "",
    game: "pokemon",
    printRegion: "en",
  });
  const [results, setResults] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const abortRef = useRef(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    setGame(readStoredOption(GAME_STORAGE_KEY, GAMES));
    setPrintRegion(readStoredOption(PRINT_REGION_STORAGE_KEY, PRINT_REGIONS));
    setCatalogReady(true);
  }, []);

  const runSearch = useCallback(async (query, pageNum, append) => {
    if (!canSearch(query.cardName, query.setName)) {
      setResults([]);
      setTotalCount(0);
      setPage(1);
      setError(searchInputError(query.cardName, query.setName));
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestId = ++requestIdRef.current;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_SEARCH_TIMEOUT_MS);

    if (append) {
      setLoadingMore(true);
      setError("");
    } else {
      setLoading(true);
      setError("");
      setResults([]);
      setTotalCount(0);
      setPage(1);
    }

    try {
      const payload = await adminSearchGalleryTcg(
        { ...query, page: pageNum, pageSize: PAGE_SIZE },
        { signal: controller.signal }
      );

      if (requestId !== requestIdRef.current) return;

      setError("");
      setTotalCount(payload.totalCount ?? 0);
      setPage(pageNum);
      setResults((prev) =>
        append ? [...prev, ...(payload.candidates ?? [])] : payload.candidates ?? []
      );
      if (!append && !(payload.candidates?.length)) {
        setError("No cards found.");
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (err?.name === "AbortError") {
        if (timedOut) {
          setError(
            append
              ? "Couldn't load more cards (timed out). Try again."
              : "Card lookup timed out. Try again."
          );
        }
        return;
      }
      if (!append) {
        setResults([]);
        setTotalCount(0);
      }
      setError(friendlySearchError(err, append));
    } finally {
      clearTimeout(timeoutId);
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  /** The typed query against a catalog; an empty query when nothing is typed. */
  function buildQuery(queryGame, queryRegion, { blank = false } = {}) {
    return {
      cardName: blank ? "" : normalizeSearchInput(cardName),
      setName: blank ? "" : normalizeSearchInput(setName),
      game: queryGame,
      printRegion: searchPrintRegion(queryGame, queryRegion),
    };
  }

  function startSearch(query) {
    setLastQuery(query);
    runSearch(query, 1, false);
  }

  function submitSearch() {
    startSearch(buildQuery(game, printRegion));
  }

  /** Switching game or language re-runs the typed query against that catalog. */
  function switchCatalog(nextGame, nextRegion) {
    const query = buildQuery(nextGame, nextRegion);
    if (canSearch(query.cardName, query.setName)) {
      startSearch(query);
      return;
    }
    abortRef.current?.abort();
    setResults([]);
    setTotalCount(0);
    setPage(1);
    setError("");
    setLastQuery(buildQuery(nextGame, nextRegion, { blank: true }));
  }

  function handleGameChange(next) {
    if (next === game) return;
    setGame(next);
    storeOption(GAME_STORAGE_KEY, next);
    switchCatalog(next, printRegion);
  }

  function handlePrintRegionChange(next) {
    if (next === printRegion) return;
    setPrintRegion(next);
    storeOption(PRINT_REGION_STORAGE_KEY, next);
    switchCatalog(game, next);
  }

  function handleSearchKeyDown(event) {
    if (event.key !== "Enter") return;
    // Stop the keypress reaching an enclosing form, which would submit it.
    event.preventDefault();
    if (disabled || loading) return;
    submitSearch();
  }

  useEffect(() => () => abortRef.current?.abort(), []);

  // Auto-search when the query becomes valid (Studio: type card + set, results appear).
  useEffect(() => {
    if (!autoSearch) return undefined;
    if (!catalogReady) return undefined;
    if (disabled) return undefined;
    if (collapseOnSelect && selectedCard?.id) return undefined;

    const query = buildQuery(game, printRegion);

    if (!canSearch(query.cardName, query.setName)) {
      // Don't clobber a "No cards found" from a prior valid query while the
      // user is mid-edit below the minimum length — only clear when empty.
      if (!query.cardName && !query.setName) {
        const clearId = setTimeout(() => {
          abortRef.current?.abort();
          setResults([]);
          setTotalCount(0);
          setError("");
          setLastQuery(query);
        }, 0);
        return () => clearTimeout(clearId);
      }
      return undefined;
    }

    if (
      query.cardName === lastQuery.cardName &&
      query.setName === lastQuery.setName &&
      query.game === lastQuery.game &&
      query.printRegion === lastQuery.printRegion &&
      (results.length > 0 || error === "No cards found." || loading)
    ) {
      return undefined;
    }

    const timeoutId = setTimeout(() => {
      setLastQuery(query);
      runSearch(query, 1, false);
    }, AUTO_SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(timeoutId);
    // lastQuery/results/error/loading intentionally omitted — we only react to
    // input + selection. The equality check above prevents repeat fetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    autoSearch,
    collapseOnSelect,
    selectedCard?.id,
    cardName,
    setName,
    game,
    printRegion,
    catalogReady,
    disabled,
    runSearch,
  ]);

  const hasMore = results.length < totalCount;
  // collapseOnSelect hides an idle results grid after a pick; a new search
  // (including switching game or language) should show matches again.
  const showResults =
    !(collapseOnSelect && selectedCard?.id) ||
    results.length > 0 ||
    loading ||
    Boolean(error);
  const showStatus =
    showResults &&
    Boolean(error || (loading && results.length === 0) || results.length > 0);
  const selectedImageUrl = selectedCard ? tcgCardImageUrl(selectedCard) : "";
  const placeholders =
    SEARCH_PLACEHOLDERS[game === "pokemon" ? printRegion : game];

  function handleClear() {
    abortRef.current?.abort();
    setResults([]);
    setTotalCount(0);
    setError("");
    setLastQuery(buildQuery(game, printRegion, { blank: true }));
    onClear?.();
  }

  function handleSelect(card) {
    if (collapseOnSelect) {
      abortRef.current?.abort();
      setResults([]);
      setTotalCount(0);
      setError("");
      setLoading(false);
      setLoadingMore(false);
    }
    onSelect?.(card);
  }

  return (
    <div
      className={
        hideFields
          ? "space-y-2 border-t border-ink/10 pt-3"
          : "rounded-lg border border-ink/10 bg-ink/[0.02] p-4"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink/45">
          {hideFields ? "Card catalog" : "Find card"}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <OptionToggle
            label="Card game"
            options={GAMES}
            value={game}
            onChange={handleGameChange}
            disabled={disabled}
          />
          {game === "pokemon" ? (
            <OptionToggle
              label="Card language"
              options={PRINT_REGIONS}
              value={printRegion}
              onChange={handlePrintRegionChange}
              disabled={disabled}
            />
          ) : null}
        </div>
      </div>

      {selectedCard?.id && !hideFields && (
        <div className="mt-4 flex items-center gap-3 rounded-lg border border-ink/15 bg-ink/[0.03] p-3">
          <div className={`relative w-12 shrink-0 overflow-hidden rounded ${CARD_THUMB_ASPECT_CLASS} bg-night/20`}>
            {selectedImageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={selectedImageUrl}
                alt=""
                className={`h-full w-full ${CARD_THUMB_IMAGE_CLASS}`}
              />
            ) : null}
            {isJapaneseCard(selectedCard) ? <JpBadge /> : null}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">{selectedCard.name}</p>
            <p className="text-xs text-ink/55">
              {selectedCard.set_name || "Unknown set"} · #{selectedCard.number}
            </p>
            <p className="mt-0.5 font-mono text-[10px] text-ink/40">
              {selectedCard.id}
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-2">
            {appliedCardId !== selectedCard.id && onConfirm && (
              <button
                type="button"
                disabled={disabled || confirming}
                onClick={() => onConfirm(selectedCard)}
                className="rounded-lg bg-ink px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-night transition hover:bg-ink/90 disabled:opacity-50"
              >
                {confirming ? "Applying…" : "Use card"}
              </button>
            )}
            <button
              type="button"
              disabled={disabled || confirming}
              onClick={handleClear}
              className="rounded-lg px-2 py-1 font-mono text-[11px] uppercase tracking-[0.14em] text-ink/45 transition hover:text-ink disabled:opacity-50"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/*
        Deliberately not a <form>: this renders inside the Studio formatter's
        own form, and a nested form is invalid HTML (React flags it as a
        hydration error). It also means the Search button must not be
        type="submit" — that would submit the *outer* form and kick off a
        Generate instead of a search. Enter-to-search is wired on the inputs.
      */}
      {!hideFields ? (
        <div
          role="search"
          className="mt-4 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-3 sm:gap-4"
        >
          <label className="block space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink/45">
              Card name
            </span>
            <input
              type="text"
              value={cardName}
              disabled={disabled}
              onChange={(event) => updateCardName(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              className={fieldClassName()}
              placeholder={placeholders.cardName}
              autoComplete="off"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink/45">
              Set
            </span>
            <input
              type="text"
              value={setName}
              disabled={disabled}
              onChange={(event) => updateSetName(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              className={fieldClassName()}
              placeholder={placeholders.setName}
              autoComplete="off"
            />
          </label>
          <div className="space-y-1">
            <span
              className="block font-mono text-[10px] uppercase tracking-[0.18em] text-ink/45 opacity-0 select-none"
              aria-hidden="true"
            >
              Search
            </span>
            <button
              type="button"
              onClick={() => {
                if (loading || loadingMore) {
                  abortRef.current?.abort();
                  return;
                }
                submitSearch();
              }}
              disabled={disabled}
              className="w-full rounded-lg bg-ink px-4 py-2 font-mono text-[11px] uppercase tracking-[0.14em] text-night transition hover:bg-ink/90 disabled:opacity-50 sm:w-auto sm:whitespace-nowrap"
            >
              {loading || loadingMore ? "Cancel" : "Search"}
            </button>
          </div>
        </div>
      ) : null}

      {showResults && error && !loading && !loadingMore && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="text-xs font-semibold text-error">{error}</p>
          {lastQuery.cardName || lastQuery.setName ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => runSearch(lastQuery, 1, false)}
              className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink/55 transition hover:text-ink disabled:opacity-50"
            >
              Retry
            </button>
          ) : null}
        </div>
      )}

      {showResults && loading && results.length === 0 ? (
        <p className="mt-3 text-xs text-ink/45">Searching card catalog…</p>
      ) : null}

      {showResults && results.length > 0 ? (
        <>
          <p className="mt-3 text-xs text-ink/45">
            {totalCount.toLocaleString()} match{totalCount === 1 ? "" : "es"}
            {results.length < totalCount
              ? ` · showing ${results.length}`
              : ""}
          </p>
          <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {results.map((card) => (
              <li key={card.id}>
                <CardResultButton
                  card={card}
                  selected={selectedCard}
                  onSelect={handleSelect}
                />
              </li>
            ))}
          </ul>
          {hasMore ? (
            <button
              type="button"
              disabled={disabled || loadingMore || loading}
              onClick={() => runSearch(lastQuery, page + 1, true)}
              className="mt-3 rounded-lg border border-ink/15 px-4 py-2 font-mono text-[11px] uppercase tracking-[0.14em] text-ink/70 transition hover:border-ink/35 hover:text-ink disabled:opacity-50"
            >
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
