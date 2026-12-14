import { useEffect, useMemo, useRef, useState } from "react";
import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  canSeeSection,
} from "../../domain/accessControl";
import { isClearanceSceneEnabled } from "../../domain/navigation";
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

function hasActiveModalOverlay(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector('[aria-modal="true"], .ant-drawer-open'),
  );
}

/** 全局快捷搜索命中项结构 */
export interface SearchHit {
  key: string;
  kind: "商品" | "订单" | "商家";
  title: string;
  sub: string;
  target: PlatformSection;
  filterKeyword: string;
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

/** 顶部全局快捷搜索框（支持 Ctrl/Cmd+K 与 `/` 唤起、键盘上下选择直达筛选） */
export function QuickSearchBar({
  workspace,
  access = ANONYMOUS_ACCESS,
  enabledScenes,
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
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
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
  }, []);

  const clearanceEnabled = isClearanceSceneEnabled(enabledScenes);

  const hits = useMemo(() => {
    const keyword = q.trim().toLowerCase();
    if (!keyword) return [] as SearchHit[];
    const result: SearchHit[] = [];

    const canSeeProductsSection = canSeeSection(workspace, "products", access);
    const canSeeClearanceSection =
      workspace === "merchant"
        ? canSeeSection("merchant", "clearance", access)
        : canSeeProductsSection;

    if (canSeeProductsSection || canSeeClearanceSection) {
      for (const p of products) {
        if (!clearanceEnabled && p.mode === "clearance") continue;
        if (workspace === "merchant") {
          if (p.mode === "clearance" && !canSeeClearanceSection) continue;
          if (p.mode !== "clearance" && !canSeeProductsSection) continue;
        } else if (!canSeeProductsSection) {
          continue;
        }
        const hay = `${p.title} ${p.skuCode ?? ""} ${formatCategory(p.category)} ${p.merchantName}`.toLowerCase();
        if (hay.includes(keyword)) {
          const target: PlatformSection =
            workspace === "merchant"
              ? p.mode === "clearance"
                ? "clearance"
                : "products"
              : "products";
          result.push({
            key: `p-${p.id}`,
            kind: "商品",
            title: p.title,
            sub: `${p.merchantName} · ${formatCategory(p.category)} · ${money(p.price)}`,
            target,
            filterKeyword: p.title,
          });
          if (result.length >= 4) break;
        }
      }
    }

    if (canSeeSection(workspace, "orders", access)) {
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
        const hay = `${o.id} ${shortCode(o.id)} ${o.buyer} ${o.item} ${o.merchant}`.toLowerCase();
        if (hay.includes(keyword)) {
          result.push({
            key: `o-${o.id}`,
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

    if (workspace === "platform" && canSeeSection("platform", "merchants", access)) {
      for (const m of merchants) {
        const hay = `${m.name} ${m.id} ${formatCategories(m.category)} ${m.servicePhone ?? ""}`.toLowerCase();
        if (hay.includes(keyword)) {
          result.push({
            key: `m-${m.id}`,
            kind: "商家",
            title: m.name,
            sub: `${formatCategories(m.category)} · ${m.products} 款商品`,
            target: "merchants",
            filterKeyword: m.name,
          });
          if (result.length >= 9) break;
        }
      }
    }

    return result.slice(0, 8);
  }, [q, workspace, access, clearanceEnabled, products, orders, merchants]);

  useEffect(() => {
    setActiveIndex(0);
  }, [q]);

  const selectHit = (hit: SearchHit) => {
    onSelectSearch?.(hit.target, hit.filterKeyword);
    onNavigate(hit.target);
    setQ("");
    setFocused(false);
    inputRef.current?.blur();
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
            } else if (e.key === "Enter" && hits[activeIndex]) {
              e.preventDefault();
              selectHit(hits[activeIndex]);
            } else if (e.key === "Escape") {
              setQ("");
              setFocused(false);
              inputRef.current?.blur();
            }
          }}
          placeholder={
            workspace === "platform"
              ? "搜索商品、订单或商家…"
              : "搜索商品、订单或收货人…"
          }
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
              <div className="quick-search-foot border-t border-line bg-canvas-subtle px-3 py-1.5 text-2xs text-ink-muted">
                <span>↑↓ 选择 · Enter 直达筛选 · Esc 关闭</span>
              </div>
            </>
          ) : (
            <div className="quick-search-empty px-3 py-4 text-center text-dense text-ink-muted">
              未找到匹配项，试试其他关键词
            </div>
          )}
        </div>
      )}
    </div>
  );
}
