import { useEffect, useMemo, useRef, useState } from "react";
import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  canSeeSection,
} from "../../domain/accessControl";
import {
  isClearanceSceneEnabled,
  isWholesaleSceneEnabled,
} from "../../domain/navigation";
import { isOrderPaidActive } from "../../domain/orderModel";
import type {
  MarketScene,
  Merchant,
  Order,
  PlatformSection,
  Product,
} from "../../types";
import {
  formatCategories,
  formatCategory,
  money,
  shortCode,
  shortId,
} from "../../utils/format";
import { Icon } from "../primitives";

export interface QuickSearchRemoteProduct {
  id: string;
  mode: "clearance" | "wholesale";
  title: string;
  category: string;
  merchantName: string;
  price: number;
}

function hasActiveModalOverlay(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector('[aria-modal="true"], .ant-drawer-open'),
  );
}

/** 全局快捷搜索命中项结构 */
export interface SearchHit {
  key: string;
  entityId?: string;
  kind: "商品" | "订单" | "商家";
  title: string;
  sub: string;
  target: PlatformSection;
  filterKeyword: string;
}

const ORDER_KEYWORD_HINT_RE = /^(?:1[3-9]\d{9}|ord[_-]|#[0-9a-f]{6,})/i;

function resolvePreferredJumpTarget(
  keyword: string,
  jumpTargets: ReadonlyArray<{ target: PlatformSection; label: string }>,
): { target: PlatformSection; label: string } | null {
  if (jumpTargets.length === 0) return null;
  if (ORDER_KEYWORD_HINT_RE.test(keyword)) {
    const orderTarget = jumpTargets.find((item) => item.target === "orders");
    if (orderTarget) return orderTarget;
  }
  return jumpTargets[0];
}

/** 判断事件目标是否处于可编辑表单控件内，避免抢占 `/` 快捷键 */
export const isEditableElement = (target: EventTarget | null): boolean => {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
};

function formatDomainPlaceholder(labels: readonly string[]): string {
  if (labels.length === 0) return "";
  if (labels.length === 1) return `搜索${labels[0]}…`;
  if (labels.length === 2) return `搜索${labels[0]}或${labels[1]}…`;
  return `搜索${labels.slice(0, -1).join("、")}或${labels[labels.length - 1]}…`;
}

/** 顶部全局快捷搜索框（支持 Ctrl/Cmd+K 与 `/` 唤起、按权限动态裁剪与全库目录联想） */
export function QuickSearchBar({
  workspace,
  access = ANONYMOUS_ACCESS,
  enabledScenes,
  hasMore = false,
  categoryLabels,
  onSearchRemoteProducts,
  products = [],
  orders = [],
  merchants = [],
  onNavigate,
  onSelectSearch,
  className = "",
}: {
  workspace: "platform" | "merchant";
  access?: AccessContext;
  enabledScenes?: readonly MarketScene[];
  hasMore?: boolean;
  categoryLabels?: ReadonlyMap<string, string>;
  onSearchRemoteProducts?: (
    keyword: string,
    options: { scene?: MarketScene; signal: AbortSignal },
  ) => Promise<QuickSearchRemoteProduct[]>;
  products?: Product[];
  orders?: Order[];
  merchants?: Merchant[];
  onNavigate: (section: PlatformSection) => void;
  onSelectSearch?: (section: PlatformSection, keyword: string) => void;
  className?: string;
}) {
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [remoteState, setRemoteState] = useState<{
    query: string;
    items: QuickSearchRemoteProduct[];
  }>({ query: "", items: [] });
  const [remoteSearching, setRemoteSearching] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const clearanceEnabled = isClearanceSceneEnabled(enabledScenes);
  const wholesaleEnabled = isWholesaleSceneEnabled(enabledScenes);
  const canSearchClearance =
    clearanceEnabled && canSeeSection(workspace, "clearance", access);
  const canSearchWholesale =
    wholesaleEnabled && canSeeSection(workspace, "wholesale", access);
  const canSearchProducts = canSearchClearance || canSearchWholesale;
  const canSearchOrders = canSeeSection(workspace, "orders", access);
  const canSearchMerchants =
    workspace === "platform" && canSeeSection("platform", "merchants", access);
  const hasAnySearchDomain =
    canSearchProducts || canSearchOrders || canSearchMerchants;

  const placeholder = useMemo(() => {
    const labels: string[] = [];
    if (canSearchProducts) labels.push("商品");
    if (canSearchOrders) {
      labels.push("订单");
      if (workspace === "merchant") labels.push("收货人");
    }
    if (canSearchMerchants) labels.push("商家");
    return formatDomainPlaceholder(labels);
  }, [workspace, canSearchProducts, canSearchOrders, canSearchMerchants]);

  const jumpTargets = useMemo<
    Array<{ target: PlatformSection; label: string }>
  >(() => {
    const list: Array<{ target: PlatformSection; label: string }> = [];
    if (canSearchProducts) {
      if (workspace === "merchant") {
        if (canSearchWholesale && canSearchClearance) {
          list.push({ target: "products", label: "批发商品列表" });
          list.push({ target: "clearance", label: "清仓批次列表" });
        } else if (canSearchWholesale) {
          list.push({ target: "products", label: "批发商品列表" });
        } else {
          list.push({ target: "clearance", label: "清仓批次列表" });
        }
      } else {
        const target: PlatformSection =
          canSearchClearance && canSearchWholesale
            ? "products"
            : canSearchClearance
              ? "clearance"
              : "wholesale";
        list.push({ target, label: "商品列表" });
      }
    }
    if (canSearchOrders) {
      list.push({ target: "orders", label: "订单列表" });
    }
    if (canSearchMerchants) {
      list.push({ target: "merchants", label: "商家列表" });
    }
    return list;
  }, [
    workspace,
    canSearchProducts,
    canSearchClearance,
    canSearchWholesale,
    canSearchOrders,
    canSearchMerchants,
  ]);

  useEffect(() => {
    if (!hasAnySearchDomain) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "/" && hasActiveModalOverlay()) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        if (hasActiveModalOverlay()) return;
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setFocused(true);
        return;
      }
      if (
        event.key === "/" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isEditableElement(event.target)
      ) {
        event.preventDefault();
        inputRef.current?.focus();
        setFocused(true);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (
        wrapRef.current &&
        event.target instanceof Node &&
        !wrapRef.current.contains(event.target)
      ) {
        setFocused(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [hasAnySearchDomain]);

  useEffect(() => {
    const keyword = q.trim();
    if (!focused || !keyword || !canSearchProducts || !onSearchRemoteProducts) {
      setRemoteState({ query: "", items: [] });
      setRemoteSearching(false);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    // 同步清空上一关键词的远端命中并置位检索态，彻底消除 200ms 防抖窗口内陈旧命中闪现与回车误跳竞态
    setRemoteState({ query: "", items: [] });
    setRemoteSearching(true);
    const timer = window.setTimeout(() => {
      const scene: MarketScene | undefined =
        canSearchClearance && !canSearchWholesale
          ? "CLEARANCE"
          : !canSearchClearance && canSearchWholesale
            ? "WHOLESALE"
            : undefined;
      void onSearchRemoteProducts(keyword, { scene, signal: controller.signal })
        .then((items) => {
          if (cancelled) return;
          setRemoteState({ query: keyword, items });
        })
        .catch((cause) => {
          if (
            cancelled ||
            (cause instanceof DOMException && cause.name === "AbortError")
          ) {
            return;
          }
          setRemoteState({ query: keyword, items: [] });
        })
        .finally(() => {
          if (!cancelled) setRemoteSearching(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    q,
    focused,
    canSearchProducts,
    canSearchClearance,
    canSearchWholesale,
    onSearchRemoteProducts,
  ]);

  const hits = useMemo(() => {
    const trimmed = q.trim();
    const keyword = trimmed.toLowerCase();
    if (!keyword) return [] as SearchHit[];
    const result: SearchHit[] = [];
    const seenProductIds = new Set<string>();

    if (canSearchProducts) {
      for (const p of products) {
        if (p.mode === "clearance" && !canSearchClearance) continue;
        if (p.mode !== "clearance" && !canSearchWholesale) continue;
        const humanCategory = formatCategory(p.category, categoryLabels);
        const hay = `${p.title} ${p.skuCode ?? ""} ${humanCategory} ${p.merchantName}`.toLowerCase();
        if (hay.includes(keyword)) {
          const target: PlatformSection =
            workspace === "merchant"
              ? p.mode === "clearance"
                ? "clearance"
                : "products"
              : canSearchClearance && canSearchWholesale
                ? "products"
                : p.mode === "clearance"
                  ? "clearance"
                  : "wholesale";
          seenProductIds.add(p.id);
          if (p.listingId) seenProductIds.add(p.listingId);
          result.push({
            key: `p-${p.id}`,
            entityId: p.listingId ?? p.id,
            kind: "商品",
            title: p.title,
            sub: `${p.merchantName} · ${humanCategory} · ${money(p.price)}`,
            target,
            filterKeyword: p.title,
          });
          if (result.length >= 4) break;
        }
      }
      if (
        result.length < 4 &&
        remoteState.query === trimmed &&
        remoteState.items.length > 0
      ) {
        for (const item of remoteState.items) {
          const isClearance = item.mode === "clearance";
          if (isClearance && !canSearchClearance) continue;
          if (!isClearance && !canSearchWholesale) continue;
          if (seenProductIds.has(item.id)) continue;
          seenProductIds.add(item.id);
          const target: PlatformSection =
            workspace === "merchant"
              ? isClearance
                ? "clearance"
                : "products"
              : canSearchClearance && canSearchWholesale
                ? "products"
                : isClearance
                  ? "clearance"
                  : "wholesale";
          result.push({
            key: `p-remote-${item.id}`,
            entityId: item.id,
            kind: "商品",
            title: item.title,
            sub: `${item.merchantName || "在售商家"} · ${formatCategory(item.category, categoryLabels)} · ${money(item.price)}`,
            target,
            filterKeyword: item.title,
          });
          if (result.length >= 4) break;
        }
      }
    }

    if (canSearchOrders) {
      const orderNeedle = keyword.replace(/^#/, "");
      for (const o of orders) {
        if (workspace === "merchant") {
          if (!isOrderPaidActive(o)) continue;
          if (
            Array.isArray(o.lines) &&
            o.lines.length > 0 &&
            !o.lines.some((line) => line.fulfillmentMode !== "SUPPLIER_DROPSHIP")
          ) {
            continue;
          }
        }
        const hay = `${o.id} ${shortCode(o.id)} ${o.buyer} ${o.deliveryInfo?.receiver ?? ""} ${o.deliveryInfo?.phone ?? ""} ${o.item} ${o.merchant}`.toLowerCase();
        if (orderNeedle && hay.includes(orderNeedle)) {
          result.push({
            key: `o-${o.id}`,
            entityId: o.id,
            kind: "订单",
            title: `${shortId(o.id)} · ${o.item}`,
            sub: `${o.buyer} · ${money(o.amount)} · ${o.status}`,
            target: "orders",
            filterKeyword: o.id,
          });
          if (result.length >= 7) break;
        }
      }
    }

    if (canSearchMerchants) {
      for (const m of merchants) {
        const humanCategories = formatCategories(
          m.category,
          " · ",
          categoryLabels,
        );
        const hay = `${m.name} ${m.id} ${humanCategories} ${m.servicePhone ?? ""}`.toLowerCase();
        if (hay.includes(keyword)) {
          result.push({
            key: `m-${m.id}`,
            entityId: m.id,
            kind: "商家",
            title: m.name,
            sub: `${humanCategories} · ${m.products} 款商品`,
            target: "merchants",
            filterKeyword: m.name,
          });
          if (result.length >= 9) break;
        }
      }
    }

    return result.slice(0, 8);
  }, [
    q,
    workspace,
    canSearchProducts,
    canSearchClearance,
    canSearchWholesale,
    canSearchOrders,
    canSearchMerchants,
    categoryLabels,
    products,
    remoteState,
    orders,
    merchants,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [q]);

  if (!hasAnySearchDomain) {
    return null;
  }

  const jumpToList = (target: PlatformSection, keyword: string) => {
    onSelectSearch?.(target, keyword);
    onNavigate(target);
    setQ("");
    setFocused(false);
    inputRef.current?.blur();
  };

  const selectHit = (hit: SearchHit) => {
    jumpToList(hit.target, hit.filterKeyword);
  };

  return (
    <div
      className={`quick-search-wrap relative ${className}`.trim()}
      ref={wrapRef}
    >
      <div
        className={`global-search flex h-8 w-64 items-center gap-2 rounded-lg border px-2.5 text-dense transition sm:w-72 ${
          focused
            ? "is-focused border-brand-merchant bg-surface shadow-sm"
            : "border-line bg-canvas-subtle text-ink-secondary"
        }`}
      >
        <Icon name="search" size={15} />
        <input
          ref={inputRef}
          maxLength={100}
          className="min-w-0 flex-1 border-0 bg-transparent text-dense text-ink-primary outline-none placeholder:text-ink-placeholder"
          value={q}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setQ(e.target.value.slice(0, 100));
            setFocused(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && hits.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev + 1) % hits.length);
            } else if (e.key === "ArrowUp" && hits.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev - 1 + hits.length) % hits.length);
            } else if (e.key === "Enter") {
              if (hits[activeIndex]) {
                e.preventDefault();
                selectHit(hits[activeIndex]);
              } else if (!remoteSearching && q.trim().length > 0) {
                const preferred = resolvePreferredJumpTarget(
                  q.trim(),
                  jumpTargets,
                );
                if (preferred) {
                  e.preventDefault();
                  jumpToList(preferred.target, q.trim());
                }
              }
            } else if (e.key === "Escape") {
              setQ("");
              setFocused(false);
              inputRef.current?.blur();
            }
          }}
          placeholder={placeholder}
          aria-label="全局快捷搜索"
        />
        {!q && !focused && (
          <kbd className="search-kbd rounded border border-line bg-surface px-1.5 py-0.5 font-sans text-2xs text-ink-muted">
            Ctrl K
          </kbd>
        )}
        {q && (
          <button
            type="button"
            className="quick-search-clear inline-flex items-center justify-center rounded border-0 bg-transparent p-0.5 text-ink-muted hover:text-ink-primary"
            onClick={() => {
              setQ("");
              inputRef.current?.focus();
            }}
            aria-label="清空搜索"
          >
            <Icon name="close" size={13} />
          </button>
        )}
      </div>
      {focused && q.trim().length > 0 && (
        <div
          className="quick-search-dropdown absolute top-full right-0 left-0 z-50 mt-1.5 overflow-hidden rounded-xl border border-line bg-surface shadow-modal"
          role="listbox"
        >
          {hits.length > 0 ? (
            <>
              {hits.map((hit, idx) => (
                <button
                  type="button"
                  key={hit.key}
                  role="option"
                  aria-selected={idx === activeIndex}
                  className={`quick-search-item flex w-full cursor-pointer items-center gap-2.5 border-0 px-3 py-2 text-left transition ${
                    idx === activeIndex
                      ? "is-highlighted bg-canvas-subtle"
                      : "bg-surface"
                  }`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectHit(hit)}
                >
                  <span className="quick-search-tag shrink-0 rounded bg-canvas-muted px-1.5 py-0.5 text-2xs font-medium text-ink-secondary">
                    {hit.kind}
                  </span>
                  <span className="quick-search-main flex min-w-0 flex-1 flex-col">
                    <b className="truncate text-dense font-semibold text-ink-primary">
                      {hit.title}
                    </b>
                    <small className="truncate text-caption text-ink-muted">
                      {hit.sub}
                    </small>
                  </span>
                  <Icon name="chevron" size={14} />
                </button>
              ))}
              <div className="quick-search-foot flex flex-wrap items-center justify-between gap-1 border-t border-line bg-canvas-subtle px-3 py-1.5 text-2xs text-ink-muted">
                <span>↑↓ 选择 · Enter 直达筛选 · Esc 关闭</span>
                {hasMore && jumpTargets.length > 0 && (
                  <span className="flex flex-wrap items-center gap-1.5">
                    {jumpTargets.map((item) => (
                      <button
                        key={item.target}
                        type="button"
                        className="cursor-pointer border-0 bg-transparent p-0 text-2xs font-medium text-brand-platform hover:underline"
                        onClick={() => jumpToList(item.target, q.trim())}
                      >
                        去{item.label}继续查找
                      </button>
                    ))}
                  </span>
                )}
              </div>
            </>
          ) : remoteSearching ? (
            <div className="quick-search-empty px-3 py-4 text-center text-dense text-ink-muted">
              正在检索匹配记录…
            </div>
          ) : (
            <div className="quick-search-empty space-y-2 px-3 py-3 text-center text-dense text-ink-muted">
              <div>
                {hasMore
                  ? "首屏缓存未命中，可前往列表继续查找"
                  : "未找到匹配项，试试其他关键词"}
              </div>
              {jumpTargets.length > 0 &&
                (hasMore ||
                  (canSearchOrders && ORDER_KEYWORD_HINT_RE.test(q.trim()))) && (
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {jumpTargets.map((item) => (
                      <button
                        key={item.target}
                        type="button"
                        className="cursor-pointer rounded-md border border-line bg-canvas-subtle px-2 py-1 text-caption text-ink-primary transition hover:border-brand-platform-border hover:text-brand-platform"
                        onClick={() => jumpToList(item.target, q.trim())}
                      >
                        在{item.label}查找「{q.trim()}」
                      </button>
                    ))}
                  </div>
                )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
