import { useEffect, useMemo, useRef, useState } from "react";
import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  canSeeSection,
} from "../../domain/accessControl";
import type { Merchant, Order, PlatformSection, Product } from "../../types";
import {
  formatCategories,
  formatCategory,
  money,
  shortCode,
  shortId,
} from "../../utils/format";
import { hasOpenOverlay } from "../overlayStack";
import { Icon } from "../primitives";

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
  products = [],
  orders = [],
  merchants = [],
  onNavigate,
  onSelectSearch,
  className = "",
}: {
  workspace: "platform" | "merchant";
  access?: AccessContext;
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
      if (event.key === "/" && hasOpenOverlay()) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        if (hasOpenOverlay()) return;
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

  const hits = useMemo(() => {
    const keyword = q.trim().toLowerCase();
    if (!keyword) return [] as SearchHit[];
    const result: SearchHit[] = [];

    if (canSeeSection(workspace, "products", access)) {
      for (const p of products) {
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
  }, [q, workspace, access, products, orders, merchants]);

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
    <div className={`quick-search-wrap ${className}`.trim()} ref={wrapRef}>
      <div className={`global-search ${focused ? "is-focused" : ""}`}>
        <Icon name="search" size={15} />
        <input
          ref={inputRef}
          value={q}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setQ(e.target.value);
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
        {!q && !focused && <kbd className="search-kbd">Ctrl K</kbd>}
        {q && (
          <button
            type="button"
            className="quick-search-clear"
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
        <div className="quick-search-dropdown" role="listbox">
          {hits.length > 0 ? (
            <>
              {hits.map((hit, idx) => (
                <button
                  type="button"
                  key={hit.key}
                  role="option"
                  aria-selected={idx === activeIndex}
                  className={`quick-search-item ${idx === activeIndex ? "is-highlighted" : ""}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectHit(hit)}
                >
                  <span className="quick-search-tag">{hit.kind}</span>
                  <span className="quick-search-main">
                    <b>{hit.title}</b>
                    <small>{hit.sub}</small>
                  </span>
                  <Icon name="chevron" size={14} />
                </button>
              ))}
              <div className="quick-search-foot">
                <span>↑↓ 选择 · Enter 直达筛选 · Esc 关闭</span>
              </div>
            </>
          ) : (
            <div className="quick-search-empty">未找到匹配项，试试其他关键词</div>
          )}
        </div>
      )}
    </div>
  );
}
