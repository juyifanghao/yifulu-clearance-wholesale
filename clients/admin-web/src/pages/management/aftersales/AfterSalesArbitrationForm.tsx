import type { FormEvent } from "react";
import { PresetReasonPills } from "../../../components/Overlays";
import { Icon } from "../../../components/ui";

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
  decisionApprove,
  returnDisposition,
  decisionReason,
  onSelectApprove,
  onReturnDispositionChange,
  onReasonChange,
  onSubmit,
}: {
  isSelfArbitration: boolean;
  canDecide: boolean;
  caseBusy: boolean;
  decidingReturnedGoods: boolean;
  decisionApprove: boolean;
  returnDisposition: "ACCEPT_RETURN" | "REQUIRE_RESHIP";
  decisionReason: string;
  onSelectApprove: (approve: boolean) => void;
  onReturnDispositionChange: (
    next: "ACCEPT_RETURN" | "REQUIRE_RESHIP",
  ) => void;
  onReasonChange: (next: string) => void;
  onSubmit: (event: FormEvent) => void;
}) {
  return (
    <form className="arbitration-box mt-14" onSubmit={onSubmit}>
      <div className="form-section-title section-title-top">平台争议裁决</div>
      {isSelfArbitration && (
        <div className="section-tip tip-orange">
          <Icon name="alert" size={17} />
          <span>当前账号与本单存在关联，请由其他客服处理。</span>
        </div>
      )}
      <div className="segmented modal-segmented">
        <button
          type="button"
          className={decisionApprove ? "selected" : ""}
          onClick={() => onSelectApprove(true)}
        >
          支持买家
        </button>
        <button
          type="button"
          className={!decisionApprove ? "selected" : ""}
          onClick={() => onSelectApprove(false)}
        >
          驳回申诉
        </button>
      </div>
      {decisionApprove && decidingReturnedGoods && (
        <label className="form-field mt-10">
          <span>退货裁决</span>
          <select
            value={returnDisposition}
            onChange={(event) =>
              onReturnDispositionChange(
                event.target.value === "REQUIRE_RESHIP"
                  ? "REQUIRE_RESHIP"
                  : "ACCEPT_RETURN",
              )
            }
          >
            <option value="ACCEPT_RETURN">认定原退货有效，允许退款</option>
            <option value="REQUIRE_RESHIP">要求买家在七天内重新寄回</option>
          </select>
        </label>
      )}
      <div className="mt-12">
        <PresetReasonPills
          options={
            decisionApprove
              ? ARBITRATE_APPROVE_PRESETS
              : ARBITRATE_REJECT_PRESETS
          }
          value={decisionReason}
          onSelect={onReasonChange}
          label="常用裁决依据："
        />
        <label className="form-field mt-10">
          <span>
            裁决说明 <em>*</em>
          </span>
          <textarea
            rows={3}
            value={decisionReason}
            onChange={(e) => onReasonChange(e.target.value)}
            placeholder="填写裁决依据"
          />
        </label>
      </div>
      <div className="category-form-actions">
        <button
          type="submit"
          className={`btn ${decisionApprove ? "btn-primary" : "btn-danger"}`}
          disabled={caseBusy || !canDecide || isSelfArbitration}
          title={
            !canDecide
              ? "需争议裁决权限"
              : isSelfArbitration
                ? "当前账号与本单存在关联，请由其他客服处理"
                : undefined
          }
        >
          {caseBusy
            ? "提交中…"
            : decisionApprove
              ? "确认支持买家"
              : "确认驳回申诉"}
        </button>
      </div>
    </form>
  );
}
