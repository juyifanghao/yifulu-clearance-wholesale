import { useEffect, useMemo, useRef, useState } from "react";
import { multiplyYuanQtyToCents } from "../../../domain/money";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { Icon, formatCategory, shortCode } from "../../../components/ui";
import { api } from "../../../services/api";
import type { Product, Quote, ToastMessage } from "../../../types";
import { SupplierDrawer, formatDateTimeInput, price } from "../shared";
import {
  computeQuoteReplyPreview,
  resolveQuoteReplyExpiryMs,
} from "../clearance/clearanceHelpers";
import { VALIDITY_PRESETS, quoteStatusTone } from "./inquiryHelpers";

export interface InquiryReplyDrawerProps {
  quote: Quote;
  product: Product;
  canReply: boolean;
  onChange: (quote: Quote) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function InquiryReplyDrawer({
  quote,
  product,
  canReply,
  onChange,
  onNotify,
  onClose,
}: InquiryReplyDrawerProps) {
  const referencePrice = product.price > 0 ? product.price : quote.target;
  const initialUnitPrice =
    quote.target > 0
      ? String(quote.target)
      : referencePrice > 0
        ? String(referencePrice)
        : "";
  const [unitPrice, setUnitPrice] = useState(initialUnitPrice);
  const [selectedHours, setSelectedHours] = useState<number | null>(72);
  const [expiresAt, setExpiresAt] = useState(() =>
    formatDateTimeInput(new Date(resolveQuoteReplyExpiryMs(quote))),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const readonly = quote.status !== "待回复";

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dirty = !readonly && unitPrice !== initialUnitPrice;

  const { totalYuan: total, discountFold } = computeQuoteReplyPreview(
    unitPrice,
    quote.quantity,
    referencePrice,
  );

  useEffect(() => {
    if (!canReply && !readonly) setError("当前账号没有报价权限");
  }, [canReply, readonly]);

  const applyValidityHours = (hours: number) => {
    setSelectedHours(hours);
    const maxTs = Date.now() + 7 * 86400_000 - 120_000;
    const nextTs = Math.min(maxTs, Date.now() + hours * 3600_000);
    setExpiresAt(formatDateTimeInput(new Date(nextTs)));
  };

  const pricePresets = useMemo(() => {
    const list: Array<{ label: string; value: string }> = [];
    if (quote.target > 0) {
      list.push({
        label: `按客户期望价 ¥${quote.target.toFixed(2)}`,
        value: quote.target.toFixed(2),
      });
    }
    if (referencePrice > 0) {
      list.push(
        {
          label: "日常价98折",
          value: Math.max(0.01, referencePrice * 0.98).toFixed(2),
        },
        {
          label: "95折",
          value: Math.max(0.01, referencePrice * 0.95).toFixed(2),
        },
        {
          label: "9折",
          value: Math.max(0.01, referencePrice * 0.9).toFixed(2),
        },
      );
    }
    return list;
  }, [quote.target, referencePrice]);

  const submit = async () => {
    if (submittingRef.current) return;
    if (!canReply) {
      setError("当前账号没有报价权限");
      return;
    }
    const goodsCents = multiplyYuanQtyToCents(unitPrice, quote.quantity);
    if (goodsCents === null || goodsCents <= 0) {
      setError("请填写有效的含税单价");
      return;
    }
    const expiry = new Date(expiresAt);
    if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
      setError("报价有效期必须晚于当前时间");
      return;
    }
    if (expiry.getTime() > Date.now() + 7 * 86400_000) {
      setError("报价有效期最长为 7 天");
      return;
    }
    submittingRef.current = true;
    setError("");
    setBusy(true);
    try {
      const updated = await api.issueQuote(quote, {
        unitPrice,
        expiresAt: expiry.toISOString(),
      });
      if (!mountedRef.current) return;
      onChange(updated);
      onNotify("专属报价已发送，等待买家确认下单", "success");
    } catch (cause) {
      if (mountedRef.current) {
        setError(
          cause instanceof Error ? cause.message : "报价提交失败，请重试",
        );
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title={readonly ? "报价详情" : "回复询价"}
      subtitle={`#${shortCode(quote.id)} · ${quote.buyer}`}
      dirty={dirty}
      busy={busy}
      onClose={onClose}
      className="inquiry-reply-drawer"
    >
      <div className="inquiry-reply-scroll">
        <div className="inquiry-product-summary">
          <MerchantProductVisual product={product} />
          <div>
            <b>{quote.product}</b>
            <span>
              {product.specs || formatCategory(product.category)}
              {referencePrice > 0 ? ` · 日常价 ${price(referencePrice)}` : ""}
            </span>
            <small>
              询购数量 {quote.quantity.toLocaleString()} {quote.unit ?? "件"}
              {quote.target > 0 ? ` · 期望单价 ${price(quote.target)}` : ""}
            </small>
          </div>
          <i
            className={`supplier-status-pill tone-${quoteStatusTone(
              quote.status,
            )}`}
          >
            {quote.status}
          </i>
        </div>

        <div className="inquiry-info-strip">
          <div>
            <span>交接与配送</span>
            <b>{quote.region || "物流直发 / 门店自提"}</b>
          </div>
          <div>
            <span>运费结算</span>
            <b>下单时按商品运费标准自动核算</b>
          </div>
        </div>

        {quote.message && (
          <div className="inquiry-message">
            <Icon name="inquiry" size={16} />
            <span>买家留言：{quote.message}</span>
          </div>
        )}

        <div className="inquiry-form-section">
          <h3>专属报价方案</h3>

          {!readonly && pricePresets.length > 0 && (
            <div className="quick-pill-bar">
              {pricePresets.map((preset) => (
                <button
                  type="button"
                  key={preset.label}
                  className={`quick-pill ${
                    unitPrice === preset.value ? "is-active" : ""
                  }`}
                  onClick={() => setUnitPrice(preset.value)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}

          <label className="supplier-form-field">
            <span>
              含税报价单价（元/{quote.unit ?? "件"}） <em>*</em>
            </span>
            <div className="supplier-prefix-input">
              <i>¥</i>
              <input
                value={unitPrice}
                inputMode="decimal"
                readOnly={readonly}
                onChange={(event) => setUnitPrice(event.target.value)}
                placeholder="请输入含税单价"
              />
            </div>
          </label>

          <div className="supplier-form-field">
            <span>
              报价有效期（最长 7 天） <em>*</em>
            </span>
            {!readonly && (
              <div className="quick-pill-bar">
                {VALIDITY_PRESETS.map((preset) => (
                  <button
                    type="button"
                    key={preset.label}
                    className={`quick-pill ${
                      selectedHours === preset.hours ? "is-active" : ""
                    }`}
                    onClick={() => applyValidityHours(preset.hours)}
                  >
                    {preset.label}有效
                  </button>
                ))}
              </div>
            )}
            <input
              type="datetime-local"
              value={expiresAt}
              readOnly={readonly}
              onChange={(event) => {
                setSelectedHours(null);
                setExpiresAt(event.target.value);
              }}
            />
          </div>

          <div className="inquiry-estimate">
            <div>
              <span>
                货品总价试算（{quote.quantity.toLocaleString()}{" "}
                {quote.unit ?? "件"}）
              </span>
              {discountFold && (
                <em className="tier-discount-tag">
                  相当于日常价 {discountFold}折
                </em>
              )}
            </div>
            <b>{price(total)}</b>
          </div>
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>

      <div className="supplier-drawer-footer inquiry-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={busy}
          onClick={onClose}
        >
          关闭
        </button>
        {!readonly && (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={busy || !canReply}
            onClick={() => void submit()}
          >
            {busy ? "提交中…" : "提交报价"}
          </button>
        )}
      </div>
    </SupplierDrawer>
  );
}
