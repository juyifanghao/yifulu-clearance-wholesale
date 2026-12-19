import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { Calendar, Gavel } from "lucide-react";
import { QueryErrorBanner } from "../../../components/ui/LayoutPrimitives";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import {
  readListingSnapshotFromCache,
  type CachedListingSnapshot,
} from "../../../queries/storefrontQueries";
import type { QueryErrorInfo } from "../../../utils/queryError";
import {
  IllustrationFallback,
  PriceDisplay,
  ProductPhoto,
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY,
  SF_STATE_BOX,
  SellerBadge,
} from "../StorefrontPrimitives";
import { InlinePopconfirm } from "../StorefrontWidgets";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { formatDateTime, shortDocNo } from "../storefrontFormat";
import { buildBuyerOrderHash } from "../storefrontRouting";
import type {
  BuyerInquirySubTab,
  BuyerQuote,
  CheckoutSelection,
  ShopDetail,
} from "../storefrontTypes";
import type { KeyedActionGate } from "./buyerCenterGuards";
import {
  resolveBuyerAppointmentValidity,
  resolveBuyerQuoteValidity,
  storefrontToneBadgeClass,
  type EnrichedBuyerAppointment,
} from "./buyerCenterModels";

export function BuyerInquiriesTab({
  actionGateRef,
  clearanceEnabled = true,
  initialInquirySubTab,
  quotes,
  appointments,
  shopsById = {},
  listingImages = {},
  listingMeta = {},
  quoteNowMs,
  quotesError,
  appointmentsError,
  hasMoreQuotes = false,
  loadingMoreQuotes = false,
  onLoadMoreQuotes,
  hasMoreAppointments = false,
  loadingMoreAppointments = false,
  onLoadMoreAppointments,
  onSyncQuoteNow,
  onReload,
  onBackToMarket,
  onOpenProductById,
  onCheckoutWithQuote,
  onOpenOrder,
  onDataChanged,
  onNotify,
}: {
  actionGateRef: MutableRefObject<KeyedActionGate>;
  clearanceEnabled?: boolean;
  initialInquirySubTab: BuyerInquirySubTab;
  quotes: BuyerQuote[];
  appointments: EnrichedBuyerAppointment[];
  shopsById?: Record<string, ShopDetail>;
  listingImages?: Record<string, string>;
  listingMeta?: Record<string, CachedListingSnapshot>;
  quoteNowMs: number;
  quotesError: QueryErrorInfo | null;
  appointmentsError: QueryErrorInfo | null;
  hasMoreQuotes?: boolean;
  loadingMoreQuotes?: boolean;
  onLoadMoreQuotes?: () => void;
  hasMoreAppointments?: boolean;
  loadingMoreAppointments?: boolean;
  onLoadMoreAppointments?: () => void;
  onSyncQuoteNow: () => void;
  onReload: () => Promise<void>;
  onBackToMarket: () => void;
  onOpenProductById: (listingId: string) => void;
  onCheckoutWithQuote: (selections: CheckoutSelection[]) => void;
  onOpenOrder?: (orderId: string) => void;
  onDataChanged?: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const queryClient = useAppQueryClient();
  const [inquirySubTab, setInquirySubTab] =
    useState<BuyerInquirySubTab>(initialInquirySubTab);
  const [actionBusyId, setActionBusyId] = useState("");
  const tabMountedRef = useRef(true);

  useEffect(() => {
    setInquirySubTab(initialInquirySubTab);
  }, [initialInquirySubTab]);

  useEffect(() => {
    tabMountedRef.current = true;
    return () => {
      tabMountedRef.current = false;
    };
  }, []);

  const lookupMeta = (lotId: string): CachedListingSnapshot | undefined =>
    listingMeta[lotId] ?? readListingSnapshotFromCache(queryClient, lotId);

  const lookupImage = (lotId: string): string =>
    listingImages[lotId] || lookupMeta(lotId)?.firstImage || "";

  const handleOpenConsumedOrder = (orderId: string) => {
    const cleanId = orderId.trim();
    if (!cleanId) return;
    if (onOpenOrder) {
      onOpenOrder(cleanId);
      return;
    }
    if (typeof window !== "undefined") {
      window.location.hash = buildBuyerOrderHash(cleanId);
    }
  };

  const runLocked = (
    lockKey: string,
    busyId: string,
    task: (epoch: number) => Promise<void>,
  ) =>
    actionGateRef.current.runExclusive(lockKey, task, (busy) => {
      if (!tabMountedRef.current) return;
      setActionBusyId((prev) => (busy ? busyId : prev === busyId ? "" : prev));
    });

  const handleAcceptAndOrderQuote = (quote: BuyerQuote) =>
    runLocked(`quote:${quote.id}`, quote.id, async (epoch) => {
      const validity = resolveBuyerQuoteValidity(quote);
      if (!validity.canOrder) {
        onSyncQuoteNow();
        onNotify(
          validity.buyerInvalidHint || "该议价单已失效，请重新发起议价",
          "warning",
        );
        return;
      }
      try {
        if (validity.effectiveState === "ISSUED") {
          await storefrontApi.acceptQuotation(quote.id);
          if (!actionGateRef.current.isCurrent(epoch)) return;
          await onReload();
          if (!actionGateRef.current.isCurrent(epoch)) return;
          onDataChanged?.();
        }
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onCheckoutWithQuote([
          {
            listingId: quote.lotId,
            quantity: quote.quantity,
            quotationId: quote.id,
          },
        ]);
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause, "确认报价失败"), "warning");
        }
      }
    });

  const handleWithdrawQuote = (quoteId: string) =>
    runLocked(`quote:${quoteId}`, quoteId, async (epoch) => {
      try {
        await storefrontApi.withdrawQuote(quoteId);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("已撤回该清仓议价单", "info");
        await onReload();
        if (actionGateRef.current.isCurrent(epoch)) onDataChanged?.();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause, "撤回询价失败"), "warning");
        }
      }
    });

  const handleCancelAppointment = (appointmentId: string) =>
    runLocked(`appointment:${appointmentId}`, appointmentId, async (epoch) => {
      try {
        await storefrontApi.cancelAppointment(appointmentId);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("已取消该看货预约", "info");
        await onReload();
        if (actionGateRef.current.isCurrent(epoch)) onDataChanged?.();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause, "取消预约失败"), "warning");
        }
      }
    });

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-line bg-surface p-3 shadow-card">
        <Tabs.Root
          value={inquirySubTab}
          onValueChange={(val) => {
            if (val === "quotes" || val === "appointments") {
              setInquirySubTab(val);
            }
          }}
        >
          <Tabs.List
            aria-label="清仓议价与看货切换"
            className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-canvas-storefront p-1"
          >
            <Tabs.Tab
              value="quotes"
              className={`inline-flex h-8.5 items-center gap-1.5 rounded-lg px-3.5 text-dense font-semibold transition-colors ${
                inquirySubTab === "quotes"
                  ? "bg-brand-storefront text-white shadow-xs"
                  : "text-ink-secondary hover:text-ink-storefront"
              }`}
            >
              <Gavel size={15} />
              <span>我的议价单</span>
              <em className="text-caption not-italic opacity-85">
                {quotes.length}
              </em>
            </Tabs.Tab>
            <Tabs.Tab
              value="appointments"
              className={`inline-flex h-8.5 items-center gap-1.5 rounded-lg px-3.5 text-dense font-semibold transition-colors ${
                inquirySubTab === "appointments"
                  ? "bg-brand-storefront text-white shadow-xs"
                  : "text-ink-secondary hover:text-ink-storefront"
              }`}
            >
              <Calendar size={15} />
              <span>预约看货记录</span>
              <em className="text-caption not-italic opacity-85">
                {appointments.length}
              </em>
            </Tabs.Tab>
          </Tabs.List>
        </Tabs.Root>
      </div>

      {inquirySubTab === "quotes" ? (
        <>
          {quotesError && (
            <QueryErrorBanner
              error={quotesError}
              title="清仓议价单加载失败"
              onRetry={() => void onReload()}
            />
          )}
          {quotesError && quotes.length === 0 ? null : quotes.length === 0 ? (
            <div className={SF_STATE_BOX}>
              <h3 className="text-base font-bold text-ink-storefront">
                {clearanceEnabled ? "暂无清仓议价单" : "暂无议价单记录"}
              </h3>
              <p className="text-console text-ink-muted">
                {clearanceEnabled
                  ? "在“企业清仓”频道带“可议价”标识的商品详情页可发起出价"
                  : "当前商城以源头批发直采为主，暂未开放清仓议价频道"}
              </p>
              <button
                type="button"
                className={SF_BTN_PRIMARY}
                onClick={onBackToMarket}
              >
                {clearanceEnabled ? "去逛清仓好货" : "返回采购商城"}
              </button>
            </div>
          ) : (
            <div className="space-y-3.5">
              {quotes.map((q) => {
                const meta = lookupMeta(q.lotId);
                const shop = shopsById[q.merchantId];
                const validity = resolveBuyerQuoteValidity(q, quoteNowMs);
                const hasPrice = Number(q.goodsTotalCents) > 0;
                const canWithdrawQuote = validity.canWithdraw;
                const canOrderQuote = validity.canOrder;
                const rawQuoteState = String(q.state ?? "").trim().toUpperCase();
                const showDisabledAcceptForStock =
                  !canOrderQuote &&
                  (rawQuoteState === "ISSUED" || rawQuoteState === "ACCEPTED") &&
                  (validity.isOutOfStock || q._actionable === false) &&
                  !validity.expired;
                const consumedOrderId =
                  validity.effectiveState === "CONSUMED" && q.orderId
                    ? q.orderId.trim()
                    : "";
                const lotTitle =
                  q._lotTitle?.trim() || meta?.title || "企业清仓商品批次";
                return (
                  <article
                    key={q.id}
                    className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas-subtle px-4 py-2.5 text-dense">
                      <div className="flex flex-wrap items-center gap-2">
                        <SellerBadge
                          sellerType={
                            q._sellerType ?? shop?.sellerType ?? meta?.sellerType
                          }
                          short
                        />
                        <b className="font-bold text-ink-storefront">
                          {q._shopName?.trim() ||
                            shop?.shopName ||
                            meta?.merchantName ||
                            "清仓卖家"}
                        </b>
                        <span className="font-mono text-caption text-ink-muted">
                          议价单 {shortDocNo(q.id)}
                        </span>
                      </div>
                      <span
                        className={storefrontToneBadgeClass(validity.buyerTone)}
                      >
                        {validity.buyerBadgeLabel}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 p-4">
                      {validity.effectiveState === "EXPIRED" ||
                      validity.effectiveState === "INVALIDATED" ||
                      validity.expired ||
                      q._actionable === false ? (
                        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-line bg-canvas-subtle">
                          <IllustrationFallback title={lotTitle} compact />
                        </div>
                      ) : (
                        <ProductPhoto
                          listingId={q.lotId}
                          imageId={q._firstImage?.trim() || lookupImage(q.lotId)}
                          title={lotTitle}
                          className="h-16 w-16 shrink-0 rounded-xl border border-line"
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <button
                          type="button"
                          className="block truncate text-left text-console font-bold text-ink-storefront hover:text-brand-storefront"
                          onClick={() => onOpenProductById(q.lotId)}
                        >
                          {lotTitle}
                        </button>
                        <small className="block text-dense text-ink-secondary">
                          意向数量：{q.quantity}{" "}
                          {q.saleMode === "TAKE_ALL"
                            ? "整批"
                            : q._lotUnit || "件"}
                          {q.message ? ` · 留言：${q.message}` : ""}
                        </small>
                        {q.expiresAt && (
                          <small className="block text-caption text-ink-muted">
                            报价有效期至：{formatDateTime(q.expiresAt)}
                          </small>
                        )}
                        {consumedOrderId && (
                          <small className="block font-mono text-caption text-ink-secondary">
                            关联订单号：{shortDocNo(consumedOrderId)}
                          </small>
                        )}
                        {validity.buyerInvalidHint && (
                          <small className="block text-caption font-medium text-status-warning-ink">
                            {validity.buyerInvalidHint}
                          </small>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-1">
                        {hasPrice ? (
                          <>
                            <span className="text-caption text-ink-muted">
                              商家正式报价
                            </span>
                            <PriceDisplay cents={q.goodsTotalCents} size="lg" />
                          </>
                        ) : (
                          <span className="text-dense text-ink-muted">
                            {validity.actionable
                              ? "等待商家回复报价"
                              : validity.buyerBadgeLabel}
                          </span>
                        )}
                      </div>
                    </div>

                    {(canWithdrawQuote ||
                      canOrderQuote ||
                      showDisabledAcceptForStock ||
                      Boolean(consumedOrderId)) && (
                      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3">
                        {canWithdrawQuote && (
                          <InlinePopconfirm
                            prompt="确认撤回该询价单？"
                            disabled={actionBusyId === q.id}
                            triggerClassName={SF_BTN_GHOST_SM}
                            onConfirm={() => void handleWithdrawQuote(q.id)}
                          >
                            撤回询价
                          </InlinePopconfirm>
                        )}
                        {canOrderQuote && (
                          <button
                            type="button"
                            className={SF_BTN_PRIMARY}
                            disabled={actionBusyId === q.id}
                            onClick={() => void handleAcceptAndOrderQuote(q)}
                          >
                            {actionBusyId === q.id
                              ? "正在锁定报价…"
                              : validity.effectiveState === "ISSUED"
                                ? "接受报价并下单"
                                : "按议价立即下单"}
                          </button>
                        )}
                        {showDisabledAcceptForStock && (
                          <button
                            type="button"
                            disabled
                            className={`${SF_BTN_PRIMARY} cursor-not-allowed opacity-50`}
                          >
                            {rawQuoteState === "ISSUED"
                              ? "接受报价并下单"
                              : "按议价立即下单"}
                          </button>
                        )}
                        {consumedOrderId && (
                          <button
                            type="button"
                            className={SF_BTN_OUTLINE_SM}
                            onClick={() => handleOpenConsumedOrder(consumedOrderId)}
                          >
                            查看订单 &rsaquo;
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
              {hasMoreQuotes && onLoadMoreQuotes && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    className={SF_BTN_OUTLINE_SM}
                    disabled={loadingMoreQuotes}
                    onClick={onLoadMoreQuotes}
                  >
                    {loadingMoreQuotes ? "正在加载更多…" : "加载更多议价单"}
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          {appointmentsError && (
            <QueryErrorBanner
              error={appointmentsError}
              title="预约看货记录加载失败"
              onRetry={() => void onReload()}
            />
          )}
          {appointmentsError && appointments.length === 0 ? null : appointments.length ===
            0 ? (
            <div className={SF_STATE_BOX}>
              <h3 className="text-base font-bold text-ink-storefront">
                暂无预约看货记录
              </h3>
              <p className="text-console text-ink-muted">
                {clearanceEnabled
                  ? "在清仓商品详情页点击“预约看货”即可免费预约到仓实地查验"
                  : "当前商城暂未开放清仓看货预约，可前往采购商城选购现货商品"}
              </p>
              <button
                type="button"
                className={SF_BTN_PRIMARY}
                onClick={onBackToMarket}
              >
                {clearanceEnabled ? "去逛清仓设备" : "返回采购商城"}
              </button>
            </div>
          ) : (
            <div className="space-y-3.5">
              {appointments.map((apt) => {
                const meta = lookupMeta(apt.lotId);
                const shop = shopsById[apt.merchantId];
                const aptValidity = resolveBuyerAppointmentValidity(
                  apt,
                  quoteNowMs,
                );
                const aptLotTitle =
                  apt._lotTitle?.trim() ||
                  meta?.title?.trim() ||
                  "企业清仓商品批次";
                return (
                  <article
                    key={apt.id}
                    className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas-subtle px-4 py-2.5 text-dense">
                      <div className="flex flex-wrap items-center gap-2">
                        <SellerBadge
                          sellerType={
                            apt._sellerType ??
                            shop?.sellerType ??
                            meta?.sellerType
                          }
                          short
                        />
                        <b className="font-bold text-ink-storefront">
                          {apt._shopName?.trim() ||
                            shop?.shopName ||
                            meta?.merchantName ||
                            "清仓卖家"}
                        </b>
                        <span className="font-mono text-caption text-ink-muted">
                          预约号 {shortDocNo(apt.id)}
                        </span>
                      </div>
                      <span
                        className={storefrontToneBadgeClass(aptValidity.tone)}
                      >
                        {aptValidity.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 p-4">
                      {aptValidity.effectiveState === "EXPIRED" ||
                      aptValidity.effectiveState === "INVALIDATED" ||
                      apt._expired === true ||
                      Boolean(apt._invalidReason) ? (
                        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-line bg-canvas-subtle">
                          <IllustrationFallback title={aptLotTitle} compact />
                        </div>
                      ) : (
                        <ProductPhoto
                          listingId={apt.lotId}
                          imageId={
                            apt._firstImage?.trim() || lookupImage(apt.lotId)
                          }
                          title={aptLotTitle}
                          className="h-16 w-16 shrink-0 rounded-xl border border-line"
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <button
                          type="button"
                          className="block truncate text-left text-console font-bold text-ink-storefront hover:text-brand-storefront"
                          onClick={() => onOpenProductById(apt.lotId)}
                        >
                          {aptLotTitle}
                        </button>
                        <small className="block text-dense text-ink-secondary">
                          预约到场时间：
                          <b className="text-ink-storefront">
                            {formatDateTime(apt.requestedAt)}
                          </b>
                        </small>
                        {apt.message && (
                          <small className="block text-caption text-ink-muted">
                            预约备注：{apt.message}
                          </small>
                        )}
                        {aptValidity.invalidHint && (
                          <small className="block text-caption font-medium text-status-warning-ink">
                            {aptValidity.invalidHint}
                          </small>
                        )}
                        {apt.reply && (
                          <div className="mt-1 rounded-lg border border-brand-storefront-border bg-brand-storefront-soft px-3 py-1.5 text-dense text-ink-secondary">
                            <b className="text-ink-storefront">商家回复：</b>
                            <span>{apt.reply}</span>
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {aptValidity.canCancel && (
                          <InlinePopconfirm
                            prompt="确认取消该看货预约？"
                            disabled={actionBusyId === apt.id}
                            triggerClassName={SF_BTN_GHOST_SM}
                            onConfirm={() => void handleCancelAppointment(apt.id)}
                          >
                            取消预约
                          </InlinePopconfirm>
                        )}
                        <button
                          type="button"
                          className={SF_BTN_OUTLINE_SM}
                          onClick={() => onOpenProductById(apt.lotId)}
                        >
                          查看商品
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
              {hasMoreAppointments && onLoadMoreAppointments && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    className={SF_BTN_OUTLINE_SM}
                    disabled={loadingMoreAppointments}
                    onClick={onLoadMoreAppointments}
                  >
                    {loadingMoreAppointments
                      ? "正在加载更多…"
                      : "加载更多预约记录"}
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
