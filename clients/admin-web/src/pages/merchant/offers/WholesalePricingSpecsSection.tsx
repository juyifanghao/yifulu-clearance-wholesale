import type { Dispatch } from "react";
import { Icon } from "../../../components/ui";
import { formatDiscountTag } from "./offerHelpers";
import type {
  WholesaleCreateFormAction,
  WholesaleCreateFormState,
} from "./wholesaleCreateFormReducer";

export interface WholesalePricingSpecsSectionProps {
  form: Pick<
    WholesaleCreateFormState,
    "publishMode" | "unit" | "tiers" | "specs"
  >;
  dispatch: Dispatch<WholesaleCreateFormAction>;
}

export function WholesalePricingSpecsSection({
  form,
  dispatch,
}: WholesalePricingSpecsSectionProps) {
  const { publishMode, unit, tiers, specs } = form;
  const basePriceNum = Number.parseFloat(tiers[0]?.unitPrice ?? "0");

  return (
    <>
      <div className="quote-editor-section">
        <div className="quote-tier-heading">
          <b>
            {publishMode === "BATCH" ? "默认阶梯批发价设置" : "阶梯批发价设置"}
          </b>
          <small>
            {publishMode === "BATCH"
              ? "各规格默认继承此阶梯价；填写独立首档价时，后续档位将按此折扣比例自动换算"
              : "设置多档批发折扣，鼓励采购商整箱大批量拿货"}
          </small>
        </div>
        <div className="quote-tier-editor">
          <div className="quote-tier-row is-head">
            <span>起批档位（{unit || "件"}）</span>
            <span>含税单价（元/{unit || "件"}）</span>
            <span />
          </div>
          {tiers.map((tier, index) => {
            const disc =
              index > 0
                ? formatDiscountTag(
                    basePriceNum,
                    Number.parseFloat(tier.unitPrice),
                  )
                : "";
            return (
              <div className="quote-tier-row" key={index}>
                {index === 0 ? (
                  <span className="quote-tier-base-badge">基准批发价</span>
                ) : (
                  <label className="quote-tier-input">
                    <small>满</small>
                    <input
                      value={tier.threshold}
                      inputMode="numeric"
                      aria-label={`新建第${index + 1}档数量`}
                      onChange={(e) =>
                        dispatch({
                          type: "UPDATE_TIER",
                          index,
                          patch: { threshold: e.target.value },
                        })
                      }
                    />
                  </label>
                )}
                <label className="quote-tier-input">
                  <small>¥</small>
                  <input
                    value={tier.unitPrice}
                    inputMode="decimal"
                    aria-label={`新建第${index + 1}档单价`}
                    onChange={(e) =>
                      dispatch({
                        type: "UPDATE_TIER",
                        index,
                        patch: { unitPrice: e.target.value },
                      })
                    }
                  />
                  {disc && <em className="tier-discount-tag">{disc}</em>}
                </label>
                <button
                  type="button"
                  className="quote-tier-delete"
                  disabled={index === 0}
                  aria-label={`移除第${index + 1}档`}
                  onClick={() => dispatch({ type: "REMOVE_TIER", index })}
                >
                  <Icon name="close" size={15} />
                </button>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          className="quote-add-tier"
          disabled={tiers.length >= 30}
          onClick={() => dispatch({ type: "ADD_TIER" })}
        >
          <Icon name="plus" size={15} />
          添加阶梯价档位
        </button>
      </div>

      {publishMode === "SINGLE" && (
        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>规格参数（选填，最多 10 项）</b>
            <small>同款不同规格在买家端详情页自动聚合展示</small>
          </div>
          <div className="merchant-kv-list">
            {specs.map((pair, idx) => (
              <div className="merchant-kv-row" key={idx}>
                <input
                  value={pair.key}
                  onChange={(e) =>
                    dispatch({
                      type: "UPDATE_SPEC",
                      index: idx,
                      patch: { key: e.target.value },
                    })
                  }
                  placeholder="规格名（如：容量 / 尺码）"
                  aria-label={`规格名${idx + 1}`}
                />
                <input
                  value={pair.value}
                  onChange={(e) =>
                    dispatch({
                      type: "UPDATE_SPEC",
                      index: idx,
                      patch: { value: e.target.value },
                    })
                  }
                  placeholder="规格值（如：500ml / 特硬五层）"
                  aria-label={`规格值${idx + 1}`}
                />
                <button
                  type="button"
                  className="quote-tier-delete"
                  onClick={() => dispatch({ type: "REMOVE_SPEC", index: idx })}
                  aria-label={`删除规格${idx + 1}`}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
          </div>
          {specs.length < 10 && (
            <button
              type="button"
              className="quote-add-tier"
              onClick={() => dispatch({ type: "ADD_SPEC" })}
            >
              <Icon name="plus" size={15} />
              添加规格属性
            </button>
          )}
        </div>
      )}
    </>
  );
}
