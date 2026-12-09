import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { QueryErrorBanner } from "../../../components/ui";
import { resolveQuoteValidity } from "../../../domain/clearanceValidity";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import {
  getCachedListingImage,
  getCachedListingMeta,
  storefrontApi,
  translateStorefrontError,
} from "../storefrontApi";
import {
  appointmentStateInfo,
  formatDateTime,
  shortDocNo,
} from "../storefrontFormat";
import {
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "../StorefrontIcons";
import { InlinePopconfirm } from "../StorefrontWidgets";
import type {
  BuyerAppointment,
  BuyerInquirySubTab,
  BuyerQuote,
  CheckoutSelection,
  ShopDetail,
} from "../storefrontTypes";
import type { KeyedActionGate } from "./buyerCenterGuards";

export function BuyerInquiriesTab({
  actionGateRef,
  clearanceEnabled = true,
  initialInquirySubTab,
  quotes,
  appointments,
  shopsById,
  quoteNowMs,
  quotesError,
  appointmentsError,
  onSyncQuoteNow,
  onReload,
  onBackToMarket,
  onOpenProductById,
  onCheckoutWithQuote,
  onDataChanged,
  onNotify,
}: {
  actionGateRef: MutableRefObject<KeyedActionGate>;
  clearanceEnabled?: boolean;
  initialInquirySubTab: BuyerInquirySubTab;
  quotes: BuyerQuote[];
  appointments: BuyerAppointment[];
  shopsById: Record<string, ShopDetail>;
  quoteNowMs: number;
  quotesError: QueryErrorInfo | null;
  appointmentsError: QueryErrorInfo | null;
  onSyncQuoteNow: () => void;
  onReload: () => Promise<void>;
  onBackToMarket: () => void;
  onOpenProductById: (listingId: string) => void;
  onCheckoutWithQuote: (selections: CheckoutSelection[]) => void;
  onDataChanged?: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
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
      const validity = resolveQuoteValidity(quote);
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
    <section className="sf-center-panel">
      <div className="sf-inquiry-subtabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={inquirySubTab === "quotes"}
          className={inquirySubTab === "quotes" ? "is-active" : ""}
          onClick={() => setInquirySubTab("quotes")}
        >
          <SfIcon name="gavel" size={16} />
          <span>我的议价单</span>
          <em>{quotes.length}</em>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={inquirySubTab === "appointments"}
          className={inquirySubTab === "appointments" ? "is-active" : ""}
          onClick={() => setInquirySubTab("appointments")}
        >
          <SfIcon name="calendar" size={16} />
          <span>预约看货记录</span>
          <em>{appointments.length}</em>
        </button>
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
            <div className="sf-state-box">
              <h3>{clearanceEnabled ? "暂无清仓议价单" : "暂无议价单记录"}</h3>
              <p>
                {clearanceEnabled
                  ? "在“企业清仓”频道带“可议价”标识的商品详情页可发起出价"
                  : "当前商城以源头批发直采为主，暂未开放清仓议价频道"}
              </p>
              <button
                type="button"
                className="sf-btn sf-btn-primary"
                onClick={onBackToMarket}
              >
                {clearanceEnabled ? "去逛清仓好货" : "返回采购商城"}
              </button>
            </div>
          ) : (
            <div className="sf-quote-list">
              {quotes.map((q) => {
                const meta = getCachedListingMeta(q.lotId);
                const shop = shopsById[q.merchantId];
                const validity = resolveQuoteValidity(q, quoteNowMs);
                const hasPrice = Number(q.goodsTotalCents) > 0;
                const canWithdrawQuote = validity.canWithdraw;
                const canOrderQuote = validity.canOrder;
                const lotTitle =
                  q._lotTitle?.trim() || meta?.title || "企业清仓商品批次";
                return (
                  <article key={q.id} className="sf-quote-card">
                    <div className="sf-quote-card-head">
                      <div className="sf-order-head-left">
                        <SellerBadge
                          sellerType={shop?.sellerType ?? meta?.sellerType}
                          short
                        />
                        <b>
                          {shop?.shopName ?? meta?.merchantName ?? "清仓卖家"}
                        </b>
                        <span className="sf-order-no">
                          议价单 {shortDocNo(q.id)}
                        </span>
                      </div>
                      <span
                        className={`sf-order-status sf-tone-${validity.buyerTone}`}
                      >
                        {validity.buyerBadgeLabel}
                      </span>
                    </div>

                    <div className="sf-quote-card-body">
                      <ProductPhoto
                        listingId={q.lotId}
                        imageId={getCachedListingImage(q.lotId)}
                        title={lotTitle}
                        className="sf-order-thumb"
                      />
                      <div className="sf-quote-info">
                        <button
                          type="button"
                          className="sf-quote-title-btn"
                          onClick={() => onOpenProductById(q.lotId)}
                        >
                          {lotTitle}
                        </button>
                        <small>
                          意向数量：{q.quantity}{" "}
                          {q.saleMode === "TAKE_ALL"
                            ? "整批"
                            : q._lotUnit || "件"}
                          {q.message ? ` · 留言：${q.message}` : ""}
                        </small>
                        {q.expiresAt && (
                          <small>
                            报价有效期至：{formatDateTime(q.expiresAt)}
                          </small>
                        )}
                        {validity.buyerInvalidHint && (
                          <small className="sf-muted-note">
                            {validity.buyerInvalidHint}
                          </small>
                        )}
                      </div>

                      <div className="sf-quote-price-col">
                        {hasPrice ? (
                          <>
                            <span>商家正式报价</span>
                            <PriceDisplay cents={q.goodsTotalCents} size="lg" />
                          </>
                        ) : (
                          <span className="sf-muted-note">
                            {validity.actionable
                              ? "等待商家回复报价"
                              : validity.buyerBadgeLabel}
                          </span>
                        )}
                      </div>
                    </div>

                    {(canWithdrawQuote || canOrderQuote) && (
                      <div className="sf-quote-card-foot">
                        {canWithdrawQuote && (
                          <InlinePopconfirm
                            prompt="确认撤回该询价单？"
                            disabled={actionBusyId === q.id}
                            triggerClassName="sf-btn sf-btn-ghost sf-btn-sm"
                            onConfirm={() => void handleWithdrawQuote(q.id)}
                          >
                            撤回询价
                          </InlinePopconfirm>
                        )}
                        {canOrderQuote && (
                          <button
                            type="button"
                            className="sf-btn sf-btn-primary"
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
                      </div>
                    )}
                  </article>
                );
              })}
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
            <div className="sf-state-box">
              <h3>暂无预约看货记录</h3>
              <p>
                {clearanceEnabled
                  ? "在清仓商品详情页点击“预约看货”即可免费预约到仓实地查验"
                  : "当前商城暂未开放清仓看货预约，可前往采购商城选购现货商品"}
              </p>
              <button
                type="button"
                className="sf-btn sf-btn-primary"
                onClick={onBackToMarket}
              >
                {clearanceEnabled ? "去逛清仓设备" : "返回采购商城"}
              </button>
            </div>
          ) : (
            <div className="sf-quote-list">
              {appointments.map((apt) => {
                const meta = getCachedListingMeta(apt.lotId);
                const shop = shopsById[apt.merchantId];
                const st = appointmentStateInfo(apt.state);
                return (
                  <article key={apt.id} className="sf-quote-card">
                    <div className="sf-quote-card-head">
                      <div className="sf-order-head-left">
                        <SellerBadge
                          sellerType={shop?.sellerType ?? meta?.sellerType}
                          short
                        />
                        <b>
                          {shop?.shopName ?? meta?.merchantName ?? "清仓卖家"}
                        </b>
                        <span className="sf-order-no">
                          预约号 {shortDocNo(apt.id)}
                        </span>
                      </div>
                      <span className={`sf-order-status sf-tone-${st.tone}`}>
                        {st.label}
                      </span>
                    </div>

                    <div className="sf-quote-card-body">
                      <ProductPhoto
                        listingId={apt.lotId}
                        imageId={getCachedListingImage(apt.lotId)}
                        title={meta?.title ?? "清仓看货商品"}
                        className="sf-order-thumb"
                      />
                      <div className="sf-quote-info">
                        <button
                          type="button"
                          className="sf-quote-title-btn"
                          onClick={() => onOpenProductById(apt.lotId)}
                        >
                          {meta?.title ?? "企业清仓商品批次"}
                        </button>
                        <small>
                          预约到场时间：
                          <b>{formatDateTime(apt.requestedAt)}</b>
                        </small>
                        {apt.message && <small>预约备注：{apt.message}</small>}
                        {apt.reply && (
                          <div className="sf-apt-reply-box">
                            <b>商家回复：</b>
                            <span>{apt.reply}</span>
                          </div>
                        )}
                      </div>
                      <div className="sf-quote-price-col">
                        {(apt.state === "REQUESTED" ||
                          apt.state === "ACCEPTED") && (
                          <button
                            type="button"
                            className="sf-btn sf-btn-ghost sf-btn-sm"
                            disabled={actionBusyId === apt.id}
                            onClick={() => void handleCancelAppointment(apt.id)}
                          >
                            取消预约
                          </button>
                        )}
                        <button
                          type="button"
                          className="sf-btn sf-btn-outline sf-btn-sm"
                          onClick={() => onOpenProductById(apt.lotId)}
                        >
                          查看商品
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
