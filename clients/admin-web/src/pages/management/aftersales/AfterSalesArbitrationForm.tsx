import type { FormEvent } from "react";
import { Alert, Button, Card, Input, Segmented, Select, Space, Tag } from "antd";
import { formatMoneyFromCents } from "../../../domain/money";
import { shortCode } from "../../../utils/format";

const ARBITRATE_APPROVE_PRESETS = [
  "经核查双方举证凭证，买家反映的商品问题属实，支持买家售后诉求",
  "商品到货存在明显外观或运输损伤，裁决支持退货退款",
  "商家未能在规定时限内提供有效反证，按平台规则支持买家申诉",
];

const ARBITRATE_REJECT_PRESETS = [
  "买家提交的举证照片不足以证明商品存在质量缺陷，维持原审核结论",
  "该清仓批次下单前已明确披露此项成色瑕疵，不支持以此申请退换",
  "超出交易约定的售后受理范围，驳回本次争议申诉",
];

export function AfterSalesArbitrationForm({
  isSelfArbitration,
  canDecide,
  caseBusy,
  decidingReturnedGoods,
  isAmountBased = false,
  requestedLineCents,
  lineTitles,
  arbitratedAmountsYuan,
  decisionApprove,
  returnDisposition,
  decisionReason,
  onSelectApprove,
  onReturnDispositionChange,
  onArbitratedLineAmountYuanChange,
  onReasonChange,
  onSubmit,
}: {
  isSelfArbitration: boolean;
  canDecide: boolean;
  caseBusy: boolean;
  decidingReturnedGoods: boolean;
  isAmountBased?: boolean;
  requestedLineCents?: Record<string, number>;
  lineTitles?: Record<string, string>;
  arbitratedAmountsYuan?: Record<string, string>;
  decisionApprove: boolean;
  returnDisposition: "ACCEPT_RETURN" | "REQUIRE_RESHIP";
  decisionReason: string;
  onSelectApprove: (approve: boolean) => void;
  onReturnDispositionChange: (
    next: "ACCEPT_RETURN" | "REQUIRE_RESHIP",
  ) => void;
  onArbitratedLineAmountYuanChange?: (lineId: string, value: string) => void;
  onReasonChange: (next: string) => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const presets = decisionApprove
    ? ARBITRATE_APPROVE_PRESETS
    : ARBITRATE_REJECT_PRESETS;

  return (
    <Card
      size="small"
      title="平台争议裁决"
      className="border-line bg-canvas-subtle"
    >
      <form className="space-y-3" onSubmit={onSubmit}>
        {isSelfArbitration && (
          <Alert
            type="warning"
            showIcon
            title="当前账号与本单存在关联，请由其他客服处理。"
          />
        )}

        <Segmented<"approve" | "reject">
          block
          value={decisionApprove ? "approve" : "reject"}
          options={[
            { label: "支持买家", value: "approve" },
            { label: "驳回申诉", value: "reject" },
          ]}
          onChange={(val) => onSelectApprove(val === "approve")}
        />

        {decisionApprove && decidingReturnedGoods && (
          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              退货裁决
            </div>
            <Select
              value={returnDisposition}
              onChange={(val) => onReturnDispositionChange(val)}
              className="w-full"
              options={[
                {
                  label: "认定原退货有效，允许退款",
                  value: "ACCEPT_RETURN",
                },
                {
                  label: "要求买家在七天内重新寄回",
                  value: "REQUIRE_RESHIP",
                },
              ]}
            />
          </div>
        )}

        {decisionApprove &&
          isAmountBased &&
          requestedLineCents &&
          Object.keys(requestedLineCents).length > 0 && (
            <div className="space-y-2 rounded-lg border border-line bg-surface p-3">
              <div className="text-console font-medium text-ink-primary">
                平台核定最终赔付金额（每行须大于 0 且不超过原申请冻结金额）
              </div>
              {Object.entries(requestedLineCents).map(([lineId, maxCents]) => {
                const lineTitle =
                  lineTitles?.[lineId]?.trim() ||
                  `商品行 #${shortCode(lineId, 6)}`;
                return (
                  <div
                    key={lineId}
                    className="flex items-center justify-between gap-2 text-dense"
                  >
                    <div className="min-w-0 flex-1">
                      <div
                        className="truncate font-medium text-ink-primary"
                        title={lineTitle}
                      >
                        {lineTitle}
                      </div>
                      <div className="text-caption text-ink-secondary">
                        上限 {formatMoneyFromCents(maxCents)}
                      </div>
                    </div>
                    <Input
                      value={arbitratedAmountsYuan?.[lineId] ?? ""}
                      onChange={(e) =>
                        onArbitratedLineAmountYuanChange?.(lineId, e.target.value)
                      }
                      prefix="¥"
                      placeholder="核定金额（元）"
                      className="shrink-0"
                      style={{ width: 160 }}
                      aria-label={`仲裁核定金额 ${lineTitle}`}
                    />
                  </div>
                );
              })}
            </div>
          )}

        <div className="space-y-2">
          <div className="text-dense text-ink-muted">常用裁决依据：</div>
          <Space size={[6, 6]} wrap>
            {presets.map((preset) => (
              <Tag
                key={preset}
                color={decisionReason.trim() === preset ? "blue" : "default"}
                className="m-0 cursor-pointer"
                onClick={() => onReasonChange(preset)}
              >
                {preset}
              </Tag>
            ))}
          </Space>
          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              裁决说明 <span className="text-status-danger">*</span>
            </div>
            <Input.TextArea
              rows={3}
              maxLength={1000}
              value={decisionReason}
              onChange={(e) => onReasonChange(e.target.value)}
              placeholder="填写裁决依据"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            type="primary"
            danger={!decisionApprove}
            htmlType="submit"
            loading={caseBusy}
            disabled={!canDecide || isSelfArbitration}
            title={
              !canDecide
                ? "需争议裁决权限"
                : isSelfArbitration
                  ? "当前账号与本单存在关联，请由其他客服处理"
                  : undefined
            }
          >
            {decisionApprove ? "确认支持买家" : "确认驳回申诉"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
