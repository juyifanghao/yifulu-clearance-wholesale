import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Descriptions, Drawer, Form, Input, Space, Tag } from "antd";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { parseIsoTimestampMs } from "../../../domain/clearanceValidity";
import {
  formatDateTimeInput,
  formatShanghaiDateTime,
} from "../../../domain/dateTime";
import {
  centsToYuanInput,
  formatMoneyYuan,
  multiplyYuanQtyToCents,
  parseYuanToCents,
} from "../../../domain/money";
import {
  formatMerchantClientError,
  useIssueMerchantQuoteMutation,
} from "../../../queries/merchantQueries";
import type { Product, Quote, ToastMessage } from "../../../types";
import { formatCategory, shortCode } from "../../../utils/format";
import { computeQuoteReplyPreview } from "../clearance/clearanceHelpers";
import {
  QUOTE_REPLY_MAX_DAYS,
  VALIDITY_PRESETS,
  computeCappedValidityPresetMs,
  computeQuoteReplyMaxExpiryMs,
  quoteStatusTone,
  resolveCappedQuoteReplyExpiryMs,
} from "./inquiryHelpers";

const QUOTE_TONE_COLOR: Readonly<
  Record<string, "warning" | "success" | "processing" | "default">
> = {
  orange: "warning",
  green: "success",
  blue: "processing",
  gray: "default",
};

export interface InquiryReplyDrawerProps {
  liveUserId?: string;
  merchantId?: string;
  quote: Quote;
  product: Product;
  canReply: boolean;
  onChange: (quote: Quote) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function InquiryReplyDrawer({
  liveUserId,
  merchantId,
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
  const initialExpiresAt = useMemo(
    () => formatDateTimeInput(new Date(resolveCappedQuoteReplyExpiryMs(quote))),
    [quote],
  );
  const [unitPrice, setUnitPrice] = useState(initialUnitPrice);
  const [selectedHours, setSelectedHours] = useState<number | null>(72);
  const [expiresAt, setExpiresAt] = useState(initialExpiresAt);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const [error, setError] = useState("");
  const mountedRef = useRef(true);
  const readonly = quote.status !== "待回复";

  const lotExpiresLabel = formatShanghaiDateTime(quote.lotExpiresAtIso);
  const maxExpiresInput = formatDateTimeInput(
    new Date(computeQuoteReplyMaxExpiryMs(quote.lotExpiresAtIso)),
  );

  const effectiveMerchantId =
    merchantId || quote.merchantId || product.merchantId || "";
  const issueQuoteMutation = useIssueMerchantQuoteMutation(
    liveUserId,
    effectiveMerchantId,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dirty =
    !readonly &&
    (unitPrice !== initialUnitPrice || expiresAt !== initialExpiresAt);

  const { totalYuan: total, discountFold } = computeQuoteReplyPreview(
    unitPrice,
    quote.quantity,
    referencePrice,
  );

  useEffect(() => {
    if (!canReply && !readonly) setError("当前账号没有报价权限");
  }, [canReply, readonly]);

  const clearFieldError = () => {
    if (canReply) setError("");
  };

  const applyValidityHours = (hours: number) => {
    clearFieldError();
    setSelectedHours(hours);
    const nextTs = computeCappedValidityPresetMs(
      hours,
      quote.lotExpiresAtIso,
      Date.now(),
    );
    setExpiresAt(formatDateTimeInput(new Date(nextTs)));
  };

  const pricePresets = useMemo(() => {
    const list: Array<{ label: string; value: string }> = [];
    if (quote.target > 0) {
      const targetStr = centsToYuanInput(parseYuanToCents(quote.target) ?? 0);
      list.push({
        label: `按客户期望价 ${formatMoneyYuan(quote.target)}`,
        value: targetStr,
      });
    }
    const refCents = parseYuanToCents(referencePrice);
    if (refCents != null && refCents > 0) {
      list.push(
        {
          label: "日常价98折",
          value: centsToYuanInput(Math.max(1, Math.round((refCents * 98) / 100))),
        },
        {
          label: "95折",
          value: centsToYuanInput(Math.max(1, Math.round((refCents * 95) / 100))),
        },
        {
          label: "9折",
          value: centsToYuanInput(Math.max(1, Math.round((refCents * 90) / 100))),
        },
      );
    }
    return list;
  }, [quote.target, referencePrice]);

  const requestClose = () => {
    if (issueQuoteMutation.isPending) return;
    if (dirty && !dirtyConfirmOpen) {
      setDirtyConfirmOpen(true);
      return;
    }
    setDirtyConfirmOpen(false);
    onClose();
  };

  const submit = async () => {
    if (issueQuoteMutation.isPending) return;
    if (!canReply) {
      setError("当前账号没有报价权限");
      return;
    }
    const goodsCents = multiplyYuanQtyToCents(unitPrice, quote.quantity);
    if (goodsCents === null || goodsCents <= 0) {
      setError("请填写有效的含税单价");
      return;
    }
    const nowMs = Date.now();
    const expiry = new Date(expiresAt);
    if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= nowMs) {
      setError("报价有效期必须晚于当前时间");
      return;
    }
    const lotExpiryMs = parseIsoTimestampMs(quote.lotExpiresAtIso);
    if (lotExpiryMs !== null && expiry.getTime() > lotExpiryMs) {
      setError(
        `报价有效期不能晚于清仓批次截止时间（${lotExpiresLabel || quote.lotExpiresAtIso}）`,
      );
      return;
    }
    if (expiry.getTime() > nowMs + QUOTE_REPLY_MAX_DAYS * 86400_000) {
      setError("报价有效期最长为 7 天");
      return;
    }
    setError("");
    try {
      const outcome = await issueQuoteMutation.submitAsync({
        quote,
        unitPrice,
        expiresAt: expiry.toISOString(),
      });
      if (!outcome.executed || !mountedRef.current) return;
      onChange(outcome.data);
      onNotify("专属报价已发送，等待买家确认下单", "success");
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "报价提交失败，请重试"));
      }
    }
  };

  const tone = quoteStatusTone(quote.status);

  const descriptionItems = [
    {
      key: "region",
      label: "交接与配送",
      children: quote.region || "物流直发 / 门店自提",
    },
    {
      key: "freight",
      label: "运费结算",
      children: "下单时按商品运费标准自动核算",
    },
    ...(lotExpiresLabel
      ? [
          {
            key: "lotExpiresAt",
            label: "批次截止时间",
            children: lotExpiresLabel,
          },
        ]
      : []),
  ];

  return (
    <Drawer
      open
      size="default"
      destroyOnHidden
      onClose={requestClose}
      title={
        <div>
          <div className="text-base font-semibold text-ink-primary">
            {readonly ? "报价详情" : "回复询价"}
          </div>
          <div className="text-caption font-normal text-ink-muted">
            #{shortCode(quote.id)} · {quote.buyer}
          </div>
        </div>
      }
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button disabled={issueQuoteMutation.isPending} onClick={requestClose}>
            关闭
          </Button>
          {!readonly && (
            <Button
              type="primary"
              loading={issueQuoteMutation.isPending}
              disabled={!canReply}
              onClick={() => void submit()}
            >
              {issueQuoteMutation.isPending ? "提交中…" : "提交报价"}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {dirty && dirtyConfirmOpen && (
          <Alert
            type="warning"
            showIcon
            title="当前修改的报价方案尚未提交，确认放弃已填写内容吗？"
            action={
              <Space size={6}>
                <Button size="small" onClick={() => setDirtyConfirmOpen(false)}>
                  继续编辑
                </Button>
                <Button
                  size="small"
                  danger
                  onClick={() => {
                    setDirtyConfirmOpen(false);
                    onClose();
                  }}
                >
                  放弃修改
                </Button>
              </Space>
            }
          />
        )}

        <div className="flex items-start justify-between gap-3 rounded-lg border border-line bg-canvas-subtle p-3">
          <div className="flex min-w-0 items-center gap-3">
            <MerchantProductVisual product={product} />
            <div className="min-w-0 space-y-0.5">
              <div className="truncate text-console font-semibold text-ink-primary">
                {quote.product}
              </div>
              <div className="text-caption text-ink-secondary">
                {product.specs || formatCategory(product.category)}
                {referencePrice > 0
                  ? ` · 日常价 ${formatMoneyYuan(referencePrice)}`
                  : ""}
              </div>
              <div className="text-caption text-ink-muted">
                询购数量 {quote.quantity.toLocaleString()} {quote.unit ?? "件"}
                {quote.target > 0
                  ? ` · 期望单价 ${formatMoneyYuan(quote.target)}`
                  : ""}
              </div>
            </div>
          </div>
          <Tag color={QUOTE_TONE_COLOR[tone] ?? "default"} className="m-0">
            {quote.status}
          </Tag>
        </div>

        <Descriptions
          size="small"
          bordered
          column={1}
          items={descriptionItems}
        />

        {quote.message && (
          <Alert
            type="info"
            showIcon
            title={`买家留言：${quote.message}`}
          />
        )}

        <Form layout="vertical" component="div" className="space-y-3">
          <div className="text-console font-semibold text-ink-primary">
            专属报价方案
          </div>

          {!readonly && pricePresets.length > 0 && (
            <Space size={[6, 6]} wrap>
              {pricePresets.map((preset) => (
                <Tag
                  key={preset.label}
                  color={unitPrice === preset.value ? "orange" : "default"}
                  className="m-0 cursor-pointer select-none"
                  onClick={() => {
                    clearFieldError();
                    setUnitPrice(preset.value);
                  }}
                >
                  {preset.label}
                </Tag>
              ))}
            </Space>
          )}

          <Form.Item
            label={`含税报价单价（元/${quote.unit ?? "件"}）`}
            required
            className="mb-0"
          >
            <Input
              prefix="¥"
              value={unitPrice}
              inputMode="decimal"
              readOnly={readonly}
              onChange={(event) => {
                clearFieldError();
                setUnitPrice(event.target.value);
              }}
              placeholder="请输入含税单价"
              aria-label="含税报价单价"
            />
          </Form.Item>

          <Form.Item
            label="报价有效期（最长 7 天，且不晚于批次截止时间）"
            required
            className="mb-0"
          >
            <div className="space-y-2">
              {!readonly && (
                <Space size={[6, 6]} wrap>
                  {VALIDITY_PRESETS.map((preset) => (
                    <Tag
                      key={preset.label}
                      color={
                        selectedHours === preset.hours ? "orange" : "default"
                      }
                      className="m-0 cursor-pointer select-none"
                      onClick={() => applyValidityHours(preset.hours)}
                    >
                      {preset.label}有效
                    </Tag>
                  ))}
                </Space>
              )}
              <Input
                type="datetime-local"
                value={expiresAt}
                max={maxExpiresInput || undefined}
                readOnly={readonly}
                onChange={(event) => {
                  clearFieldError();
                  setSelectedHours(null);
                  setExpiresAt(event.target.value);
                }}
                aria-label="报价有效期"
              />
              {lotExpiresLabel && (
                <div className="text-caption text-ink-muted">
                  当前清仓批次截止至 {lotExpiresLabel}，报价有效期不可晚于该截止时间
                </div>
              )}
            </div>
          </Form.Item>

          <div className="flex items-center justify-between rounded-lg border border-brand-merchant-border bg-brand-merchant-soft px-3.5 py-2.5">
            <div className="space-y-0.5">
              <div className="text-dense text-ink-secondary">
                货品总价试算（{quote.quantity.toLocaleString()}{" "}
                {quote.unit ?? "件"}）
              </div>
              {discountFold && (
                <Tag color="orange" variant="filled" className="m-0 text-2xs">
                  相当于日常价 {discountFold}折
                </Tag>
              )}
            </div>
            <strong className="text-lg font-bold text-brand-merchant">
              {formatMoneyYuan(total)}
            </strong>
          </div>
        </Form>

        {error && <Alert type="error" showIcon title={error} />}
      </div>
    </Drawer>
  );
}
