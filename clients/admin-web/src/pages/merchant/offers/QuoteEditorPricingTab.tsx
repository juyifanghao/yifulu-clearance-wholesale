import type { Dispatch } from "react";
import { Icon } from "../../../components/ui";
import { formatDiscountTag } from "./offerHelpers";
import type { QuoteEditorAction, QuoteTierDraft } from "./quoteEditorModel";

export interface QuoteEditorPricingTabProps {
  mode: "SINGLE" | "TIER";
  visibleDrafts: QuoteTierDraft[];
  totalTierCount: number;
  minOrderQty: string;
  purchaseStep: string;
  unit: string;
  fallbackPrice: number;
  dispatch: Dispatch<QuoteEditorAction>;
}

export function QuoteEditorPricingTab({
  mode,
  visibleDrafts,
  totalTierCount,
  minOrderQty,
  purchaseStep,
  unit,
  fallbackPrice,
  dispatch,
}: QuoteEditorPricingTabProps) {
  const basePriceNum = Number.parseFloat(visibleDrafts[0]?.unitPrice ?? "0");

  return (
    <>
      <div className="quote-editor-section">
        <h3>报价模式</h3>
        <div className="quote-mode-options">
          <label>
            <input
              type="radio"
              checked={mode === "SINGLE"}
              onChange={() => dispatch({ type: "SET_MODE", mode: "SINGLE" })}
            />
            <i />
            <span>一口批发价</span>
          </label>
          <label>
            <input
              type="radio"
              checked={mode === "TIER"}
              onChange={() => dispatch({ type: "SET_MODE", mode: "TIER" })}
            />
            <i />
            <span>多档阶梯价</span>
          </label>
        </div>
        <div className="quote-tier-heading">
          <b>{mode === "TIER" ? "阶梯批发价" : "基准批发价"}</b>
          <small>阶梯数量递增，高档位单价不高于前一档</small>
        </div>
        <div className="quote-tier-editor">
          <div className="quote-tier-row is-head">
            <span>起批档位（{unit}）</span>
            <span>单价（元/{unit}）</span>
            <span />
          </div>
          {visibleDrafts.map((tier, index) => {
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
                      aria-label={`第${index + 1}档起订数量`}
                      onChange={(event) =>
                        dispatch({
                          type: "UPDATE_TIER",
                          index,
                          field: "threshold",
                          value: event.target.value,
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
                    aria-label={`第${index + 1}档单价`}
                    onChange={(event) =>
                      dispatch({
                        type: "UPDATE_TIER",
                        index,
                        field: "unitPrice",
                        value: event.target.value,
                      })
                    }
                  />
                  {disc && <em className="tier-discount-tag">{disc}</em>}
                </label>
                <button
                  type="button"
                  className="quote-tier-delete"
                  onClick={() => dispatch({ type: "REMOVE_TIER", index })}
                  aria-label={`删除第${index + 1}档`}
                  disabled={index === 0 || mode === "SINGLE"}
                >
                  <Icon name="close" size={15} />
                </button>
              </div>
            );
          })}
        </div>
        {mode === "TIER" && (
          <button
            type="button"
            className="quote-add-tier"
            onClick={() => dispatch({ type: "ADD_TIER", fallbackPrice })}
            disabled={totalTierCount >= 30}
          >
            <Icon name="plus" size={15} />
            添加阶梯
          </button>
        )}
      </div>

      <div className="quote-editor-section quote-field-grid">
        <label className="supplier-form-field">
          <span>
            最小起批量 <em>*</em>
          </span>
          <div className="supplier-suffix-input">
            <input
              value={minOrderQty}
              inputMode="numeric"
              onChange={(event) =>
                dispatch({ type: "SET_MIN_ORDER_QTY", value: event.target.value })
              }
            />
            <i>{unit}</i>
          </div>
        </label>
        <label className="supplier-form-field">
          <span>
            加购步长 <em>*</em>
          </span>
          <div className="supplier-suffix-input">
            <input
              value={purchaseStep}
              inputMode="numeric"
              onChange={(event) =>
                dispatch({ type: "SET_PURCHASE_STEP", value: event.target.value })
              }
            />
            <i>{unit}</i>
          </div>
        </label>
      </div>
    </>
  );
}
