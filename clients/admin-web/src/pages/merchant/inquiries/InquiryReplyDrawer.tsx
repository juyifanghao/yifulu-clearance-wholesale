import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Form,
  Input,
  Popconfirm,
  Space,
  Tag,
} from "antd";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { CopyId } from "../../../components/primitives";
import {
  parseIsoTimestampMs,
  validateQuoteUnitPrice,
} from "../../../domain/clearanceValidity";
import {
  formatDateTimeInput,
  formatShanghaiDateTime,
} from "../../../domain/dateTime";
import {
  centsToCompactYuanInput,
  centsToYuanInput,
  formatMoneyYuan,
  parseYuanToCents,
} from "../../../domain/money";
import {
  formatMerchantClientError,
  useIssueMerchantQuoteMutation,
  useWithdrawMerchantQuoteMutation,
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
  isMerchantActive?: boolean;
  onChange: (quote: Quote) => void;
  onOpenOrder?: (orderId: string) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function InquiryReplyDrawer({
  liveUserId,
  merchantId,
  quote,
  product,
  canReply,
  isMerchantActive = true,
  onChange,
  onOpenOrder,
  onNotify,
  onClose,
}: InquiryReplyDrawerProps) {
  const referencePrice = product.price > 0 ? product.price : quote.target;
  const [initialUnitPrice] = useState(() => {
    if (quote.target > 0) {
      const targetCents = parseYuanToCents(quote.target);
      return targetCents !== null
        ? centsToCompactYuanInput(targetCents)
        : String(quote.target);
    }
    if (referencePrice > 0) {
      const refCents = parseYuanToCents(referencePrice);
      return refCents !== null
        ? centsToCompactYuanInput(refCents)
        : String(referencePrice);
    }
    return "";
  });
  const [initialExpiresAt] = useState(() =>
    formatDateTimeInput(new Date(resolveCappedQuoteReplyExpiryMs(quote))),
  );
  const [unitPrice, setUnitPrice] = useState(initialUnitPrice);
  const [selectedHours, setSelectedHours] = useState<number | null>(() =>
    quote.status === "待回复" ? 72 : null,
  );
  const [expiresAt, setExpiresAt] = useState(initialExpiresAt);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const [error, setError] = useState("");
  const mountedRef = useRef(true);

  const isRequested = quote.status === "待回复";
  const isIssued = quote.status === "已报价";
  const isEditableStatus = isRequested || isIssued;
  const isConsumed =
    quote.status === "已下单成交" ||
    quote.rawState === "CONSUMED" ||
    quote.effectiveState === "CONSUMED";
  const readonly = !isEditableStatus;
  const canPerformWrite = canReply && isMerchantActive;
  const isFormInteractive = isEditableStatus && canPerformWrite;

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
  const withdrawQuoteMutation = useWithdrawMerchantQuoteMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const isBusy =
    issueQuoteMutation.isPending || withdrawQuoteMutation.isPending;
  const controlsDisabled = !isFormInteractive || isBusy;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dirty =
    isFormInteractive &&
    (unitPrice !== initialUnitPrice || expiresAt !== initialExpiresAt);

  const { totalYuan: total, discountFold } = computeQuoteReplyPreview(
    unitPrice,
    quote.quantity,
    referencePrice,
  );

  const clearFieldError = () => {
    if (canPerformWrite) setError("");
  };

  const applyValidityHours = (hours: number) => {
    if (controlsDisabled) return;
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
        label: `${isRequested ? "按客户期望价" : "按当前报价"} ${formatMoneyYuan(quote.target)}`,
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
  }, [isRequested, quote.target, referencePrice]);

  const requestClose = () => {
    if (isBusy) return;
    if (dirty && !dirtyConfirmOpen) {
      setDirtyConfirmOpen(true);
      return;
    }
    setDirtyConfirmOpen(false);
    onClose();
  };

  const submit = async () => {
    if (isBusy) return;
    if (!isMerchantActive) {
      setError("当前店铺未处于营业状态，暂不可提交或修改报价");
      return;
    }
    if (!canReply) {
      setError("当前账号没有报价权限");
      return;
    }
    const priceCheck = validateQuoteUnitPrice(unitPrice, quote.quantity);
    if (!priceCheck.ok) {
      setError(priceCheck.error);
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
        unitPrice: priceCheck.normalizedUnitPrice,
        expiresAt: expiry.toISOString(),
      });
      if (!outcome.executed || !mountedRef.current) return;
      onChange(outcome.data);
      onNotify(
        isIssued
          ? "报价方案已更新，等待买家确认下单"
          : "专属报价已发送，等待买家确认下单",
        "success",
      );
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "报价提交失败，请重试"));
      }
    }
  };

  const submitWithdraw = async () => {
    if (isBusy) return;
    if (!isMerchantActive) {
      setError("当前店铺未处于营业状态，暂不可撤回议价单");
      return;
    }
    if (!canReply) {
      setError("当前账号没有撤回议价单权限");
      return;
    }
    setError("");
    try {
      const outcome = await withdrawQuoteMutation.submitAsync({ quote });
      if (!outcome.executed || !mountedRef.current) return;
      onChange(outcome.data);
      onNotify("已撤回该清仓议价单", "info");
      onClose();
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "撤回议价单失败，请重试"));
      }
    }
  };

  const tone = quoteStatusTone(quote.status);

  const consumedOrderId =
    isConsumed && quote.orderId ? quote.orderId.trim() : "";

  const descriptionItems = [
    ...(consumedOrderId
      ? [
          {
            key: "orderId",
            label: "关联成交订单",
            children: (
              <Space size={8} wrap>
                <CopyId id={consumedOrderId} />
                {onOpenOrder && (
                  <Button
                    type="link"
                    size="small"
                    className="h-auto p-0"
                    onClick={() => onOpenOrder(consumedOrderId)}
                  >
                    查看订单
                  </Button>
                )}
              </Space>
            ),
          },
        ]
      : []),
    ...(quote.createdAt && quote.createdAt !== "近期提交"
      ? [
          {
            key: "createdAt",
            label: "提交时间",
            children: quote.createdAt,
          },
        ]
      : []),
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

  const drawerTitle = isRequested
    ? "回复询价"
    : isIssued && canPerformWrite
      ? "调整报价"
      : "报价详情";

  const priceSummaryLabel = isRequested ? "期望单价" : "已报单价";

  return (
    <Drawer
      open
      size="default"
      destroyOnHidden
      onClose={requestClose}
      title={
        <div>
          <div className="text-base font-semibold text-ink-primary">
            {drawerTitle}
          </div>
          <div className="text-caption font-normal text-ink-muted">
            #{shortCode(quote.id)} · {quote.buyer}
          </div>
        </div>
      }
      footer={
        <div className="flex items-center justify-between gap-2">
          <div>
            {isEditableStatus && (
              <Popconfirm
                title={
                  isIssued ? "确认撤回该笔议价单报价？" : "确认关闭并撤回该笔询盘？"
                }
                description={
                  isIssued
                    ? "撤回后原报价将立即失效，采购商无法继续按此报价下单。"
                    : "撤回后该笔待报价询盘将移入「已关闭」，不再停留在待报价列表。"
                }
                okText="确认撤回"
                cancelText="取消"
                okButtonProps={{
                  danger: true,
                  loading: withdrawQuoteMutation.isPending,
                }}
                disabled={!canPerformWrite || isBusy}
                onConfirm={() => void submitWithdraw()}
              >
                <Button
                  danger
                  loading={withdrawQuoteMutation.isPending}
                  disabled={!canPerformWrite || isBusy}
                >
                  {isIssued ? "撤回议价" : "撤回关闭"}
                </Button>
              </Popconfirm>
            )}
          </div>
          <Space size={8}>
            <Button disabled={isBusy} onClick={requestClose}>
              关闭
            </Button>
            {isEditableStatus && (
              <Button
                type="primary"
                loading={issueQuoteMutation.isPending}
                disabled={!canPerformWrite || isBusy}
                onClick={() => void submit()}
              >
                {issueQuoteMutation.isPending
                  ? isIssued
                    ? "更新中…"
                    : "提交中…"
                  : isIssued
                    ? "更新报价"
                    : "提交报价"}
              </Button>
            )}
          </Space>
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

        {isEditableStatus && !isMerchantActive && (
          <Alert
            type="warning"
            showIcon
            title="当前店铺未处于营业状态，暂不可提交报价、二次改报或撤回议价单"
          />
        )}

        {isEditableStatus && isMerchantActive && !canReply && (
          <Alert
            type="info"
            showIcon
            title="当前岗位仅具备查看权限，无议价报价与撤回权限"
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
                  ? ` · ${priceSummaryLabel} ${formatMoneyYuan(quote.target)}`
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
            {isIssued ? "调整专属报价方案" : "专属报价方案"}
          </div>

          {!readonly && pricePresets.length > 0 && (
            <Space size={[6, 6]} wrap>
              {pricePresets.map((preset) => (
                <Button
                  key={preset.label}
                  size="small"
                  type={unitPrice === preset.value ? "primary" : "default"}
                  ghost={unitPrice === preset.value}
                  disabled={controlsDisabled}
                  onClick={() => {
                    clearFieldError();
                    setUnitPrice(preset.value);
                  }}
                >
                  {preset.label}
                </Button>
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
              disabled={controlsDisabled}
              readOnly={readonly}
              onChange={(event) => {
                clearFieldError();
                setUnitPrice(event.target.value);
              }}
              placeholder="请输入含税单价（最低 ¥0.01，最多两位小数）"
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
                    <Button
                      key={preset.label}
                      size="small"
                      type={
                        selectedHours === preset.hours ? "primary" : "default"
                      }
                      ghost={selectedHours === preset.hours}
                      disabled={controlsDisabled}
                      onClick={() => applyValidityHours(preset.hours)}
                    >
                      {preset.label}有效
                    </Button>
                  ))}
                </Space>
              )}
              <Input
                type="datetime-local"
                value={expiresAt}
                max={maxExpiresInput || undefined}
                disabled={controlsDisabled}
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
