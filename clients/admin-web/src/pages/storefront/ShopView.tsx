import { useEffect, useMemo, useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { ChevronLeft, FileText, MapPin, Phone, Search, X } from "lucide-react";
import {
  flattenCatalogPages,
  useStorefrontCatalogQuery,
  useStorefrontShopQuery,
} from "../../queries/storefrontQueries";
import type { CategoryOption } from "../../types";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  SEARCH_KEYWORD_MAX_LENGTH,
  computeSceneCounts,
  filterCatalogItemsExcludingScene,
  isSceneEnabled,
  sortCatalogItems,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import { ProductCardGrid, buildMultiSkuSpuSet } from "./CatalogGrid";
import {
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_CONTAINER,
  SF_STATE_BOX,
  SellerBadge,
} from "./StorefrontPrimitives";
import { ProductGridSkeleton } from "./StorefrontWidgets";
import { shopLogoUrl, translateStorefrontError } from "./storefrontApi";
import {
  categoryNameOf,
  formatTaxPolicyDisclosure,
  sortPickupPoints,
} from "./storefrontFormat";
import type {
  CatalogItem,
  StorefrontScene,
  StorefrontSort,
} from "./storefrontTypes";

export function ShopView({
  merchantId,
  categories,
  categoriesLoaded = false,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  favoriteIds,
  onToggleFavorite,
  onBackToMarket,
  onSelectProduct,
  onQuickAddToCart,
}: {
  merchantId: string;
  categories: CategoryOption[];
  categoriesLoaded?: boolean;
  capabilities?: StorefrontCapabilities;
  favoriteIds?: Set<string>;
  onToggleFavorite?: (item: CatalogItem) => void;
  onBackToMarket: () => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onQuickAddToCart?: (item: CatalogItem) => Promise<void>;
}) {
  const shopQueryResult = useStorefrontShopQuery(merchantId);
  const catalogQueryResult = useStorefrontCatalogQuery({ merchantId });

  const [scene, setScene] = useState<StorefrontScene>("ALL");
  const [shopCategory, setShopCategory] = useState("ALL");
  const [sortBy, setSortBy] = useState<StorefrontSort>("RECOMMENDED");
  const [shopQuery, setShopQuery] = useState("");
  const [failedLogoKey, setFailedLogoKey] = useState("");

  useEffect(() => {
    setScene("ALL");
    setShopCategory("ALL");
    setSortBy("RECOMMENDED");
    setShopQuery("");
    setFailedLogoKey("");
  }, [merchantId]);

  useEffect(() => {
    if (scene !== "ALL" && !isSceneEnabled(scene, capabilities)) {
      setScene("ALL");
    }
  }, [capabilities, scene]);

  const shop = shopQueryResult.data ?? null;
  const items = useMemo(
    () => flattenCatalogPages(catalogQueryResult.data),
    [catalogQueryResult.data],
  );
  const loading = shopQueryResult.isPending || catalogQueryResult.isPending;
  const catalogPageError =
    catalogQueryResult.error && !catalogQueryResult.isFetchNextPageError
      ? catalogQueryResult.error
      : null;
  const rawError = shopQueryResult.error ?? catalogPageError;
  const error = rawError
    ? translateStorefrontError(rawError, "店铺信息暂时未能读取")
    : "";
  const catalogLoadMoreError = catalogQueryResult.isFetchNextPageError
    ? translateStorefrontError(catalogQueryResult.error, "更多本店商品加载失败")
    : "";

  const hasCategoryDict = categoriesLoaded || categories.length > 0;
  const enabledCategoryCodes = useMemo(
    () =>
      new Set(
        categories
          .filter((cat) => cat.enabled !== false)
          .map((cat) => cat.code),
      ),
    [categories],
  );
  const itemCategoryCodes = useMemo(
    () => new Set(items.map((item) => item.category).filter(Boolean)),
    [items],
  );

  const visibleShopHeaderCategories = useMemo(
    () =>
      (shop?.categories ?? []).filter(
        (code) =>
          Boolean(code) &&
          (!hasCategoryDict ||
            enabledCategoryCodes.has(code) ||
            itemCategoryCodes.has(code)),
      ),
    [enabledCategoryCodes, hasCategoryDict, itemCategoryCodes, shop?.categories],
  );

  const shopCategoryCodes = useMemo(() => {
    const codes = new Set<string>(visibleShopHeaderCategories);
    for (const item of items) {
      if (item.category) codes.add(item.category);
    }
    return Array.from(codes);
  }, [items, visibleShopHeaderCategories]);

  useEffect(() => {
    if (shopCategory !== "ALL" && !shopCategoryCodes.includes(shopCategory)) {
      setShopCategory("ALL");
    }
  }, [shopCategory, shopCategoryCodes]);

  const multiSkuKeys = useMemo(() => buildMultiSkuSpuSet(items), [items]);

  const preSceneItems = useMemo(
    () =>
      filterCatalogItemsExcludingScene(items, {
        selectedCategory: shopCategory,
        appliedKeyword: shopQuery,
      }),
    [items, shopCategory, shopQuery],
  );

  const shopSceneCounts = useMemo(
    () => computeSceneCounts(preSceneItems),
    [preSceneItems],
  );

  const filtered = useMemo(() => {
    const matched =
      scene === "ALL"
        ? preSceneItems
        : preSceneItems.filter((item) => item.scene === scene);
    return sortCatalogItems(matched, sortBy);
  }, [preSceneItems, scene, sortBy]);

  const pickupPoints = useMemo(
    () => sortPickupPoints(shop?.pickupPoints),
    [shop?.pickupPoints],
  );
  const taxPolicyDisclosure = useMemo(
    () =>
      shop
        ? formatTaxPolicyDisclosure(shop.taxPolicy, shop.sellerType)
        : null,
    [shop],
  );
  const logoCandidate = shop?.logoUrl ?? shop?.publicUrl ?? shop?.logoRef ?? "";
  const currentLogoKey = logoCandidate
    ? `${shop?.merchantId ?? merchantId}::${logoCandidate}`
    : "";
  const logoFailed = Boolean(currentLogoKey && failedLogoKey === currentLogoKey);

  return (
    <div className={`${SF_CONTAINER} space-y-4 pt-3 pb-10`}>
      <div
        className="sticky z-20 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface/95 px-4 py-2.5 backdrop-blur-xs"
        style={{ top: "var(--sf-header-height, 0px)" }}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1 text-console font-semibold text-ink-storefront hover:text-brand-storefront"
          onClick={onBackToMarket}
        >
          <ChevronLeft size={18} />
          返回商品列表
        </button>
      </div>

      {loading ? (
        <ProductGridSkeleton count={10} />
      ) : error || !shop ? (
        <div className={`${SF_STATE_BOX} border-red-200`} role="alert">
          <h3 className="text-base font-bold text-ink-storefront">
            未能打开该店铺
          </h3>
          <p className="text-console text-ink-muted">
            {error || "店铺可能已暂停营业"}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
            {(shopQueryResult.isError || catalogQueryResult.isError) && (
              <button
                type="button"
                className={SF_BTN_PRIMARY}
                onClick={() => {
                  const retries: Array<Promise<unknown>> = [];
                  if (shopQueryResult.isError) {
                    retries.push(shopQueryResult.refetch());
                  }
                  if (catalogQueryResult.isError) {
                    retries.push(catalogQueryResult.refetch());
                  }
                  void Promise.all(retries);
                }}
              >
                重新加载
              </button>
            )}
            <button
              type="button"
              className={
                shopQueryResult.isError || catalogQueryResult.isError
                  ? SF_BTN_OUTLINE
                  : SF_BTN_PRIMARY
              }
              onClick={onBackToMarket}
            >
              返回商城首页
            </button>
          </div>
        </div>
      ) : (
        <>
          <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-card">
            <div className="flex flex-wrap items-start gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-brand-storefront-border bg-brand-storefront-soft text-2xl font-extrabold text-brand-storefront">
                {logoCandidate && !logoFailed ? (
                  <img
                    src={shopLogoUrl(shop.merchantId, logoCandidate)}
                    alt={shop.shopName}
                    className="h-full w-full object-cover"
                    onError={() => setFailedLogoKey(currentLogoKey)}
                  />
                ) : (
                  (shop.shopName || "店").slice(0, 1)
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="m-0 text-xl font-extrabold text-ink-storefront">
                    {shop.shopName}
                  </h1>
                  <SellerBadge sellerType={shop.sellerType} />
                </div>
                {shop.intro && (
                  <p className="text-console text-ink-secondary">
                    {shop.intro}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2 text-dense">
                  {shop.legalName && (
                    <span className="rounded-md border border-line bg-canvas-subtle px-2.5 py-0.5 text-ink-secondary">
                      企业：{shop.legalName}
                    </span>
                  )}
                  {visibleShopHeaderCategories.map((code) => (
                    <span
                      key={code}
                      className="rounded-md border border-line bg-canvas-subtle px-2.5 py-0.5 text-ink-secondary"
                    >
                      {categoryNameOf(code, categories)}
                    </span>
                  ))}
                  {shop.servicePhone && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 font-medium text-brand-storefront">
                      <Phone size={13} />
                      服务热线：{shop.servicePhone}
                    </span>
                  )}
                </div>
                {taxPolicyDisclosure && (
                  <div
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-canvas-subtle px-3 py-2 text-dense"
                    data-testid="shop-tax-policy-disclosure"
                  >
                    <FileText
                      size={14}
                      className={
                        taxPolicyDisclosure.supportsOnlineInvoicing
                          ? "shrink-0 text-status-success-emerald"
                          : "shrink-0 text-ink-muted"
                      }
                    />
                    <span
                      className={`rounded px-2 py-0.5 text-caption font-semibold ${
                        taxPolicyDisclosure.supportsOnlineInvoicing
                          ? "bg-status-success-soft text-status-success-ink"
                          : "bg-canvas-muted text-ink-secondary"
                      }`}
                    >
                      {taxPolicyDisclosure.badgeText}
                    </span>
                    <span className="text-ink-secondary">
                      {taxPolicyDisclosure.summaryText}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {pickupPoints.length > 0 ? (
              <div className="space-y-2.5 rounded-xl border border-line bg-canvas-subtle p-4">
                <div className="flex items-center gap-1.5 text-console font-bold text-ink-storefront">
                  <MapPin size={16} className="text-brand-storefront" />
                  <strong>自提门店（{pickupPoints.length} 家）</strong>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {pickupPoints.map((pt) => (
                    <div
                      key={pt.id}
                      className="space-y-1 rounded-xl border border-line bg-surface p-3"
                    >
                      <b className="block text-console font-semibold text-ink-storefront">
                        {pt.name}
                      </b>
                      <p className="text-dense text-ink-secondary">
                        {pt.address}
                      </p>
                      <small className="block text-caption text-ink-muted">
                        {pt.businessHours
                          ? `营业 ${pt.businessHours}`
                          : "支持预约自提"}
                        {pt.contactPhone ? ` · ${pt.contactPhone}` : ""}
                      </small>
                    </div>
                  ))}
                </div>
              </div>
            ) : shop.pickupAddress ? (
              <div className="flex items-center gap-2 rounded-xl border border-line bg-canvas-subtle px-4 py-2.5 text-dense text-ink-secondary">
                <MapPin size={15} className="shrink-0 text-brand-storefront" />
                <span>自提地址：{shop.pickupAddress}</span>
              </div>
            ) : null}
          </section>

          <section className="space-y-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Tabs.Root
                value={scene}
                onValueChange={(val) => {
                  if (
                    val === "ALL" ||
                    val === "WHOLESALE" ||
                    val === "CLEARANCE"
                  ) {
                    setScene(val);
                  }
                }}
              >
                <Tabs.List
                  aria-label="本店频道筛选"
                  className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-canvas-storefront p-1"
                >
                  <Tabs.Tab
                    value="ALL"
                    className={`inline-flex h-8 items-center gap-1 rounded-lg px-3 text-dense font-semibold transition-colors ${
                      scene === "ALL"
                        ? "bg-brand-storefront text-white shadow-xs"
                        : "text-ink-secondary hover:text-ink-storefront"
                    }`}
                  >
                    全部在售{" "}
                    <em className="text-caption not-italic opacity-85">
                      {shopSceneCounts.all}
                    </em>
                  </Tabs.Tab>
                  {capabilities.wholesaleEnabled && (
                    <Tabs.Tab
                      value="WHOLESALE"
                      className={`inline-flex h-8 items-center gap-1 rounded-lg px-3 text-dense font-semibold transition-colors ${
                        scene === "WHOLESALE"
                          ? "bg-brand-storefront text-white shadow-xs"
                          : "text-ink-secondary hover:text-ink-storefront"
                      }`}
                    >
                      源头批发{" "}
                      <em className="text-caption not-italic opacity-85">
                        {shopSceneCounts.wholesale}
                      </em>
                    </Tabs.Tab>
                  )}
                  {capabilities.clearanceEnabled && (
                    <Tabs.Tab
                      value="CLEARANCE"
                      className={`inline-flex h-8 items-center gap-1 rounded-lg px-3 text-dense font-semibold transition-colors ${
                        scene === "CLEARANCE"
                          ? "bg-brand-storefront text-white shadow-xs"
                          : "text-ink-secondary hover:text-ink-storefront"
                      }`}
                    >
                      企业清仓{" "}
                      <em className="text-caption not-italic opacity-85">
                        {shopSceneCounts.clearance}
                      </em>
                    </Tabs.Tab>
                  )}
                </Tabs.List>
              </Tabs.Root>

              <div className="flex flex-wrap items-center gap-2.5">
                <div
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas-subtle p-1"
                  role="group"
                  aria-label="本店排序"
                >
                  {(
                    [
                      ["RECOMMENDED", "综合"],
                      ["PRICE_ASC", "低价优先"],
                      ["PRICE_DESC", "高价优先"],
                      ["MOQ_ASC", "起批量低"],
                    ] as const
                  ).map(([code, label]) => (
                    <button
                      key={code}
                      type="button"
                      className={`h-7 rounded-md px-2.5 text-dense font-medium transition-colors ${
                        sortBy === code
                          ? "bg-surface font-semibold text-brand-storefront shadow-xs"
                          : "text-ink-secondary hover:text-ink-storefront"
                      }`}
                      onClick={() => setSortBy(code)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="relative flex items-center">
                  <Search
                    size={15}
                    className="pointer-events-none absolute left-3 text-ink-muted"
                  />
                  <input
                    type="text"
                    maxLength={SEARCH_KEYWORD_MAX_LENGTH}
                    value={shopQuery}
                    onChange={(e) =>
                      setShopQuery(
                        e.target.value.slice(0, SEARCH_KEYWORD_MAX_LENGTH),
                      )
                    }
                    className="h-9 w-48 rounded-lg border border-line-strong bg-surface pr-8 pl-8 text-dense text-ink-storefront outline-none focus:border-brand-storefront focus:ring-2 focus:ring-brand-storefront/15"
                    placeholder="搜本店商品…"
                  />
                  {shopQuery && (
                    <button
                      type="button"
                      className="absolute right-2 inline-flex h-5 w-5 items-center justify-center rounded-full text-ink-muted hover:bg-canvas-storefront hover:text-ink-storefront"
                      onClick={() => setShopQuery("")}
                      aria-label="清空店内搜索"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {shopCategoryCodes.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-dense font-medium text-ink-muted">
                    店内分类：
                  </span>
                  <button
                    type="button"
                    className={`rounded-full px-3 py-1 text-dense font-medium transition-colors ${
                      shopCategory === "ALL"
                        ? "bg-brand-storefront-soft font-semibold text-brand-storefront"
                        : "text-ink-secondary hover:bg-canvas-storefront"
                    }`}
                    onClick={() => setShopCategory("ALL")}
                  >
                    全部
                  </button>
                  {shopCategoryCodes.map((code) => (
                    <button
                      key={code}
                      type="button"
                      className={`rounded-full px-3 py-1 text-dense font-medium transition-colors ${
                        shopCategory === code
                          ? "bg-brand-storefront-soft font-semibold text-brand-storefront"
                          : "text-ink-secondary hover:bg-canvas-storefront"
                      }`}
                      onClick={() => setShopCategory(code)}
                    >
                      {categoryNameOf(code, categories)}
                    </button>
                  ))}
                </div>
                <span className="text-dense text-ink-muted">
                  共 {filtered.length} 款
                </span>
              </div>
            )}
          </section>

          {filtered.length === 0 && !catalogQueryResult.hasNextPage ? (
            <div className={SF_STATE_BOX}>
              <h3 className="text-base font-bold text-ink-storefront">
                当前筛选下暂无本店在售商品
              </h3>
              <p className="text-console text-ink-muted">
                可切换“全部在售”或清空关键词查看本店其他货源
              </p>
              <button
                type="button"
                className={SF_BTN_OUTLINE}
                onClick={() => {
                  setScene("ALL");
                  setShopCategory("ALL");
                  setShopQuery("");
                }}
              >
                查看本店全部商品
              </button>
            </div>
          ) : (
            <>
              {filtered.length > 0 ? (
                <ProductCardGrid
                  items={filtered}
                  multiSkuKeys={multiSkuKeys}
                  favoriteIds={favoriteIds}
                  onSelectProduct={onSelectProduct}
                  onQuickAddToCart={onQuickAddToCart}
                  onToggleFavorite={onToggleFavorite}
                />
              ) : (
                <div className={SF_STATE_BOX}>
                  <h3 className="text-base font-bold text-ink-storefront">
                    当前已加载商品中暂无匹配结果
                  </h3>
                  <p className="text-console text-ink-muted">
                    可继续加载更多本店商品，或清空筛选查看全部
                  </p>
                  <button
                    type="button"
                    className={SF_BTN_OUTLINE}
                    onClick={() => {
                      setScene("ALL");
                      setShopCategory("ALL");
                      setShopQuery("");
                    }}
                  >
                    查看本店全部商品
                  </button>
                </div>
              )}
              {(catalogQueryResult.hasNextPage || catalogLoadMoreError) && (
                <div className="flex flex-col items-center gap-2 pt-2">
                  {catalogLoadMoreError && (
                    <p className="text-dense text-status-danger" role="alert">
                      {catalogLoadMoreError}
                    </p>
                  )}
                  <button
                    type="button"
                    data-testid="shop-load-more-btn"
                    className={SF_BTN_OUTLINE}
                    disabled={catalogQueryResult.isFetchingNextPage}
                    onClick={() => {
                      if (!catalogQueryResult.isFetchingNextPage) {
                        void catalogQueryResult.fetchNextPage();
                      }
                    }}
                  >
                    {catalogQueryResult.isFetchingNextPage
                      ? "加载中…"
                      : catalogLoadMoreError
                        ? "重试加载更多"
                        : "加载更多"}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
