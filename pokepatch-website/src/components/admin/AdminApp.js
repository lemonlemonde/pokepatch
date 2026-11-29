"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import QueueSpeedBadge from "@/components/QueueSpeedBadge";
import {
  isPaidQueueSpeed,
  normalizeQueueSpeed,
  queueSpeedRailClass,
  queueSpeedSurfaceClass,
} from "@/lib/queueSpeed";
import SectionHeading from "@/components/SectionHeading";
import { useAuth } from "@/contexts/AuthContext";
import { isAdminAllowedEmail } from "@/lib/adminAccess";
import { isCustomerAuthEnabled } from "@/lib/customerAuth";
import {
  adminCreateOrder,
  adminDeleteOrders,
  adminGetOrder,
  adminListOrders,
  adminLoginWithSession,
  adminLogout,
  adminSendMessages,
  adminSetPendingKind,
  adminSetStatus,
  adminValidate,
  isAdminApiConfigured,
} from "@/lib/adminApi";
import { supabase } from "@/lib/supabaseClient";
import GalleryManager from "@/components/admin/GalleryManager";
import CreateOrderDialog from "@/components/admin/CreateOrderDialog";
import OrderSaveChangesDialog from "@/components/admin/OrderSaveChangesDialog";
import QueueCatalogDialog from "@/components/admin/QueueCatalogDialog";
import OrderEditorShell from "@/components/admin/orderEditor/OrderEditorShell";
import { buildCardThumbById } from "@/lib/orderChangelog";
import StudioTool from "@/components/StudioTool";
import OrdersAllSection from "@/components/admin/OrdersAllSection";
import AdminTasksBoard from "@/components/admin/tasks/AdminTasksBoard";
import AdminMyCardsPage from "@/components/admin/AdminMyCardsPage";
import {
  AccountStatusBadge,
  KanbanThumbImg,
  LoadingIndicator,
  deliveryLabel,
  formatDate,
} from "@/components/admin/adminShared";
import {
  useUnsavedChangesGuard,
} from "@/lib/useUnsavedChangesGuard";
import {
  ExpandPanel,
  overlayFadeClassName,
  useOverlayPresence,
} from "@/components/ExpandReveal";
import {
  ACTIVE_ORDER_STATUSES,
  COMPLETED_ORDER_STATUS,
  CANCELED_ORDER_STATUS,
  PENDING_KINDS,
  groupOrdersByStatus,
  normalizeOrderStatus,
  normalizeCardStatus,
  normalizePendingKind,
  DEFAULT_PENDING_KIND,
  markActiveCardsCompleted,
  orderStatusHeadingClass,
  orderDisplayLabel,
  isClosedOrderStatus,
  isPendingOrderStatus,
  filterClosedColumnOrders,
  pendingKindShortLabel,
  pendingKindBadgeClass,
  tracksOrderContract,
} from "@/lib/orderStatus";
import { formatMoney, orderEarnedTotalFromStored } from "@/lib/servicePricing";
import {
  advanceQueueRotation,
  defaultQueueRotation,
  pickNextTodoOrder,
  queueRotationFromPayload,
} from "@/lib/adminQueueRotation";

const ADMIN_TABS = [
  {
    id: "orders",
    label: "Orders",
    path: "/admin/orders/",
    title: "Orders admin",
  },
  {
    id: "my-cards",
    label: "My cards",
    path: "/admin/my-cards/",
    title: "My cards",
  },
  {
    id: "tasks",
    label: "Tasks",
    path: "/admin/tasks/",
    title: "Tasks",
  },
  {
    id: "gallery",
    label: "Gallery",
    path: "/admin/gallery/",
    title: "Gallery admin",
  },
  {
    id: "studio",
    label: "Studio",
    path: "/admin/studio/",
    title: "Studio",
  },
];

const ORDERS_ALL_META = {
  id: "orders-all",
  title: "All orders",
};

const ORDERS_EDIT_META = {
  id: "orders-edit",
  title: "Edit order",
};

function tabFromPathname(pathname) {
  const path = pathname?.replace(/\/$/, "") ?? "";
  if (path.endsWith("/admin/orders/all")) return "orders-all";
  // Legacy Messages URL → Tasks board.
  if (path.endsWith("/admin/messages")) return "tasks";
  const match = ADMIN_TABS.find((entry) =>
    path.startsWith(entry.path.replace(/\/$/, ""))
  );
  return match?.id ?? "orders";
}

function previewUrlsFromOrder(order) {
  // List rows ship signed preview_urls from the board summary API.
  if (Array.isArray(order.preview_urls) && order.preview_urls.length > 0) {
    return order.preview_urls.filter(Boolean);
  }
  // Detail get/create payloads nest thumbs under cards[].images instead.
  const urls = [];
  for (const card of order.cards ?? []) {
    for (const image of card.images ?? []) {
      if (image.image_type !== "customer") continue;
      if (image.signed_thumb_url || image.signed_url) {
        urls.push(image.signed_thumb_url || image.signed_url);
      }
      if (urls.length >= 1) return urls;
    }
  }
  return urls;
}

function orderAmount(order) {
  if (order?.quote_total != null && Number.isFinite(Number(order.quote_total))) {
    return Math.round(Number(order.quote_total) * 100) / 100;
  }
  return orderEarnedTotalFromStored(order);
}

function orderMarketValue(order) {
  if (
    order?.market_value_total != null &&
    Number.isFinite(Number(order.market_value_total))
  ) {
    return Math.round(Number(order.market_value_total) * 100) / 100;
  }
  let sum = 0;
  for (const card of order?.cards ?? []) {
    if (normalizeCardStatus(card.status) === "canceled") continue;
    const n = Number(card.market_value_raw_nm);
    if (Number.isFinite(n)) sum += n;
  }
  return Math.round(sum * 100) / 100;
}

function sumOrderAmounts(orders) {
  return Math.round(
    (orders ?? []).reduce((sum, order) => sum + orderAmount(order), 0) * 100
  ) / 100;
}

function sumOrderMarketValues(orders) {
  return Math.round(
    (orders ?? []).reduce((sum, order) => sum + orderMarketValue(order), 0) * 100
  ) / 100;
}

function orderToKanbanSummary(order) {
  const status = normalizeOrderStatus(order.status);
  const isClosed = isClosedOrderStatus(status);
  const detailCards = Array.isArray(order.cards) ? order.cards : null;
  const card_count = order.card_count ?? detailCards?.length ?? 0;
  const cards_completed =
    order.cards_completed != null
      ? Number(order.cards_completed)
      : detailCards
        ? detailCards.filter((card) => card.status === "completed").length
        : null;
  return {
    id: order.id,
    display_id: order.display_id,
    created_at: order.created_at,
    customer_name: order.customer_name,
    customer_email: order.customer_email ?? "",
    has_account: Boolean(order.has_account),
    delivery_method: order.delivery_method,
    status,
    pending_kind:
      status === "pending"
        ? normalizePendingKind(order.pending_kind)
        : null,
    completed_at: isClosed ? (order.completed_at ?? null) : null,
    status_changed_at: order.status_changed_at ?? null,
    todo_entered_at: order.todo_entered_at ?? null,
    card_count,
    cards_completed,
    is_priority: Boolean(order.is_priority),
    queue_speed: normalizeQueueSpeed(order.queue_speed, {
      isPriority: order.is_priority,
    }),
    queue_position: order.queue_position ?? null,
    preview_urls: previewUrlsFromOrder(order),
    preview_paths: Array.isArray(order.preview_paths)
      ? order.preview_paths.filter(Boolean)
      : [],
    quote_total: orderAmount(order),
    market_value_total: orderMarketValue(order),
    contract_signed: Boolean(order.contract_signed),
    contract_notified: Boolean(order.contract_notified),
  };
}

const CONTRACT_ICON = {
  signed: {
    label: "Contract signed",
    tone: "border-status-green/55 bg-status-green/15 text-status-green",
  },
  notified: {
    label: "Customer notified, not signed",
    tone: "border-status-blue/55 bg-status-blue/15 text-status-blue",
  },
  unsigned: {
    label: "Customer not notified",
    tone: "border-status-yellow/55 bg-status-yellow/20 text-night",
  },
};

function ContractSignedIcon({ signed, notified }) {
  const state = signed ? "signed" : notified ? "notified" : "unsigned";
  const { label, tone } = CONTRACT_ICON[state];
  return (
    <span
      className={`group relative inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border ${tone}`}
      aria-label={label}
    >
      {state === "signed" ? (
        <svg
          viewBox="0 0 24 24"
          className="h-2.5 w-2.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 13l4 4L19 7" />
        </svg>
      ) : (
        <svg
          viewBox="0 0 24 24"
          className="h-2.5 w-2.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <path d="M14 3v5h5" />
          <path d="M9 13h6M9 17h4" />
        </svg>
      )}
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-1 font-mono text-[10px] font-semibold normal-case tracking-normal text-cream opacity-0 shadow-sm transition-opacity duration-100 group-hover:opacity-100 group-focus-within:opacity-100"
      >
        {label}
      </span>
    </span>
  );
}

function OrderRevenueSummary({
  completedTotal,
  pipelineTotal,
  inventoryTotal,
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
      <p className="tabular-nums text-ink">
        <span className="font-semibold text-ink/55">Earned</span>{" "}
        <span className="font-bold text-status-green">
          {formatMoney(completedTotal)}
        </span>
      </p>
      <p className="tabular-nums text-ink">
        <span className="font-semibold text-ink/55">Pipeline</span>{" "}
        <span className="font-bold text-ink">
          {formatMoney(pipelineTotal)}
        </span>
      </p>
      <p
        className="tabular-nums text-ink"
        title="Near-mint market value of customer cards still in the shop"
      >
        <span className="font-semibold text-ink/55">Inventory</span>{" "}
        <span className="font-bold text-ink">
          {formatMoney(inventoryTotal)}
        </span>
      </p>
    </div>
  );
}

/** Banner for the next To do → In progress pull (Immediate first, then 3 Rush : 2 Priority : 1 Standard). */
function NextQueuePullBanner({ order, onFocusOrder }) {
  if (!order) return null;

  const previewUrls = Array.isArray(order.preview_urls)
    ? order.preview_urls.filter(Boolean)
    : [];
  const previewPaths = Array.isArray(order.preview_paths)
    ? order.preview_paths
    : [];
  const thumbUrl = previewUrls[0] ?? null;
  const thumbPath = previewPaths[0] ?? null;

  return (
    <button
      type="button"
      onClick={() => onFocusOrder?.(order.id)}
      className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition hover:border-ink/35 ${queueSpeedSurfaceClass(
        order.queue_speed,
        order.is_priority
      )}`}
      aria-label={`Next up: order ${order.display_id}${
        order.customer_name ? `, ${order.customer_name}` : ""
      }. Click to find it in To do.`}
    >
      <span className="shrink-0 rounded-md bg-mint px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-night">
        Next
      </span>
      <span className="shrink-0 text-sm font-bold tabular-nums text-ink">
        #{order.display_id}
      </span>
      <QueueSpeedBadge
        speed={order.queue_speed}
        isPriority={order.is_priority}
      />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
        {order.customer_name || "—"}
      </span>
      <span className="relative aspect-[3/4] w-7 shrink-0 overflow-hidden rounded bg-night/50">
        {thumbUrl ? (
          <KanbanThumbImg
            url={thumbUrl}
            storagePath={thumbPath}
            className="h-full w-full object-cover"
          />
        ) : null}
      </span>
    </button>
  );
}

function TrashIcon({ className = "h-5 w-5" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 7h16" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
      <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}

function ChevronDownIcon({ className = "h-4 w-4" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

const INSPECT_OPEN_DELAY_MS = 150;
const INSPECT_CLOSE_DELAY_MS = 100;
const INSPECT_PANEL_WIDTH = 280;
const INSPECT_CURSOR_OFFSET = 14;
const INSPECT_PANEL_HEIGHT_ESTIMATE = 220;

function clampInspectPosition(clientX, clientY, panelHeight = INSPECT_PANEL_HEIGHT_ESTIMATE) {
  let left = clientX + INSPECT_CURSOR_OFFSET;
  let top = clientY + INSPECT_CURSOR_OFFSET;

  if (left + INSPECT_PANEL_WIDTH > window.innerWidth - 8) {
    left = clientX - INSPECT_PANEL_WIDTH - INSPECT_CURSOR_OFFSET;
  }
  if (top + panelHeight > window.innerHeight - 8) {
    top = clientY - panelHeight - INSPECT_CURSOR_OFFSET;
  }

  return {
    left: Math.max(8, Math.min(left, window.innerWidth - INSPECT_PANEL_WIDTH - 8)),
    top: Math.max(8, Math.min(top, window.innerHeight - panelHeight - 8)),
  };
}

function PendingKindChip({
  order,
  onSetPendingKind,
  onInteract,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState(null);
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const kind = normalizePendingKind(order.pending_kind);

  const placeMenu = useCallback(() => {
    const button = rootRef.current?.querySelector("button");
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const menuWidth = 160; // min-w-[10rem]
    const left = Math.min(
      Math.max(8, rect.left),
      window.innerWidth - menuWidth - 8
    );
    setMenuPos({ top: rect.bottom + 4, left });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    placeMenu();
    function onPointerDown(event) {
      const target = event.target;
      if (rootRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKeyDown(event) {
      if (event.key === "Escape") setOpen(false);
    }
    function onReposition() {
      placeMenu();
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, placeMenu]);

  const menu =
    open &&
    menuPos &&
    typeof document !== "undefined" &&
    createPortal(
      <div
        ref={menuRef}
        role="listbox"
        className="fixed z-[220] min-w-[10rem] overflow-hidden rounded-xl border border-ink/15 bg-cream py-1 "
        style={{ top: menuPos.top, left: menuPos.left }}
        onClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {PENDING_KINDS.map((option) => {
          const selected = kind === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="option"
              aria-selected={selected}
              className={`flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-semibold transition hover:bg-ink/5 ${
                selected ? "text-ink" : "text-ink/80"
              }`}
              onClick={() => {
                setOpen(false);
                onInteract?.();
                if (!selected) onSetPendingKind?.(order.id, option.id);
              }}
            >
              <span
                className={`inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-bold ${pendingKindBadgeClass(
                  option.id
                )}`}
              >
                {option.shortLabel ?? option.label}
              </span>
            </button>
          );
        })}
      </div>,
      document.body
    );

  return (
    <span ref={rootRef} className="relative -translate-y-0.5 shrink-0">
      <button
        type="button"
        disabled={disabled || !onSetPendingKind}
        draggable={false}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((current) => {
            const next = !current;
            if (next) onInteract?.();
            return next;
          });
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onPointerDown={(event) => {
          event.stopPropagation();
          onInteract?.();
        }}
        className={`inline-flex min-h-8 items-center gap-0.5 rounded-full py-1 pl-2 pr-1.5 text-xs font-bold transition sm:min-h-0 sm:py-0.5 sm:pl-1.5 sm:pr-1 sm:text-[10px] ${pendingKindBadgeClass(
          kind
        )} ${disabled ? "opacity-60" : "hover:brightness-95"}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={orderDisplayLabel("pending", kind)}
      >
        {pendingKindShortLabel(kind)}
        <ChevronDownIcon
          className={`h-2.5 w-2.5 shrink-0 opacity-70 transition ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      {menu}
    </span>
  );
}

function KanbanCard({
  order,
  onOpen,
  onContextMenu,
  dragging,
  showPendingChip = false,
  onSetPendingKind,
  suppressInspect = false,
  isNext = false,
}) {
  const panelElRef = useRef(null);
  const cursorRef = useRef({ x: 0, y: 0 });
  const openTimerRef = useRef(null);
  const closeTimerRef = useRef(null);
  const [inspectOpen, setInspectOpen] = useState(false);
  const [panelPos, setPanelPos] = useState(null);

  const cardCount = order.card_count ?? order.cards?.length ?? 0;
  const cardsCompleted =
    order.cards_completed != null ? Number(order.cards_completed) : null;
  const previewUrls = Array.isArray(order.preview_urls)
    ? order.preview_urls.filter(Boolean).slice(0, 1)
    : [];
  const previewPaths = Array.isArray(order.preview_paths)
    ? order.preview_paths
    : [];
  const thumbUrl = previewUrls[0] ?? null;
  const thumbPathForPreview = previewPaths[0] ?? null;
  const hasMore = cardCount > 1 && Boolean(thumbUrl);
  const showCardProgress =
    order.status === "in_progress" &&
    cardsCompleted != null &&
    cardCount > 0;
  const showContractIcon = tracksOrderContract(order.status);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const placeAtCursor = useCallback((clientX, clientY, { syncState = false } = {}) => {
    cursorRef.current = { x: clientX, y: clientY };
    const height =
      panelElRef.current?.offsetHeight ?? INSPECT_PANEL_HEIGHT_ESTIMATE;
    const next = clampInspectPosition(clientX, clientY, height);
    if (panelElRef.current) {
      panelElRef.current.style.top = `${next.top}px`;
      panelElRef.current.style.left = `${next.left}px`;
    }
    if (syncState || !panelElRef.current) {
      setPanelPos(next);
    }
  }, []);

  const showInspect = useCallback(() => {
    clearTimers();
    const { x, y } = cursorRef.current;
    placeAtCursor(x, y, { syncState: true });
    setInspectOpen(true);
  }, [clearTimers, placeAtCursor]);

  const hideInspect = useCallback(() => {
    clearTimers();
    setInspectOpen(false);
  }, [clearTimers]);

  const scheduleOpen = useCallback(() => {
    if (dragging || suppressInspect) return;
    clearTimers();
    openTimerRef.current = setTimeout(showInspect, INSPECT_OPEN_DELAY_MS);
  }, [clearTimers, dragging, showInspect, suppressInspect]);

  const scheduleClose = useCallback(() => {
    clearTimers();
    closeTimerRef.current = setTimeout(hideInspect, INSPECT_CLOSE_DELAY_MS);
  }, [clearTimers, hideInspect]);

  function handleMouseEnter(event) {
    if (suppressInspect) return;
    placeAtCursor(event.clientX, event.clientY, { syncState: true });
    scheduleOpen();
  }

  function handleMouseMove(event) {
    if (suppressInspect) return;
    placeAtCursor(event.clientX, event.clientY, {
      syncState: !inspectOpen,
    });
  }

  useEffect(() => () => clearTimers(), [clearTimers]);

  useEffect(() => {
    if (dragging || suppressInspect) hideInspect();
  }, [dragging, suppressInspect, hideInspect]);

  useEffect(() => {
    if (!inspectOpen) return undefined;
    function onKeyDown(event) {
      if (event.key === "Escape") hideInspect();
    }
    // Re-measure once the panel is in the DOM so viewport clamping is accurate.
    const { x, y } = cursorRef.current;
    placeAtCursor(x, y, { syncState: true });
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectOpen, hideInspect, placeAtCursor]);

  const card = (
    <div
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu?.(event, order);
      }}
      onMouseEnter={handleMouseEnter}
      onMouseMove={handleMouseMove}
      onMouseLeave={scheduleClose}
      className={`relative flex w-full cursor-grab items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left transition hover:border-ink/40 active:cursor-grabbing ${
        isNext
          ? "border-mint bg-mint/15 ring-2 ring-mint/70"
          : queueSpeedSurfaceClass(order.queue_speed, order.is_priority)
      } ${dragging ? "opacity-50" : ""}`}
    >
      {isPaidQueueSpeed(
        normalizeQueueSpeed(order.queue_speed, { isPriority: order.is_priority })
      ) ? (
        <span
          className={`absolute inset-y-1 left-0 w-0.5 rounded-full ${queueSpeedRailClass(
            order.queue_speed,
            order.is_priority
          )}`}
          aria-hidden="true"
        />
      ) : null}
      {isNext ? (
        <span className="shrink-0 rounded bg-mint px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-night">
          Next
        </span>
      ) : null}
      <span className="shrink-0 text-sm font-bold tabular-nums text-ink">
        #{order.display_id}
      </span>
      <QueueSpeedBadge
        speed={order.queue_speed}
        isPriority={order.is_priority}
      />
      {showPendingChip ? (
        <PendingKindChip
          order={order}
          onSetPendingKind={onSetPendingKind}
          onInteract={hideInspect}
          disabled={dragging}
        />
      ) : null}
      {showContractIcon ? (
        <ContractSignedIcon
          signed={Boolean(order.contract_signed)}
          notified={Boolean(order.contract_notified)}
        />
      ) : null}
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
        onClick={() => onOpen(order.id)}
        onFocus={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          placeAtCursor(rect.left + rect.width / 2, rect.top + rect.height / 2, {
            syncState: true,
          });
          scheduleOpen();
        }}
        onBlur={scheduleClose}
        aria-describedby={
          inspectOpen ? `order-inspect-${order.id}` : undefined
        }
      >
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
          {order.customer_name}
        </span>
        <span className="relative aspect-[3/4] w-7 shrink-0 overflow-hidden rounded bg-night/50">
          {thumbUrl ? (
            <KanbanThumbImg
              url={thumbUrl}
              storagePath={thumbPathForPreview}
              className="h-full w-full object-cover"
            />
          ) : null}
          {cardCount > 1 && (
            <span className="absolute inset-x-0 bottom-0 bg-night/75 py-px text-center text-[9px] font-bold leading-none text-cream">
              {cardCount}
            </span>
          )}
        </span>
      </button>
    </div>
  );

  const inspectPortal =
    inspectOpen &&
    panelPos &&
    typeof document !== "undefined" &&
    createPortal(
      <div
        ref={panelElRef}
        role="tooltip"
        id={`order-inspect-${order.id}`}
        className="pointer-events-none fixed z-[200] rounded-xl border border-ink/15 bg-cream p-3 "
        style={{
          top: panelPos.top,
          left: panelPos.left,
          width: INSPECT_PANEL_WIDTH,
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 text-sm font-bold tabular-nums text-ink">
            #{order.display_id}
            <span className="ml-2 inline-flex align-middle">
              <QueueSpeedBadge
                speed={order.queue_speed}
                isPriority={order.is_priority}
              />
            </span>
          </p>
          <p
            className={`shrink-0 text-sm font-bold tabular-nums ${
              normalizeOrderStatus(order.status) === "completed"
                ? "text-status-green"
                : "text-ink"
            }`}
          >
            {formatMoney(orderAmount(order))}
          </p>
        </div>
        <div className="min-w-0">
          <p className="mt-1 text-sm font-semibold text-ink">
            {order.customer_name}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <AccountStatusBadge hasAccount={order.has_account} />
            {showContractIcon ? (
              <ContractSignedIcon
                signed={Boolean(order.contract_signed)}
                notified={Boolean(order.contract_notified)}
              />
            ) : null}
          </div>
          <p className="mt-1 text-xs text-ink/60">
            {showCardProgress
              ? `${cardsCompleted}/${cardCount} cards complete`
              : `${cardCount} card${cardCount === 1 ? "" : "s"}`}{" "}
            · {deliveryLabel(order.delivery_method)}
          </p>
          <p className="mt-0.5 text-xs text-ink/50">
            {formatDate(order.created_at)}
          </p>
        </div>
        <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-ink/10 bg-night/40 p-1.5">
          {previewUrls.length === 0 ? (
            <div className="aspect-[3/4] w-12 rounded-md bg-night/50" />
          ) : (
            previewUrls.map((url, index) => {
              const showMoreOverlay =
                hasMore && index === previewUrls.length - 1;
              return (
                <div
                  key={`${url}-${index}`}
                  className="relative aspect-[3/4] w-12 shrink-0 overflow-hidden rounded-md bg-night/50"
                >
                  <KanbanThumbImg
                    url={url}
                    storagePath={previewPaths[index] ?? null}
                    className="h-full w-full object-cover"
                  />
                  {showMoreOverlay && (
                    <div className="absolute inset-0 flex items-center justify-center bg-night/70 text-xs font-bold text-cream">
                      …
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>,
      document.body
    );

  return (
    <>
      {card}
      {inspectPortal}
    </>
  );
}

function filenameFromStoragePath(path) {
  const base = path.split("/").pop() ?? path;
  return base.replace(
    /^(customer|progress_front|progress_back|final_front|final_back|admin|before|after)-\d+-/,
    ""
  );
}

function savedPhotoItems(images) {
  return (images ?? []).map((image) => {
    const label = filenameFromStoragePath(image.storage_path);
    const full = image.signed_url ?? "";
    const thumb = image.signed_thumb_url || full;
    return {
      id: image.id ?? image.storage_path,
      storagePath: image.storage_path ?? null,
      src: thumb,
      fullSrc: full,
      alt: label,
      label,
      href: full || undefined,
      removeAriaLabel: `Remove ${label}`,
    };
  });
}

function formatOrderIdList(orders, limit = 8) {
  const labels = orders.map((order) => `#${order.display_id}`);
  if (labels.length <= limit) return labels.join(", ");
  const remaining = labels.length - limit;
  return `${labels.slice(0, limit).join(", ")} and ${remaining} more`;
}

function DeleteOrderDialog({ orders, deleting, onCancel, onConfirm }) {
  const open = Boolean(orders?.length);
  const { mounted, visible } = useOverlayPresence(open);
  const [snapshot, setSnapshot] = useState(orders);

  if (orders?.length && orders !== snapshot) {
    setSnapshot(orders);
  }

  useEffect(() => {
    if (!open) return undefined;
    function onKeyDown(event) {
      if (event.key === "Escape" && !deleting) onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, deleting, onCancel]);

  if (!mounted || !snapshot?.length) return null;

  const count = snapshot.length;
  const isBulk = count > 1;
  const title = isBulk
    ? `Delete ${count} orders?`
    : `Delete order #${snapshot[0].display_id}?`;
  const confirmLabel = isBulk
    ? `Yes, delete ${count} orders`
    : "Yes, delete this order";

  const dialog = (
    <div
      className={`fixed inset-0 z-[300] flex items-center justify-center bg-night/70 px-4 ${overlayFadeClassName(visible)}`}
      role="presentation"
      onClick={() => {
        if (!deleting) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-order-title"
        className="w-full max-w-md rounded-2xl border border-ink/15 bg-cream p-6 "
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-error/15 text-error">
            <TrashIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2
              id="delete-order-title"
              className="text-xl font-bold text-ink"
            >
              {title}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">
              Are you sure you want to delete{" "}
              {isBulk ? "these orders" : "this order"}? This permanently
              removes {isBulk ? "them" : "it"}, including contacts, cards, and
              photos. This cannot be undone.
            </p>
            <p className="mt-3 rounded-lg border border-ink/10 bg-night/30 px-3 py-2 text-xs font-semibold tabular-nums text-ink/80">
              {formatOrderIdList(snapshot)}
            </p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={deleting}
            className="rounded-xl border border-ink/20 px-4 py-2 text-sm font-semibold text-ink transition hover:border-ink/30 disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={deleting}
            className="rounded-xl bg-error px-4 py-2 text-sm font-semibold text-night transition hover:brightness-110 disabled:opacity-40"
          >
            {deleting ? "Deleting…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );

  // Portal to body so overlays sit above page chrome (navbar/footer stacking).
  if (typeof document === "undefined") return null;
  return createPortal(dialog, document.body);
}

function KanbanBoard({
  orders,
  onOpenOrder,
  onPlaceOrder,
  onSetPendingKind,
  onRequestDelete,
  onViewAllOrders,
  onCreateOrder,
  onPublishQueue,
  suppressInspect = false,
  queueRotation,
}) {
  const [dragOrderId, setDragOrderId] = useState(null);
  const [dropTarget, setDropTarget] = useState(null); // { statusId, index }
  const dropTargetRef = useRef(null);
  const [trashArmed, setTrashArmed] = useState(false);
  const [contextMenu, setContextMenu] = useState(null);
  const [canceledExpanded, setCanceledExpanded] = useState(false);
  const [completedExpanded, setCompletedExpanded] = useState(false);

  const columns = useMemo(() => groupOrdersByStatus(orders), [orders]);
  const pipelineOrders = useMemo(
    () => [
      ...(columns.new ?? []),
      ...(columns.in_progress ?? []),
      ...(columns.ready ?? []),
    ],
    [columns]
  );
  const revenue = useMemo(
    () => ({
      completed: sumOrderAmounts(columns.completed),
      pipeline: sumOrderAmounts(pipelineOrders),
      inventory: sumOrderMarketValues(pipelineOrders),
    }),
    [columns.completed, pipelineOrders]
  );
  const nextTodoOrder = useMemo(
    () => pickNextTodoOrder(columns.new ?? [], queueRotation),
    [columns.new, queueRotation]
  );
  const dragOrder = useMemo(
    () => orders.find((order) => order.id === dragOrderId) ?? null,
    [orders, dragOrderId]
  );

  function focusTodoOrder(orderId) {
    const targetId = String(orderId);
    for (const row of document.querySelectorAll(
      "[data-kanban-row][data-order-id]"
    )) {
      if (row.getAttribute("data-order-id") === targetId) {
        row.scrollIntoView({ behavior: "smooth", block: "nearest" });
        return;
      }
    }
  }

  function setDropTargetStable(next) {
    const prev = dropTargetRef.current;
    if (
      prev &&
      next &&
      prev.statusId === next.statusId &&
      prev.index === next.index
    ) {
      return;
    }
    dropTargetRef.current = next;
    setDropTarget(next);
  }

  useEffect(() => {
    if (!contextMenu) return undefined;

    function closeMenu() {
      setContextMenu(null);
    }

    function onKeyDown(event) {
      if (event.key === "Escape") closeMenu();
    }

    window.addEventListener("click", closeMenu);
    window.addEventListener("scroll", closeMenu, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("scroll", closeMenu, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [contextMenu]);

  function handleDragStart(event, orderId) {
    event.dataTransfer.setData("text/plain", orderId);
    event.dataTransfer.effectAllowed = "move";
    setDragOrderId(orderId);
    dropTargetRef.current = null;
    setDropTarget(null);
    setContextMenu(null);
  }

  function handleDragEnd() {
    setDragOrderId(null);
    dropTargetRef.current = null;
    setDropTarget(null);
    setTrashArmed(false);
  }

  async function commitDrop(statusId) {
    const orderId = dragOrderId;
    setDragOrderId(null);
    dropTargetRef.current = null;
    setDropTarget(null);
    setTrashArmed(false);
    if (!orderId) return;
    const fromStatus = normalizeOrderStatus(dragOrder?.status);
    const toStatus = normalizeOrderStatus(statusId);
    if (fromStatus === toStatus) return;
    await onPlaceOrder(orderId, statusId);
  }

  function handleTrashDragOver(event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setTrashArmed(true);
    dropTargetRef.current = null;
    setDropTarget(null);
  }

  function handleTrashDragLeave(event) {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setTrashArmed(false);
  }

  function handleTrashDrop(event) {
    event.preventDefault();
    const orderId = event.dataTransfer.getData("text/plain");
    const order =
      orders.find((entry) => entry.id === orderId) ??
      (dragOrderId === orderId ? dragOrder : null);
    setDragOrderId(null);
    dropTargetRef.current = null;
    setDropTarget(null);
    setTrashArmed(false);
    if (!order) return;
    onRequestDelete([order]);
  }

  function handleCardContextMenu(event, order) {
    setContextMenu({
      order,
      x: Math.min(event.clientX, window.innerWidth - 200),
      y: Math.min(event.clientY, window.innerHeight - 140),
    });
  }

  function renderColumn(
    status,
    {
      closed,
      dock = false,
      expanded = true,
      onToggleExpand,
      dockDropHint = "Drop orders here or see more",
    }
  ) {
    const rawOrders = columns[status.id] ?? [];
    const columnOrders = closed
      ? filterClosedColumnOrders(rawOrders)
      : rawOrders;
    const hiddenCount = closed
      ? Math.max(0, rawOrders.length - columnOrders.length)
      : 0;
    const showList = !dock || expanded;
    const columnDropHighlight =
      dragOrderId && dropTarget?.statusId === status.id;

    function updateColumnDropTarget(event) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (!dragOrderId) return;
      setDropTargetStable({ statusId: status.id, index: 0 });
    }

    function dropOnColumn(event) {
      event.preventDefault();
      void commitDrop(status.id);
    }

    function handleColumnDragLeave(event) {
      const related = event.relatedTarget;
      // Browsers often leave relatedTarget null during drag — ignore those.
      if (related && event.currentTarget.contains(related)) return;
      if (dropTargetRef.current?.statusId === status.id) {
        dropTargetRef.current = null;
        setDropTarget(null);
      }
    }

    // No `overscroll-contain` on the list: the column is height-capped
    // (72vh) while the page keeps scrolling below it, so the wheel has to
    // chain out to the page once this list hits its top/bottom — with
    // containment, hovering any column traps the scroll.
    const orderList = (
      <div
        data-kanban-scroll
        className={`min-h-0 space-y-2 overflow-y-auto pr-0.5 ${
          dock
            ? "max-h-48 flex-none"
            : "flex-1 max-sm:max-h-[calc(4*4.25rem+3*0.5rem)] max-sm:flex-none"
        }`}
        onDragOver={(event) => updateColumnDropTarget(event)}
        onDragLeave={handleColumnDragLeave}
        onDrop={(event) => dropOnColumn(event)}
      >
        {columnOrders.map((order) => (
          <div
            key={order.id}
            data-kanban-row
            data-order-id={order.id}
            className="relative"
            draggable
            onDragStart={(event) => handleDragStart(event, order.id)}
            onDragEnd={handleDragEnd}
          >
            <KanbanCard
              order={order}
              onOpen={onOpenOrder}
              onContextMenu={handleCardContextMenu}
              dragging={dragOrderId === order.id}
              showPendingChip={status.id === "pending"}
              onSetPendingKind={onSetPendingKind}
              suppressInspect={suppressInspect}
              isNext={
                status.id === "new" &&
                nextTodoOrder != null &&
                order.id === nextTodoOrder.id
              }
            />
          </div>
        ))}
        {columnOrders.length === 0 && (
          <p className="flex h-full min-h-[6rem] items-center justify-center rounded-lg border border-dashed border-ink/15 px-3 py-6 text-center text-xs text-ink/40">
            {closed
              ? `Drop to mark ${status.label.toLowerCase()}`
              : "Drop orders here"}
          </p>
        )}
        {closed && hiddenCount > 0 && (
          <button
            type="button"
            onClick={onViewAllOrders}
            className="w-full rounded-lg border border-dashed border-ink/20 px-2 py-2 text-center text-xs font-semibold text-ink/50 transition hover:border-ink/50 hover:text-ink/70"
          >
            +{hiddenCount} older than 7 days — show all
          </button>
        )}
      </div>
    );

    return (
      <section
        key={status.id}
        className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-ink/[0.02] p-3 transition ${
          columnDropHighlight
            ? "border-ink/50 bg-ink/10"
            : "border-ink/10"
        } ${dock ? "" : "h-full"}`}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          if (!dragOrderId) return;
          setDropTargetStable({ statusId: status.id, index: 0 });
        }}
        onDragLeave={handleColumnDragLeave}
        onDrop={(event) => {
          if (showList && columnOrders.length > 0) return;
          event.preventDefault();
          void commitDrop(status.id);
        }}
      >
        {dock ? (
          <button
            type="button"
            onClick={() => onToggleExpand?.(!expanded)}
            aria-expanded={expanded}
            className={`flex w-full shrink-0 flex-nowrap items-center justify-between gap-2 rounded-lg text-left transition hover:bg-ink/5 ${
              showList ? "mb-3" : ""
            }`}
          >
            <h2
              className={`min-w-0 truncate text-base font-bold leading-none sm:text-lg ${orderStatusHeadingClass(
                status.id
              )}`}
            >
              {status.label}
              {columnOrders.length > 0 && (
                <span className="ml-1.5 text-sm font-semibold text-ink/40">
                  {columnOrders.length}
                </span>
              )}
            </h2>
            <span className="shrink-0 whitespace-nowrap text-xs font-semibold text-ink/60">
              {expanded ? "See less" : `See more (${columnOrders.length})`}
            </span>
          </button>
        ) : (
          <div className="mb-3 flex shrink-0 flex-nowrap items-center justify-between gap-2">
            <h2
              className={`min-w-0 truncate text-base font-bold leading-none sm:text-lg ${orderStatusHeadingClass(
                status.id
              )}`}
            >
              {status.label}
              {rawOrders.length > 0 && (
                <span className="ml-1.5 text-sm font-semibold text-ink/40">
                  {rawOrders.length}
                </span>
              )}
            </h2>
            {closed && hiddenCount > 0 && (
              <button
                type="button"
                onClick={onViewAllOrders}
                className="shrink-0 whitespace-nowrap text-xs font-semibold text-ink/60 underline-offset-2 hover:text-ink hover:underline"
              >
                Show all
              </button>
            )}
          </div>
        )}
        {dock ? (
          <>
            <ExpandPanel open={Boolean(expanded)}>
              {orderList}
            </ExpandPanel>
            <ExpandPanel open={!expanded}>
              <p className="mt-1 text-xs text-ink/45">
                {columnDropHighlight
                  ? dockDropHint
                  : `Collapsed — ${dockDropHint.toLowerCase()}`}
              </p>
            </ExpandPanel>
          </>
        ) : (
          orderList
        )}
      </section>
    );
  }

  const contextMenuStatus = contextMenu
    ? normalizeOrderStatus(contextMenu.order.status)
    : null;
  const showPublishInMenu =
    contextMenuStatus === "new" || contextMenuStatus === "in_progress";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <OrderRevenueSummary
          completedTotal={revenue.completed}
          pipelineTotal={revenue.pipeline}
          inventoryTotal={revenue.inventory}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onCreateOrder}
            className="rounded-xl bg-mint px-3 py-1.5 text-sm font-semibold text-night transition hover:brightness-105"
          >
            New order
          </button>
          <button
            type="button"
            onClick={onViewAllOrders}
            className="rounded-xl border border-ink/20 px-3 py-1.5 text-sm font-semibold text-ink transition hover:border-ink/30"
          >
            View all orders
          </button>
        </div>
      </div>

      <NextQueuePullBanner
        order={nextTodoOrder}
        onFocusOrder={focusTodoOrder}
      />

      <div className="grid grid-cols-1 gap-4 sm:h-[min(72vh,calc(100dvh-14rem))] sm:grid-cols-2 xl:grid-cols-4">
        {ACTIVE_ORDER_STATUSES.map((status) =>
          renderColumn(status, { closed: false })
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {COMPLETED_ORDER_STATUS
          ? renderColumn(COMPLETED_ORDER_STATUS, {
              closed: true,
              dock: true,
              expanded: completedExpanded,
              onToggleExpand: setCompletedExpanded,
              dockDropHint: "Drop here when picked up",
            })
          : null}
        {CANCELED_ORDER_STATUS
          ? renderColumn(CANCELED_ORDER_STATUS, {
              closed: true,
              dock: true,
              expanded: canceledExpanded,
              onToggleExpand: setCanceledExpanded,
              dockDropHint: "Drop here to cancel",
            })
          : null}
        <div
          role="region"
          aria-label="Delete order drop zone"
          onDragOver={handleTrashDragOver}
          onDragLeave={handleTrashDragLeave}
          onDrop={handleTrashDrop}
          className={`flex items-center justify-center gap-3 rounded-2xl border border-dashed px-4 py-4 transition ${
            trashArmed
              ? "border-error bg-error/20 text-error "
              : "border-ink/15 bg-night/30 text-ink/45"
          }`}
        >
          <TrashIcon
            className={`h-6 w-6 transition ${
              trashArmed ? "scale-110" : ""
            }`}
          />
          <div className="text-center sm:text-left">
            <p className="text-sm font-semibold">
              {trashArmed
                ? `Release to delete #${dragOrder?.display_id ?? ""}`
                : "Recycling bin"}
            </p>
            {trashArmed ? (
              <p className="mt-0.5 text-xs opacity-80">
                You’ll confirm before anything is deleted
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {contextMenu && (
        <div
          role="menu"
          className="fixed z-40 min-w-[12rem] overflow-hidden rounded-xl border border-ink/15 bg-cream py-1 "
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          {showPublishInMenu ? (
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold text-ink transition hover:bg-ink/5"
              onClick={() => {
                const order = contextMenu.order;
                setContextMenu(null);
                onPublishQueue?.(order);
              }}
            >
              Publish
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold text-error transition hover:bg-error/10"
            onClick={() => {
              const order = contextMenu.order;
              setContextMenu(null);
              onRequestDelete([order]);
            }}
          >
            <TrashIcon className="h-4 w-4" />
            Delete order
          </button>
        </div>
      )}
    </div>
  );
}

export default function AdminApp() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user, loading: authLoading, signOut } = useAuth();
  const pathTab = tabFromPathname(pathname);
  const searchEditId = searchParams.get("edit");
  // Static export can no-op same-path query clears via router.push. Dismiss the
  // editor in React state first so "Back to board" never lands on a blank page.
  const [editorDismissed, setEditorDismissed] = useState(false);
  // ?edit= opens the order editor only on order routes.
  const ordersPath = pathTab === "orders" || pathTab === "orders-all";
  const routeOrderId =
    editorDismissed || !ordersPath ? null : searchEditId;
  const tab = routeOrderId ? "orders-edit" : pathTab;
  const editReturnPath =
    searchParams.get("from") === "all" ? "/admin/orders/all/" : "/admin/orders/";
  const [ready, setReady] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [authError, setAuthError] = useState("");
  const [orders, setOrders] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [loadingOrderId, setLoadingOrderId] = useState(null);
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const [selectedDisplayId, setSelectedDisplayId] = useState(null);
  const [orderDetail, setOrderDetail] = useState(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [editorError, setEditorError] = useState("");
  const [listError, setListError] = useState("");
  const [deleteTargets, setDeleteTargets] = useState(null);
  const [deletingOrder, setDeletingOrder] = useState(false);
  const [movePrompt, setMovePrompt] = useState(null);
  const [moveSaving, setMoveSaving] = useState(false);
  const [queueCatalogPrompt, setQueueCatalogPrompt] = useState(null);
  const [noteOnlySending, setNoteOnlySending] = useState(false);
  const [createOrderOpen, setCreateOrderOpen] = useState(false);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [queueRotation, setQueueRotation] = useState(() =>
    defaultQueueRotation()
  );

  const applyQueueRotation = useCallback((payload) => {
    const next = queueRotationFromPayload(payload);
    if (next) setQueueRotation(next);
  }, []);

  const unsavedOrderEdit =
    editorDirty && (tab === "orders-edit" || tab === "my-cards");
  const { requestLeave, disarmHistoryTrap, dialog: unsavedChangesDialog } =
    useUnsavedChangesGuard(unsavedOrderEdit);

  const activeTab =
    tab === "orders-all"
      ? ORDERS_ALL_META
      : tab === "orders-edit"
        ? ORDERS_EDIT_META
        : (ADMIN_TABS.find((entry) => entry.id === tab) ?? ADMIN_TABS[0]);
  const ordersSectionActive =
    tab === "orders" || tab === "orders-all" || tab === "orders-edit";

  const clearEditor = useCallback(() => {
    setSelectedOrderId(null);
    setSelectedDisplayId(null);
    setOrderDetail(null);
    setEditorDirty(false);
    setEditorError("");
    setLoadingOrderId(null);
    setMovePrompt(null);
    setQueueCatalogPrompt(null);
  }, []);

  const syncOrderAfterSave = useCallback((refreshed) => {
    setOrderDetail(refreshed);
    setOrders((current) =>
      current.map((order) => {
        if (order.id !== refreshed.id) return order;
        const summary = orderToKanbanSummary(refreshed);
        return {
          ...order,
          ...summary,
          is_priority: Boolean(refreshed.is_priority ?? summary.is_priority),
          queue_speed: normalizeQueueSpeed(
            refreshed.queue_speed ?? summary.queue_speed,
            { isPriority: refreshed.is_priority ?? summary.is_priority }
          ),
          // Preserve list-only fields when detail get omits them.
          contract_signed:
            typeof refreshed.contract_signed === "boolean"
              ? refreshed.contract_signed
              : order.contract_signed,
          contract_notified:
            typeof refreshed.contract_notified === "boolean"
              ? refreshed.contract_notified
              : order.contract_notified,
          queue_position:
            refreshed.queue_position != null
              ? refreshed.queue_position
              : order.queue_position,
          preview_paths:
            summary.preview_paths?.length > 0
              ? summary.preview_paths
              : order.preview_paths,
          preview_urls:
            summary.preview_urls?.length > 0
              ? summary.preview_urls
              : order.preview_urls,
        };
      })
    );
  }, []);

  const refreshOrders = useCallback(async () => {
    setLoadingOrders(true);
    setListError("");
    try {
      const { orders: rows, queueRotation: listedRotation } =
        await adminListOrders();
      // List returns board summary + server quote_total; do not recompute
      // from quote_items/cards (those are detail-only now).
      setOrders(rows.map((order) => orderToKanbanSummary(order)));
      applyQueueRotation(listedRotation);
    } catch (err) {
      setListError(err.message || "Could not load orders.");
    } finally {
      setLoadingOrders(false);
    }
  }, [applyQueueRotation]);

  const syncOrderAfterSaveWithSplit = useCallback(
    (refreshed, meta = {}) => {
      syncOrderAfterSave(refreshed);
      applyQueueRotation(meta);
      if (meta?.split?.split) {
        void refreshOrders();
      }
    },
    [applyQueueRotation, refreshOrders, syncOrderAfterSave]
  );

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      if (!isAdminApiConfigured()) {
        setReady(true);
        return;
      }

      if (!isCustomerAuthEnabled()) {
        setReady(true);
        return;
      }

      // Reuse an existing admin token if still valid.
      const ok = await adminValidate();
      if (cancelled) return;
      if (ok) {
        setAuthed(true);
        setAuthError("");
        setReady(true);
        await refreshOrders();
        return;
      }

      // Wait for customer auth before attempting email-based admin login.
      if (authLoading) return;

      if (!user) {
        setReady(true);
        router.replace("/login?redirect=/admin/orders/");
        return;
      }

      if (!isAdminAllowedEmail(user.email)) {
        setAuthError(`${user.email} is not allowlisted for admin.`);
        setAuthed(false);
        setReady(true);
        return;
      }

      if (!supabase) {
        setAuthError("Supabase is not configured.");
        setAuthed(false);
        setReady(true);
        return;
      }

      try {
        const { data } = await supabase.auth.getSession();
        const accessToken = data.session?.access_token;
        if (!accessToken) throw new Error("Missing session");
        await adminLoginWithSession(accessToken);
        if (cancelled) return;
        setAuthed(true);
        setAuthError("");
        setReady(true);
        await refreshOrders();
      } catch (err) {
        if (cancelled) return;
        setAuthError(err.message || "Could not start admin session.");
        setAuthed(false);
        setReady(true);
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
  }, [refreshOrders, user, authLoading, router]);

  useEffect(() => {
    if (tab !== "orders-edit") clearEditor();
  }, [tab, clearEditor]);

  useEffect(() => {
    if (!searchEditId) setEditorDismissed(false);
  }, [searchEditId]);

  // Keep old /admin/messages/ bookmarks working after the Tasks rename.
  useEffect(() => {
    const path = pathname?.replace(/\/$/, "") ?? "";
    if (path.endsWith("/admin/messages")) {
      router.replace("/admin/tasks/");
    }
  }, [pathname, router]);

  useEffect(() => {
    if (!authed || tab !== "orders-edit" || !routeOrderId) return undefined;

    let cancelled = false;
    async function load() {
      setEditorError("");
      setLoadingOrderId(routeOrderId);
      setSelectedOrderId(routeOrderId);
      setOrderDetail(null);
      try {
        const order = await adminGetOrder(routeOrderId);
        if (cancelled) return;
        setSelectedDisplayId(order.display_id);
        setOrderDetail(order);
      } catch (err) {
        if (cancelled) return;
        setSelectedOrderId(null);
        setSelectedDisplayId(null);
        setOrderDetail(null);
        setEditorError(err.message || "Could not load order.");
      } finally {
        if (!cancelled) setLoadingOrderId(null);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [authed, tab, routeOrderId]);

  async function confirmLeaveDirtyEditor() {
    if (unsavedOrderEdit && !(await requestLeave())) return false;
    disarmHistoryTrap();
    setEditorDirty(false);
    return true;
  }

  async function handleLogout() {
    if (!(await confirmLeaveDirtyEditor())) return;
    await adminLogout();
    setOrders([]);
    clearEditor();
    try {
      await signOut();
    } catch {
      // Admin token is already cleared; still leave the page.
    }
    router.replace("/");
  }

  function handleSetPendingKind(orderId, nextKind) {
    const previous = orders;
    const moving = previous.find((order) => order.id === orderId);
    if (!moving || !isPendingOrderStatus(moving.status)) return;
    const fromKind = normalizePendingKind(moving.pending_kind);
    const toKind = normalizePendingKind(nextKind);
    if (fromKind === toKind) return;

    const previewUrls = Array.isArray(moving.preview_urls)
      ? moving.preview_urls.filter(Boolean)
      : [];
    setMovePrompt({
      kind: "pending_kind",
      orderId,
      nextPendingKind: toKind,
      previous,
      moving,
      displayId: moving.display_id,
      customerEmail: moving.customer_email,
      orderSummary: {
        displayId: moving.display_id,
        customerName: moving.customer_name,
        thumbUrl: previewUrls[0] ?? null,
        fromStatus: "pending",
        toStatus: "pending",
        fromPendingKind: fromKind,
        toPendingKind: toKind,
        cardCount: moving.card_count ?? null,
      },
      beforePayload: {
        order: { status: "pending", pending_kind: fromKind },
        cards: [],
        quote_items: [],
      },
      afterPayload: {
        order: { status: "pending", pending_kind: toKind },
        cards: [],
        quote_items: [],
      },
    });
  }

  async function commitPendingKindChange({
    orderId,
    nextPendingKind,
    previous,
  }) {
    const pendingKind = normalizePendingKind(nextPendingKind);
    const previousOrderDetail = orderDetail;

    setOrders((current) =>
      current.map((order) =>
        order.id === orderId ? { ...order, pending_kind: pendingKind } : order
      )
    );
    if (selectedOrderId === orderId) {
      setOrderDetail((current) =>
        current ? { ...current, pending_kind: pendingKind } : current
      );
    }

    try {
      await adminSetPendingKind(orderId, pendingKind);
    } catch (err) {
      setOrders(previous);
      if (selectedOrderId === orderId) {
        setOrderDetail(previousOrderDetail);
      }
      throw err;
    }
  }

  async function handlePlaceOrder(orderId, status) {
    const previous = orders;
    const nextStatus = normalizeOrderStatus(status);
    const moving = previous.find((order) => order.id === orderId);
    if (!moving) return;

    const fromStatus = normalizeOrderStatus(moving.status);
    if (fromStatus === nextStatus) return;

    const previewUrls = Array.isArray(moving.preview_urls)
      ? moving.preview_urls.filter(Boolean)
      : [];
    const prompt = {
      orderId,
      nextStatus,
      previous,
      moving,
      displayId: moving.display_id,
      customerEmail: moving.customer_email,
      orderSummary: {
        displayId: moving.display_id,
        customerName: moving.customer_name,
        thumbUrl: previewUrls[0] ?? null,
        fromStatus,
        toStatus: nextStatus,
        fromPendingKind: isPendingOrderStatus(fromStatus)
          ? normalizePendingKind(moving.pending_kind)
          : null,
        toPendingKind:
          nextStatus === "pending"
            ? isPendingOrderStatus(fromStatus)
              ? normalizePendingKind(moving.pending_kind)
              : DEFAULT_PENDING_KIND
            : null,
        cardCount: moving.card_count ?? null,
      },
      beforePayload: {
        order: {
          status: fromStatus,
          pending_kind: isPendingOrderStatus(fromStatus)
            ? normalizePendingKind(moving.pending_kind)
            : null,
        },
        cards: [],
        quote_items: [],
      },
      afterPayload: {
        order: {
          status: nextStatus,
          pending_kind:
            nextStatus === "pending"
              ? isPendingOrderStatus(fromStatus)
                ? normalizePendingKind(moving.pending_kind)
                : DEFAULT_PENDING_KIND
              : null,
        },
        cards: [],
        quote_items: [],
      },
    };

    // Entering the public queue → catalog art popup first, then move/notify.
    if (nextStatus === "new") {
      setQueueCatalogPrompt(prompt);
      return;
    }

    setMovePrompt(prompt);
  }

  async function commitPlaceOrder({ orderId, nextStatus, previous, moving }) {
    const pendingKind =
      nextStatus === "pending"
        ? isPendingOrderStatus(moving.status)
          ? normalizePendingKind(moving.pending_kind)
          : DEFAULT_PENDING_KIND
        : null;

    const fromStatus = normalizeOrderStatus(moving.status);
    const pulledFromTodo =
      fromStatus === "new" && nextStatus === "in_progress";
    const previousRotation = pulledFromTodo ? queueRotation : null;
    if (pulledFromTodo) {
      setQueueRotation((current) =>
        advanceQueueRotation(
          current,
          normalizeQueueSpeed(moving.queue_speed, {
            isPriority: moving.is_priority,
          })
        )
      );
    }

    setOrders((current) => {
      const wasClosed = isClosedOrderStatus(moving.status);
      const nextClosed = isClosedOrderStatus(nextStatus);
      let cardsCompleted = moving.cards_completed;
      if (nextStatus === "ready") {
        const detailCards =
          selectedOrderId === orderId && Array.isArray(orderDetail?.cards)
            ? orderDetail.cards
            : null;
        if (detailCards) {
          cardsCompleted = markActiveCardsCompleted(detailCards).filter(
            (card) => normalizeCardStatus(card.status) === "completed"
          ).length;
        } else if (moving.card_count != null) {
          cardsCompleted = Number(moving.card_count);
        }
      }
      return current.map((order) =>
        order.id === orderId
          ? {
              ...moving,
              status: nextStatus,
              pending_kind: pendingKind,
              status_changed_at: new Date().toISOString(),
              todo_entered_at:
                nextStatus === "new"
                  ? new Date().toISOString()
                  : moving.todo_entered_at ?? null,
              completed_at: nextClosed
                ? wasClosed
                  ? moving.completed_at
                  : new Date().toISOString()
                : null,
              cards_completed: cardsCompleted,
            }
          : order
      );
    });

    try {
      const statusResult = await adminSetStatus(orderId, nextStatus, {
        pendingKind: nextStatus === "pending" ? pendingKind : undefined,
      });
      applyQueueRotation(statusResult);

      if (selectedOrderId === orderId) {
        setOrderDetail((current) => {
          if (!current) return current;
          return {
            ...current,
            status: nextStatus,
            pending_kind: pendingKind,
            cards:
              nextStatus === "ready"
                ? markActiveCardsCompleted(current.cards)
                : current.cards,
          };
        });
      }
    } catch (err) {
      setOrders(previous);
      if (previousRotation) {
        setQueueRotation(previousRotation);
      }
      setListError(err.message || "Could not update order status.");
      throw err;
    }
  }

  async function sendMoveNotification(orderId, { subject, body, changelog }) {
    if (!subject.trim() || (!body.trim() && !changelog)) return;
    await adminSendMessages({
      order_ids: [orderId],
      subject: subject.trim(),
      body,
      changelog,
      thumb_by_card_id: buildCardThumbById(
        selectedOrderId === orderId ? orderDetail?.cards ?? [] : []
      ),
    });
  }

  function handleRequestDelete(ordersToDelete) {
    const list = (Array.isArray(ordersToDelete)
      ? ordersToDelete
      : [ordersToDelete]
    )
      .filter(Boolean)
      .map((order) => ({
        id: order.id,
        display_id: order.display_id,
      }));
    if (list.length === 0) return;
    setDeleteTargets(list);
  }

  const handleCancelDelete = useCallback(() => {
    if (!deletingOrder) setDeleteTargets(null);
  }, [deletingOrder]);

  async function handleConfirmDelete() {
    if (!deleteTargets?.length) return;
    setDeletingOrder(true);
    setListError("");
    const ids = deleteTargets.map((order) => order.id);
    try {
      await adminDeleteOrders(ids);
      const deleted = new Set(ids);
      setOrders((current) => current.filter((order) => !deleted.has(order.id)));
      if (selectedOrderId && deleted.has(selectedOrderId)) {
        leaveEditor({ skipConfirm: true });
      }
      setDeleteTargets(null);
    } catch (err) {
      setListError(err.message || "Could not delete order.");
    } finally {
      setDeletingOrder(false);
    }
  }

  async function openOrder(orderId, { from, cardId } = {}) {
    // Disarm the unsaved history trap before changing ?edit=, or cleanup can
    // history.back() onto the previous order after the new URL is pushed.
    if (!(await confirmLeaveDirtyEditor())) return;
    setEditorDismissed(false);
    const params = new URLSearchParams({ edit: String(orderId) });
    if (from === "all") params.set("from", "all");
    if (cardId) params.set("card", String(cardId));
    router.push(`/admin/orders/?${params.toString()}`);
  }

  async function handleCreateOrder(fields) {
    setCreatingOrder(true);
    setListError("");
    try {
      const created = await adminCreateOrder(fields);
      const summary = orderToKanbanSummary(created);
      setOrders((current) => [
        summary,
        ...current.filter((row) => row.id !== summary.id),
      ]);
      setCreateOrderOpen(false);
      openOrder(created.id);
    } finally {
      setCreatingOrder(false);
    }
  }

  // Static-export App Router often no-ops same-path ?edit= clears, and can
  // restore the stale query when router.* runs after replaceState. Pin the
  // address bar (again after paint) so the board URL sticks. Never reuse
  // history.state — it may still carry __unsavedGuard.
  function pinAdminPath(path) {
    if (typeof window === "undefined") return;
    window.history.replaceState(null, "", path);
    requestAnimationFrame(() => {
      window.history.replaceState(null, "", path);
    });
  }

  async function leaveEditor({ skipConfirm = false } = {}) {
    if (skipConfirm) {
      disarmHistoryTrap();
      setEditorDirty(false);
    } else if (!(await confirmLeaveDirtyEditor())) {
      return;
    }
    setEditorDismissed(true);
    router.replace(editReturnPath);
    pinAdminPath(editReturnPath);
  }

  async function navigateAdmin(path) {
    if (!(await confirmLeaveDirtyEditor())) return;
    if (tab === "orders-edit") {
      clearEditor();
      setEditorDismissed(true);
      router.push(path);
      pinAdminPath(path);
      return;
    }
    if (tab === "my-cards") {
      setEditorDirty(false);
    }
    router.push(path);
  }

  async function handleMoveConfirm({
    notify = false,
    subject = "",
    body = "",
    changelog = null,
  } = {}) {
    if (!movePrompt) return;
    const prompt = movePrompt;
    setMoveSaving(true);
    setListError("");
    try {
      if (prompt.kind === "pending_kind") {
        await commitPendingKindChange(prompt);
      } else {
        await commitPlaceOrder(prompt);
      }
      setMovePrompt(null);

      if (notify) {
        try {
          await sendMoveNotification(prompt.orderId, {
            subject,
            body,
            changelog,
          });
        } catch (notifyErr) {
          setListError(
            notifyErr.message ||
             "Order moved, but the customer notification failed to send."
          );
        }
      }
    } catch (err) {
      setListError(
        err.message ||
          (prompt.kind === "pending_kind"
            ? "Could not update pending type."
            : "Could not update order status.")
      );
    } finally {
      setMoveSaving(false);
    }
  }

  if (!ready || authLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16">
        <LoadingIndicator label="Loading admin…" />
      </div>
    );
  }

  if (!isAdminApiConfigured()) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center text-ink/70">
        <p>
          Set{" "}
          <code className="rounded bg-night/50 px-1">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
          <code className="rounded bg-night/50 px-1">
            NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
          </code>{" "}
          to use admin.
        </p>
      </div>
    );
  }

  if (!isCustomerAuthEnabled()) {
    return (
      <div className="mx-auto max-w-lg space-y-3 px-4 py-16 text-center text-ink/70">
        <p>Admin requires customer login.</p>
        <p className="text-sm">
          Add{" "}
          <code className="rounded bg-night/50 px-1">
            NEXT_PUBLIC_CUSTOMER_AUTH_ENABLED=true
          </code>{" "}
          and{" "}
          <code className="rounded bg-night/50 px-1">
            NEXT_PUBLIC_ADMIN_ALLOWED_EMAILS
          </code>{" "}
          to <code className="rounded bg-night/50 px-1">.env.local</code>, then restart{" "}
          <code className="rounded bg-night/50 px-1">npm run dev</code>.
        </p>
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="mx-auto max-w-lg space-y-4 px-4 py-16 text-center">
        <LoadingIndicator
          label={authError ? "Couldn't open admin" : "Loading admin…"}
        />
        {authError ? (
          <p className="rounded-lg border border-error/40 bg-error/10 px-4 py-3 text-sm text-error">
            {authError}
          </p>
        ) : null}
        {!user ? (
          <p className="text-sm text-ink/60">
            <a href="/login/?redirect=/admin/orders/" className="font-semibold text-ink hover:underline">
              Log in
            </a>{" "}
            with an allowlisted admin account to continue.
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-3 py-8 sm:px-4 sm:py-10 md:px-6">
      <div className="relative mb-8">
        {tab !== "orders-edit" ? (
          <SectionHeading
            note="Admin"
            subtitle={activeTab.subtitle}
          >
            {activeTab.title}
          </SectionHeading>
        ) : (
          <div className="h-0 sm:h-10" aria-hidden="true" />
        )}
        <div className="mt-3 flex flex-wrap items-center justify-start gap-3 sm:absolute sm:right-0 sm:top-0 sm:mt-0 sm:justify-end">
          {ordersSectionActive && loadingOrders && orders.length > 0 && (
            <LoadingIndicator compact label="Refreshing…" />
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="rounded-lg border border-ink/20 px-4 py-2 font-mono text-[11px] uppercase tracking-[0.18em] text-ink/70 transition hover:border-ink/40 hover:text-ink"
          >
            Log out
          </button>
        </div>
      </div>

      <div className="mb-8 flex flex-wrap gap-2">
        {ADMIN_TABS.map((entry) => {
          const active =
            entry.id === "orders" ? ordersSectionActive : tab === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => navigateAdmin(entry.path)}
              className={`rounded-lg px-4 py-2 font-mono text-[11px] uppercase tracking-[0.18em] transition ${
                active
                  ? "bg-ink text-night"
                  : "border border-ink/15 text-ink/55 hover:border-ink/30 hover:text-ink"
              }`}
            >
              {entry.label}
            </button>
          );
        })}
      </div>

      {tab === "tasks" && (
        <AdminTasksBoard
          onOpenOrder={(orderId) => {
            if (!orderId) return;
            openOrder(orderId);
          }}
        />
      )}
      {tab === "my-cards" && (
        <AdminMyCardsPage onDirtyChange={setEditorDirty} />
      )}
      {tab === "gallery" && <GalleryManager />}
      {tab === "studio" && <StudioTool />}
      {ordersSectionActive && (
        <>
          {listError && tab !== "orders-edit" && (
            <p className="mb-4 rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-sm text-error">
              {listError}
            </p>
          )}

          {tab === "orders-edit" ? (
            <div className="space-y-4">
              {!routeOrderId && (
                <p className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-sm text-error">
                  Missing order id. Go back and open an order again.
                </p>
              )}

              {routeOrderId && !orderDetail && !editorError && (
                <LoadingIndicator label="Loading order…" />
              )}

              {routeOrderId && editorError && !orderDetail && (
                <div className="space-y-3">
                  <p className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-sm text-error">
                    {editorError}
                  </p>
                  <button
                    type="button"
                    onClick={leaveEditor}
                    className="text-sm font-medium text-ink/55 transition hover:text-ink"
                  >
                    ← Back to board
                  </button>
                </div>
              )}

              {routeOrderId && orderDetail && (
                  <OrderEditorShell
                    order={orderDetail}
                    orderId={selectedOrderId}
                    displayId={selectedDisplayId}
                    onBack={leaveEditor}
                    backLabel={
                      searchParams.get("from") === "all"
                        ? "Back to all orders"
                        : "Back to board"
                    }
                    onOrderUpdated={syncOrderAfterSaveWithSplit}
                    onDirtyChange={setEditorDirty}
                    onError={setEditorError}
                    externalError={editorError}
                    noteOnlySending={noteOnlySending}
                    onSendMessage={async ({ subject, body }) => {
                      setNoteOnlySending(true);
                      setEditorError("");
                      try {
                        const result = await adminSendMessages({
                          order_ids: [selectedOrderId],
                          subject,
                          body,
                        });
                        if ((result.failed ?? 0) > 0) {
                          const firstError = Array.isArray(result.results)
                            ? result.results.find(
                                (row) => row.email_status === "failed"
                              )?.email_error
                            : null;
                          throw new Error(firstError || "Message failed to send.");
                        }
                      } catch (err) {
                        setEditorError(err.message || "Message failed to send.");
                        throw err;
                      } finally {
                        setNoteOnlySending(false);
                      }
                    }}
                  />
              )}
            </div>
          ) : loadingOrders && orders.length === 0 ? (
            <LoadingIndicator label="Loading orders…" />
          ) : tab === "orders-all" ? (
            <OrdersAllSection
              orders={orders}
              onOpenOrder={openOrder}
              onBackToBoard={() => router.push("/admin/orders/")}
            />
          ) : (
            <>
              <KanbanBoard
                orders={orders}
                onOpenOrder={openOrder}
                onPlaceOrder={handlePlaceOrder}
                onSetPendingKind={handleSetPendingKind}
                onRequestDelete={handleRequestDelete}
                onViewAllOrders={() => router.push("/admin/orders/all/")}
                onCreateOrder={() => {
                  setListError("");
                  setCreateOrderOpen(true);
                }}
                onPublishQueue={(order) => {
                  setQueueCatalogPrompt({
                    mode: "publish",
                    orderId: order.id,
                    displayId: order.display_id,
                  });
                }}
                suppressInspect={Boolean(
                  movePrompt || queueCatalogPrompt || deleteTargets?.length
                )}
                queueRotation={queueRotation}
              />
              <CreateOrderDialog
                open={createOrderOpen}
                creating={creatingOrder}
                onCancel={() => {
                  if (!creatingOrder) setCreateOrderOpen(false);
                }}
                onCreate={handleCreateOrder}
              />
              <DeleteOrderDialog
                orders={deleteTargets}
                deleting={deletingOrder}
                onCancel={handleCancelDelete}
                onConfirm={handleConfirmDelete}
              />
              {queueCatalogPrompt ? (
                <QueueCatalogDialog
                  key={`${queueCatalogPrompt.mode ?? "move"}-${queueCatalogPrompt.orderId}`}
                  open
                  mode={queueCatalogPrompt.mode ?? "move"}
                  orderId={queueCatalogPrompt.orderId}
                  displayId={queueCatalogPrompt.displayId}
                  onCancel={() => setQueueCatalogPrompt(null)}
                  onContinue={() => {
                    if (queueCatalogPrompt.mode === "publish") {
                      setQueueCatalogPrompt(null);
                      return;
                    }
                    setMovePrompt(queueCatalogPrompt);
                    setQueueCatalogPrompt(null);
                  }}
                />
              ) : null}
              {movePrompt ? (
                <OrderSaveChangesDialog
                  open
                  variant="move"
                  displayId={movePrompt.displayId}
                  customerEmail={movePrompt.customerEmail}
                  orderSummary={movePrompt.orderSummary}
                  beforePayload={movePrompt.beforePayload}
                  afterPayload={movePrompt.afterPayload}
                  saving={moveSaving}
                  onCancel={() => {
                    if (!moveSaving) setMovePrompt(null);
                  }}
                  onConfirm={handleMoveConfirm}
                />
              ) : null}
            </>
          )}
        </>
      )}
      {unsavedChangesDialog}
    </div>
  );
}
