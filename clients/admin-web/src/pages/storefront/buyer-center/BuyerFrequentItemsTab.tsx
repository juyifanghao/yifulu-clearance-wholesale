import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Repeat, ShoppingCart } from "lucide-react";
import type { FrequentPurchaseItemResponseDTO } from "../../../generated/contracts";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import { queryKeys } from "../../../queries/queryKeys";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "../app/storefrontCatalogRules";
import {
  IllustrationFallback,
  SF_ALERT_ERROR,
  SF_BTN_GHOST_SM,
  SF_BTN_PRIMARY_SM,
  SF_SPINNER,
  SF_STATE_BOX,
} from "../StorefrontPrimitives";
import {
  mediaUrlOf,
  storefrontApi,
  translateStorefrontError,
} from "../storefrontApi";
import { formatDateTime, formatYuan } from "../storefrontFormat";
import { isFactorySellerEnabled, isSelfOperatedOnly } from "../storefrontTypes";

export function resolveFrequentReorderQty(
  item: Pick<
    FrequentPurchaseItemResponseDTO,
    | "minOrderQty"
    | "purchaseStep"
    | "effectiveMinQty"
    | "mixedWaivable"
    | "available"
  >,
): number {
  const minOrderQty = Math.max(1, item.minOrderQty || 1);
  const purchaseStep = Math.max(1, item.purchaseStep || 1);
  const baseQty =
    typeof item.effectiveMinQty === "number" && item.effectiveMinQty > 0
      ? Math.floor(item.effectiveMinQty)
      : item.mixedWaivable
        ? purchaseStep
        : minOrderQty;
  if (item.available > 0 && baseQty > item.available) {
    return item.available;
  }
  return baseQty;
}

export function formatFrequentReorderButtonLabel(
  item: Pick<
    FrequentPurchaseItemResponseDTO,
    | "minOrderQty"
    | "purchaseStep"
    | "effectiveMinQty"
    | "mixedWaivable"
    | "available"
    | "unit"
  >,
): string {
  const qty = resolveFrequentReorderQty(item);
  const minOrderQty = Math.max(1, item.minOrderQty || 1);
  if (item.mixedWaivable && qty < minOrderQty) {
    return `按${qty}${item.unit}加车（混批凑单）`;
  }
  return `按${qty}${item.unit}起批加车`;
}

interface BuyerFrequentItemsTabProps {
  userId?: string;
  capabilities?: StorefrontCapabilities;
  onOpenProductById: (listingId: string) => void;
  onOpenShop: (merchantId: string) => void;
  onBackToMarket?: () => void;
  onReorder: (
    entries: Array<{ listingId: string; quantity: number }>,
  ) => Promise<void>;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

export function BuyerFrequentItemsTab({
  userId,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  onOpenProductById,
  onOpenShop,
  onBackToMarket,
  onReorder,
  onNotify,
}: BuyerFrequentItemsTabProps) {
  const queryClient = useAppQueryClient();
  const [scene, setScene] = useState<"" | "WHOLESALE" | "CLEARANCE">("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const showSceneFilters =
    capabilities.wholesaleEnabled && capabilities.clearanceEnabled;
  const wholesaleLabel = isFactorySellerEnabled(capabilities)
    ? "源头批发"
    : isSelfOperatedOnly(capabilities)
      ? "自营批发"
      : "精选批发";

  useEffect(() => {
    if (scene === "CLEARANCE" && !capabilities.clearanceEnabled) {
      setScene("");
    } else if (scene === "WHOLESALE" && !capabilities.wholesaleEnabled) {
      setScene("");
    }
  }, [capabilities.clearanceEnabled, capabilities.wholesaleEnabled, scene]);

  const frequentQuery = useQuery(
    {
      queryKey: queryKeys.buyer.resource(userId ?? null, "frequent-items", {
        scene,
      }),
      queryFn: () =>
        storefrontApi.loadFrequentItems({
          scene: scene || undefined,
          limit: 20,
        }),
      retry: false,
    },
    queryClient,
  );

  const items: FrequentPurchaseItemResponseDTO[] =
    frequentQuery.data?.items ?? [];
  const purchasableWholesale = items.filter(
    (item) => item.purchasable && item.scene === "WHOLESALE",
  );

  async function handleReorderOne(item: FrequentPurchaseItemResponseDTO) {
    if (busyId) return;
    setBusyId(item.listingId);
    try {
      const qty = resolveFrequentReorderQty(item);
      await onReorder([{ listingId: item.listingId, quantity: qty }]);
    } catch (cause) {
      onNotify(
        translateStorefrontError(cause, "加入进货车失败，请稍后重试"),
        "warning",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleReorderAll() {
    if (busyId || purchasableWholesale.length === 0) return;
    setBusyId("__ALL__");
    try {
      await onReorder(
        purchasableWholesale.map((item) => ({
          listingId: item.listingId,
          quantity: resolveFrequentReorderQty(item),
        })),
      );
    } catch (cause) {
      onNotify(
        translateStorefrontError(cause, "一键加购失败，请稍后重试"),
        "warning",
      );
    } finally {
      setBusyId(null);
    }
  }

  const filterPillClass = (active: boolean) =>
    `rounded-full px-3 py-1 text-caption font-semibold transition-colors ${
      active
        ? "bg-brand-storefront text-white"
        : "border border-line bg-surface text-ink-secondary hover:border-brand-storefront hover:text-brand-storefront"
    }`;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
        <h2 className="m-0 flex items-center gap-2 text-base font-bold text-ink-storefront">
          <Repeat size={18} className="text-brand-storefront" />
          <span>常购清单与一键补货</span>
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          {showSceneFilters && (
            <>
              <button
                type="button"
                className={filterPillClass(scene === "")}
                onClick={() => setScene("")}
              >
                全部
              </button>
              <button
                type="button"
                className={filterPillClass(scene === "WHOLESALE")}
                onClick={() => setScene("WHOLESALE")}
              >
                {wholesaleLabel}
              </button>
              <button
                type="button"
                className={filterPillClass(scene === "CLEARANCE")}
                onClick={() => setScene("CLEARANCE")}
              >
                企业清仓
              </button>
            </>
          )}
          <button
            type="button"
            className={SF_BTN_GHOST_SM}
            disabled={frequentQuery.isFetching}
            onClick={() => void frequentQuery.refetch()}
          >
            <RefreshCw
              size={14}
              className={frequentQuery.isFetching ? "animate-spin" : ""}
            />
            <span>刷新</span>
          </button>
          {purchasableWholesale.length > 1 && (
            <button
              type="button"
              className={SF_BTN_PRIMARY_SM}
              disabled={busyId !== null}
              onClick={() => void handleReorderAll()}
            >
              <ShoppingCart size={14} />
              <span>
                {busyId === "__ALL__"
                  ? "加入中…"
                  : `一键全加进货车 (${purchasableWholesale.length})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {frequentQuery.error && (
        <div className={SF_ALERT_ERROR} role="alert">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {translateStorefrontError(
                frequentQuery.error,
                "常购清单加载失败，请稍后重试",
              )}
            </span>
            <button
              type="button"
              className={SF_BTN_GHOST_SM}
              disabled={frequentQuery.isFetching}
              onClick={() => void frequentQuery.refetch()}
            >
              重新加载
            </button>
          </div>
        </div>
      )}

      {frequentQuery.isPending ? (
        <div className={SF_STATE_BOX}>
          <div className={SF_SPINNER} />
          <p className="text-console text-ink-muted">正在加载常购清单…</p>
        </div>
      ) : frequentQuery.error && items.length === 0 ? null : items.length ===
        0 ? (
        <div className={SF_STATE_BOX}>
          <h3 className="text-base font-bold text-ink-storefront">
            暂无常购商品
          </h3>
          <p className="max-w-md text-dense text-ink-muted">
            完成采购下单的商品会自动沉淀至常购清单，方便按历史采购价与规格一键复购补货
          </p>
          <button
            type="button"
            className={SF_BTN_PRIMARY_SM}
            onClick={() => {
              if (onBackToMarket) {
                onBackToMarket();
                return;
              }
              if (typeof window !== "undefined") {
                window.location.hash = "#market";
              }
            }}
          >
            去逛商城选品
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {items.map((item) => {
            const thumb =
              item.purchasable && item.image && !failedImages[item.listingId]
                ? mediaUrlOf(item.listingId, item.image)
                : "";
            const canQuickCart = item.purchasable && item.scene === "WHOLESALE";
            return (
              <article
                key={item.listingId}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card"
              >
                <div className="flex gap-3">
                  <button
                    type="button"
                    className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-line bg-canvas-muted p-0"
                    onClick={() => onOpenProductById(item.listingId)}
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={item.title}
                        className="h-full w-full object-cover"
                        onError={() =>
                          setFailedImages((prev) => ({
                            ...prev,
                            [item.listingId]: true,
                          }))
                        }
                      />
                    ) : (
                      <IllustrationFallback title={item.title} compact />
                    )}
                  </button>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-2xs font-bold ${
                          item.scene === "CLEARANCE"
                            ? "bg-red-50 text-red-700"
                            : "bg-orange-50 text-brand-storefront"
                        }`}
                      >
                        {item.scene === "CLEARANCE"
                          ? "企业清仓"
                          : wholesaleLabel}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-2xs font-semibold ${
                          item.purchasable
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-canvas-muted text-ink-muted"
                        }`}
                      >
                        {item.purchasable
                          ? `在售 · 库存 ${item.available}${item.unit}`
                          : "暂不可售"}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="block truncate border-0 bg-transparent p-0 text-left text-console font-bold text-ink-storefront hover:text-brand-storefront"
                      onClick={() => onOpenProductById(item.listingId)}
                    >
                      {item.title}
                    </button>
                    {item.merchantName && (
                      <button
                        type="button"
                        className="block border-0 bg-transparent p-0 text-caption text-ink-muted hover:text-brand-storefront"
                        onClick={() => onOpenShop(item.merchantId)}
                      >
                        {item.merchantName}
                      </button>
                    )}
                    <div className="flex flex-wrap items-baseline gap-2 pt-0.5">
                      <span className="text-base font-extrabold text-brand-storefront">
                        ¥{formatYuan(item.currentPriceCents)}/{item.unit}
                      </span>
                      <span className="text-caption text-ink-muted">
                        上次 ¥{formatYuan(item.lastUnitPriceCents)}
                      </span>
                    </div>
                    <p className="m-0 text-caption text-ink-muted">
                      已购 {item.orderCount} 单 · 共 {item.totalPurchasedQty}
                      {item.unit} · 最近{" "}
                      {formatDateTime(item.lastPurchasedAt)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-line pt-2.5">
                  <button
                    type="button"
                    className={SF_BTN_GHOST_SM}
                    onClick={() => onOpenProductById(item.listingId)}
                  >
                    查看详情
                  </button>
                  {canQuickCart && (
                    <button
                      type="button"
                      className={SF_BTN_PRIMARY_SM}
                      disabled={busyId !== null}
                      onClick={() => void handleReorderOne(item)}
                    >
                      <ShoppingCart size={14} />
                      <span>
                        {busyId === item.listingId
                          ? "加入中…"
                          : formatFrequentReorderButtonLabel(item)}
                      </span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
