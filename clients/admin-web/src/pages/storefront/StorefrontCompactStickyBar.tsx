import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Camera,
  ChevronDown,
  Clock,
  FileText,
  Handshake,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from "lucide-react";
import {
  SEARCH_KEYWORD_MAX_LENGTH,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import { SF_CONTAINER } from "./StorefrontPrimitives";
import type { BuyerCenterTab, StorefrontScene } from "./storefrontTypes";

export interface StorefrontCompactStickyBarProps {
  visible: boolean;
  capabilities: StorefrontCapabilities;
  scene: StorefrontScene;
  sceneTabs: Array<[StorefrontScene, string]>;
  keyword: string;
  placeholder: string;
  cartCount: number;
  searchHistory: string[];
  onSceneChange: (scene: StorefrontScene) => void;
  onKeywordChange: (val: string) => void;
  onClearKeyword: () => void;
  onSearchSubmit: (e: FormEvent) => void;
  onPickKeyword: (kw: string) => void;
  onRemoveHistoryItem: (term: string) => void;
  onClearHistory: () => void;
  onOpenImageSearch: () => void;
  onGoHome: () => void;
  onOpenCart: () => void;
  onOpenBuyerCenter: (tab: BuyerCenterTab) => void;
}

export const StorefrontCompactStickyBar = forwardRef<
  HTMLDivElement,
  StorefrontCompactStickyBarProps
>(function StorefrontCompactStickyBar(
  {
    visible,
    capabilities,
    scene,
    sceneTabs,
    keyword,
    placeholder,
    cartCount,
    searchHistory,
    onSceneChange,
    onKeywordChange,
    onClearKeyword,
    onSearchSubmit,
    onPickKeyword,
    onRemoveHistoryItem,
    onClearHistory,
    onOpenImageSearch,
    onGoHome,
    onOpenCart,
    onOpenBuyerCenter,
  },
  ref,
) {
  const [sceneMenuOpen, setSceneMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const activeSceneLabel =
    sceneTabs.find(([code]) => code === scene)?.[1] ?? "全部货源";
  const hasMultipleScenes = sceneTabs.length > 1;

  useEffect(() => {
    if (!visible) {
      setSceneMenuOpen(false);
      setHistoryOpen(false);
    }
  }, [visible]);

  useEffect(() => {
    if (!sceneMenuOpen && !historyOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        searchWrapRef.current &&
        !searchWrapRef.current.contains(event.target as Node)
      ) {
        setSceneMenuOpen(false);
        setHistoryOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSceneMenuOpen(false);
        setHistoryOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [sceneMenuOpen, historyOpen]);

  return (
    <div
      ref={ref}
      role="region"
      aria-label="吸顶快捷导航栏"
      aria-hidden={!visible}
      inert={!visible}
      data-testid="storefront-compact-sticky-bar"
      data-visible={visible ? "true" : "false"}
      style={{
        transition:
          "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease",
      }}
      className={`fixed top-0 right-0 left-0 z-40 h-[60px] border-b border-slate-900/[0.06] bg-white/95 backdrop-blur-[12px] shadow-[0_4px_16px_rgba(15,23,42,0.06)] ${
        visible
          ? "pointer-events-auto translate-y-0 opacity-100"
          : "pointer-events-none -translate-y-full opacity-0"
      }`}
    >
      <div
        className={`${SF_CONTAINER} flex h-full items-center justify-between gap-3 sm:gap-4`}
      >
        {/* 左侧：反相紧凑 Logo（橙底白字圆角方标「易」+ 橙色粗体「易富路」） */}
        <button
          type="button"
          className="flex shrink-0 items-center gap-2 text-left transition-opacity hover:opacity-90"
          onClick={onGoHome}
          aria-label="返回易富路商城首页"
        >
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#ff6a00] to-[#ff5000] text-[16px] font-black text-white shadow-[0_2px_8px_rgba(255,80,0,0.26)]">
            易
          </span>
          <strong className="text-[18px] leading-none font-extrabold tracking-tight text-[#ff5000]">
            易富路
          </strong>
        </button>

        {/* 中间：易富路双核搜索框（2px solid #FF5500 橙色描边胶囊框 + 频道切换头 + 搜索 + 以图找货） */}
        <div
          ref={searchWrapRef}
          className="relative min-w-0 flex-1 max-w-[680px]"
        >
          <form
            className="flex h-10 items-center gap-1 rounded-full border-2 border-[#FF5500] bg-white pr-1 pl-1.5 transition-shadow focus-within:shadow-[0_0_0_3px_rgba(255,85,0,0.12)]"
            onSubmit={(e) => {
              setSceneMenuOpen(false);
              setHistoryOpen(false);
              onSearchSubmit(e);
            }}
          >
            {hasMultipleScenes ? (
              <div className="relative shrink-0">
                <button
                  type="button"
                  aria-label="切换搜索频道"
                  aria-haspopup="listbox"
                  aria-expanded={sceneMenuOpen}
                  className="inline-flex h-7.5 items-center gap-1 rounded-full px-2.5 text-dense font-semibold text-ink-storefront transition-colors hover:bg-[#fff4ec] hover:text-[#ff5500]"
                  onClick={() => {
                    setHistoryOpen(false);
                    setSceneMenuOpen((open) => !open);
                  }}
                >
                  <span>{activeSceneLabel}</span>
                  <ChevronDown
                    size={13}
                    className={`text-ink-muted transition-transform duration-150 ${
                      sceneMenuOpen ? "rotate-180 text-[#ff5500]" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {sceneMenuOpen && (
                  <div
                    role="listbox"
                    aria-label="选择搜索频道"
                    className="absolute top-[calc(100%+8px)] left-0 z-50 min-w-[120px] rounded-xl border border-line bg-white p-1 text-dense shadow-lg"
                  >
                    {sceneTabs.map(([code, label]) => {
                      const active = scene === code;
                      return (
                        <button
                          key={code}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left transition-colors ${
                            active
                              ? "bg-[#fff4ec] font-bold text-[#ff5500]"
                              : "font-medium text-ink-secondary hover:bg-canvas-subtle hover:text-[#ff5500]"
                          }`}
                          onClick={() => {
                            onSceneChange(code);
                            setSceneMenuOpen(false);
                          }}
                        >
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <Search
                size={15}
                className="ml-2 shrink-0 text-ink-placeholder"
                aria-hidden="true"
              />
            )}

            {hasMultipleScenes && (
              <span
                aria-hidden="true"
                className="h-4 w-px shrink-0 bg-line"
              />
            )}

            <input
              ref={inputRef}
              type="search"
              maxLength={SEARCH_KEYWORD_MAX_LENGTH}
              value={keyword}
              onFocus={() => {
                setSceneMenuOpen(false);
                setHistoryOpen(true);
              }}
              onChange={(e) => onKeywordChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setHistoryOpen(false);
                  if (keyword) {
                    onClearKeyword();
                  }
                }
              }}
              placeholder={placeholder}
              aria-label="快捷搜索商品关键词"
              className="h-full min-w-0 flex-1 bg-transparent px-2 text-console text-ink-storefront outline-none placeholder:text-ink-placeholder [&::-webkit-search-cancel-button]:hidden"
            />

            {keyword.length > 0 && (
              <button
                type="button"
                aria-label="清空快捷搜索词"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-placeholder transition-colors hover:bg-canvas-muted hover:text-ink-storefront"
                onClick={() => {
                  onClearKeyword();
                  inputRef.current?.focus();
                }}
              >
                <X size={13} />
              </button>
            )}

            <button
              type="submit"
              className="inline-flex h-7.5 shrink-0 items-center gap-1 rounded-full bg-gradient-to-r from-[#ff6a00] to-[#ff5000] px-4 text-dense font-bold text-white shadow-xs transition-opacity hover:opacity-95"
            >
              <Search size={13} aria-hidden="true" />
              搜索
            </button>

            <button
              type="button"
              aria-label="以图找货"
              className="inline-flex h-7.5 shrink-0 items-center gap-1 rounded-full border border-[#ffd2b8] bg-[#fff4ec] px-3 text-dense font-semibold text-[#ff5000] transition-colors hover:border-[#ff8c4d] hover:bg-[#ffe8d9]"
              onClick={() => {
                setSceneMenuOpen(false);
                setHistoryOpen(false);
                onOpenImageSearch();
              }}
            >
              <Camera size={13} aria-hidden="true" />
              <span className="hidden lg:inline">以图找货</span>
            </button>
          </form>

          {historyOpen && searchHistory.length > 0 && (
            <div
              role="region"
              aria-label="吸顶最近搜索历史"
              className="absolute top-[calc(100%+8px)] right-0 left-0 z-50 rounded-2xl border border-line bg-surface p-3 text-ink-storefront shadow-xl"
            >
              <div className="mb-2 flex items-center justify-between text-caption text-ink-muted">
                <span className="inline-flex items-center gap-1 font-medium">
                  <Clock size={12} />
                  最近搜索
                </span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-caption text-ink-muted transition-colors hover:bg-canvas-muted hover:text-status-danger"
                  onClick={onClearHistory}
                >
                  <Trash2 size={11} />
                  清空历史
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {searchHistory.map((item) => (
                  <span
                    key={item}
                    className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas-subtle py-0.5 pr-1.5 pl-2.5 text-dense text-ink-secondary"
                  >
                    <button
                      type="button"
                      className="transition-colors hover:text-brand-storefront"
                      onClick={() => {
                        setHistoryOpen(false);
                        onPickKeyword(item);
                      }}
                    >
                      {item}
                    </button>
                    <button
                      type="button"
                      aria-label={`删除吸顶搜索记录 ${item}`}
                      className="rounded-full p-0.5 text-ink-placeholder hover:bg-canvas-muted hover:text-status-danger"
                      onClick={() => onRemoveHistoryItem(item)}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 右侧：易富路专属 B2B 交易快捷入口（议价看货 / 我的订单 / 进货单胶囊角标） */}
        <nav
          aria-label="吸顶快捷交易入口"
          className="flex shrink-0 items-center gap-1 sm:gap-1.5"
        >
          {capabilities.clearanceEnabled && (
            <button
              type="button"
              className="hidden items-center gap-1 rounded-lg px-2.5 py-1.5 text-dense font-medium text-ink-secondary transition-colors hover:bg-[#fff4ec] hover:text-[#ff5000] md:inline-flex"
              onClick={() => onOpenBuyerCenter("quotes")}
            >
              <Handshake size={15} aria-hidden="true" />
              <span>议价看货</span>
            </button>
          )}

          <button
            type="button"
            className="hidden items-center gap-1 rounded-lg px-2.5 py-1.5 text-dense font-medium text-ink-secondary transition-colors hover:bg-[#fff4ec] hover:text-[#ff5000] sm:inline-flex"
            onClick={() => onOpenBuyerCenter("orders")}
          >
            <FileText size={15} aria-hidden="true" />
            <span>我的订单</span>
          </button>

          <button
            type="button"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#ffc7ad] bg-[#fff4ee] px-3.5 text-dense font-bold text-[#ff5000] transition-colors hover:border-[#ff8c4d] hover:bg-[#ffe8dc]"
            onClick={onOpenCart}
          >
            <ShoppingCart size={15} strokeWidth={2.2} aria-hidden="true" />
            <span>进货单</span>
            {cartCount > 0 && (
              <span
                data-testid="compact-cart-count"
                className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#ff5000] px-1.5 text-[11px] leading-none font-extrabold text-white"
              >
                {cartCount > 99 ? "99+" : cartCount}
              </span>
            )}
          </button>
        </nav>
      </div>
    </div>
  );
});
