import { useEffect, useState } from "react";
import { Alert, Button, Card, Input, Space } from "antd";
import {
  centsToYuanInput,
  formatMoneyFromCents,
  parseYuanToCents,
} from "../../../domain/money";
import {
  formatMerchantClientError,
  useQuoteOrderFreightMutation,
} from "../../../queries/merchantQueries";
import type { Order, ToastMessage } from "../../../types";

export function OrderFreightQuoteCard({
  liveUserId,
  merchantId,
  order,
  canQuoteFreight,
  onStateChange,
  onFreightQuoted,
  onNotify,
}: {
  liveUserId?: string;
  merchantId: string;
  order: Order;
  canQuoteFreight: boolean;
  onStateChange?: (state: { busy: boolean; dirty: boolean }) => void;
  onFreightQuoted?: (updated: Order) => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const initialFreightYuan =
    typeof order.freightCents === "number" && order.freightCents > 0
      ? centsToYuanInput(order.freightCents)
      : "";
  const initialHandlingTerms = order.freightNote ?? "";

  const [freightYuan, setFreightYuan] = useState<string>(
    () => initialFreightYuan,
  );
  const [handlingTerms, setHandlingTerms] = useState<string>(
    () => initialHandlingTerms,
  );
  const [note, setNote] = useState<string>("");
  const [error, setError] = useState<string>("");

  const quoteFreightMutation = useQuoteOrderFreightMutation(
    liveUserId,
    merchantId,
  );

  const dirty =
    freightYuan.trim() !== initialFreightYuan.trim() ||
    handlingTerms.trim() !== initialHandlingTerms.trim() ||
    note.trim().length > 0;

  useEffect(() => {
    onStateChange?.({ busy: quoteFreightMutation.isPending, dirty });
    return () => {
      onStateChange?.({ busy: false, dirty: false });
    };
  }, [dirty, onStateChange, quoteFreightMutation.isPending]);

  const parsedFreightCents = parseYuanToCents(freightYuan);
  const previewTotalCents =
    typeof order.goodsCents === "number" &&
    parsedFreightCents !== null &&
    parsedFreightCents >= 0
      ? order.goodsCents + parsedFreightCents
      : null;

  const handleSubmit = async () => {
    if (!canQuoteFreight) {
      setError("当前岗位无协商运费核价权限");
      return;
    }
    const freightCents = parseYuanToCents(freightYuan);
    if (freightCents === null || freightCents < 0) {
      setError("请输入有效的非负核定运费金额（元）");
      return;
    }
    setError("");
    try {
      const outcome = await quoteFreightMutation.submitAsync({
        order,
        freightCents,
        handlingTerms: handlingTerms.trim(),
        note: note.trim(),
      });
      if (!outcome.executed) return;
      await onFreightQuoted?.(outcome.data);
      onNotify(
        `已提交核定运费 ${formatMoneyFromCents(freightCents)}，已通知买家确认`,
        "success",
      );
    } catch (cause) {
      setError(formatMerchantClientError(cause, "提交核定运费失败"));
    }
  };

  const isRequote = order.state === "AWAITING_FREIGHT_CONFIRM";

  return (
    <Card
      size="small"
      title={isRequote ? "调整协商核定运费（买家尚未确认）" : "录入协商核定运费"}
      className="border-brand-merchant-border bg-brand-merchant-soft/30"
      data-testid="order-freight-quote-card"
    >
      <div className="space-y-3">
        <Alert
          type="info"
          showIcon
          title={
            isRequote
              ? "当前已报出核定运费，等待买家确认最终总价；如需调价可直接重报"
              : "该订单已锁定库存，待您核定运费与装卸条款并经买家确认后才会开放支付"
          }
        />

        <div>
          <label
            htmlFor="order-quote-freight-yuan"
            className="mb-1 block text-dense font-medium text-ink-primary"
          >
            核定运费（元，填 0 表示免运费） *
          </label>
          <Input
            id="order-quote-freight-yuan"
            aria-label="核定运费金额"
            disabled={!canQuoteFreight || quoteFreightMutation.isPending}
            value={freightYuan}
            placeholder="例如：380.00"
            onChange={(e) => {
              setError("");
              setFreightYuan(e.target.value);
            }}
          />
          {previewTotalCents !== null && (
            <div className="mt-1 text-caption text-ink-secondary">
              核定后订单到手总额：
              <strong className="text-brand-merchant">
                {formatMoneyFromCents(previewTotalCents)}
              </strong>
              （货款 {formatMoneyFromCents(order.goodsCents)} + 运费{" "}
              {formatMoneyFromCents(parsedFreightCents)}）
            </div>
          )}
        </div>

        <div>
          <label
            htmlFor="order-quote-handling-terms"
            className="mb-1 block text-dense font-medium text-ink-primary"
          >
            装卸 / 叉车 / 专车条款说明
          </label>
          <Input.TextArea
            id="order-quote-handling-terms"
            aria-label="核定装卸条款"
            rows={2}
            maxLength={500}
            disabled={!canQuoteFreight || quoteFreightMutation.isPending}
            value={handlingTerms}
            placeholder="例如：含出库装车，到厂后由买方负责卸货及叉车"
            onChange={(e) => {
              setError("");
              setHandlingTerms(e.target.value);
            }}
          />
        </div>

        <div>
          <label
            htmlFor="order-quote-note"
            className="mb-1 block text-dense font-medium text-ink-primary"
          >
            给买家的补充说明（选填）
          </label>
          <Input
            id="order-quote-note"
            aria-label="核定运费备注"
            maxLength={500}
            disabled={!canQuoteFreight || quoteFreightMutation.isPending}
            value={note}
            placeholder="例如：预计 48 小时内发 6.8 米高栏专车"
            onChange={(e) => {
              setError("");
              setNote(e.target.value);
            }}
          />
        </div>

        {error && <Alert type="error" showIcon title={error} />}

        <Space>
          <Button
            type="primary"
            disabled={!canQuoteFreight}
            loading={quoteFreightMutation.isPending}
            onClick={() => void handleSubmit()}
          >
            {isRequote ? "更新核定运费并通知买家" : "提交核定运费并通知买家"}
          </Button>
        </Space>
      </div>
    </Card>
  );
}
