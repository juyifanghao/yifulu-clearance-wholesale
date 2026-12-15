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

const FREIGHT_NOTE_MAX_LEN = 500;

export function splitFreightQuoteNote(raw?: string | null): {
  handlingTerms: string;
  note: string;
} {
  const text = (raw ?? "").trim();
  if (!text) return { handlingTerms: "", note: "" };
  const sepIndex = text.indexOf("｜");
  if (sepIndex < 0) {
    return { handlingTerms: text, note: "" };
  }
  return {
    handlingTerms: text.slice(0, sepIndex).trim(),
    note: text.slice(sepIndex + 1).trim(),
  };
}

export function combinedFreightNoteLength(
  handlingTerms: string,
  note: string,
): number {
  const terms = handlingTerms.trim();
  const extra = note.trim();
  if (!terms && !extra) return 0;
  return terms && extra ? terms.length + 1 + extra.length : terms.length + extra.length;
}

function buildBaselineFromFields(
  freightCents?: number | null,
  freightNote?: string | null,
  state?: string,
): {
  freightYuan: string;
  handlingTerms: string;
  note: string;
} {
  const freightYuan =
    typeof freightCents === "number" && freightCents > 0
      ? centsToYuanInput(freightCents)
      : state === "AWAITING_FREIGHT_CONFIRM" && freightCents === 0
        ? "0.00"
        : "";
  const parsed = splitFreightQuoteNote(freightNote);
  return {
    freightYuan,
    handlingTerms: parsed.handlingTerms,
    note: parsed.note,
  };
}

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
  const [baseline, setBaseline] = useState(() =>
    buildBaselineFromFields(order.freightCents, order.freightNote, order.state),
  );
  const [freightYuan, setFreightYuan] = useState<string>(
    () => baseline.freightYuan,
  );
  const [handlingTerms, setHandlingTerms] = useState<string>(
    () => baseline.handlingTerms,
  );
  const [note, setNote] = useState<string>(() => baseline.note);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    const next = buildBaselineFromFields(
      order.freightCents,
      order.freightNote,
      order.state,
    );
    setBaseline(next);
    setFreightYuan(next.freightYuan);
    setHandlingTerms(next.handlingTerms);
    setNote(next.note);
    setError("");
  }, [order.id, order.freightCents, order.freightNote, order.state]);

  const quoteFreightMutation = useQuoteOrderFreightMutation(
    liveUserId,
    merchantId,
  );

  const dirty =
    freightYuan.trim() !== baseline.freightYuan.trim() ||
    handlingTerms.trim() !== baseline.handlingTerms.trim() ||
    note.trim() !== baseline.note.trim();

  const combinedLen = combinedFreightNoteLength(handlingTerms, note);
  const remainingChars = FREIGHT_NOTE_MAX_LEN - combinedLen;
  const isNoteOverLimit = combinedLen > FREIGHT_NOTE_MAX_LEN;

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
    const trimmedTerms = handlingTerms.trim();
    const trimmedNote = note.trim();
    const nextCombinedLen = combinedFreightNoteLength(trimmedTerms, trimmedNote);
    if (nextCombinedLen > FREIGHT_NOTE_MAX_LEN) {
      setError(
        `装卸条款与补充说明合并后不能超过 ${FREIGHT_NOTE_MAX_LEN} 字（当前 ${nextCombinedLen} 字）`,
      );
      return;
    }
    setError("");
    try {
      const outcome = await quoteFreightMutation.submitAsync({
        order,
        freightCents,
        handlingTerms: trimmedTerms,
        note: trimmedNote,
      });
      if (!outcome.executed) return;
      const savedBaseline =
        outcome.data && outcome.data.freightNote !== undefined
          ? buildBaselineFromFields(
              outcome.data.freightCents,
              outcome.data.freightNote,
              outcome.data.state,
            )
          : {
              freightYuan: centsToYuanInput(freightCents),
              handlingTerms: trimmedTerms,
              note: trimmedNote,
            };
      setBaseline(savedBaseline);
      setFreightYuan(savedBaseline.freightYuan);
      setHandlingTerms(savedBaseline.handlingTerms);
      setNote(savedBaseline.note);
      onStateChange?.({ busy: false, dirty: false });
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
          <div
            data-testid="order-quote-note-counter"
            className={`mt-1 text-caption ${
              isNoteOverLimit ? "font-medium text-status-danger" : "text-ink-muted"
            }`}
          >
            {isNoteOverLimit
              ? `条款与补充说明合并已超出上限（${combinedLen} / ${FREIGHT_NOTE_MAX_LEN} 字，超出 ${Math.abs(remainingChars)} 字）`
              : `条款与补充说明合并计字：${combinedLen} / ${FREIGHT_NOTE_MAX_LEN} 字（剩余 ${remainingChars} 字）`}
          </div>
        </div>

        {error && <Alert type="error" showIcon title={error} />}

        <Space>
          <Button
            type="primary"
            disabled={!canQuoteFreight || isNoteOverLimit}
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
