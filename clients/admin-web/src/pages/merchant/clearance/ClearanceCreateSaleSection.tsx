import type { Dispatch } from "react";
import { Icon, formatCategory } from "../../../components/ui";
import type { CategoryOption } from "../../../types";
import { UNIT_MAX_LENGTH, saveRecentCustomUnit } from "../../../domain/unitDictionary";
import { UnitFieldAssist } from "../shared/UnitFieldAssist";
import { CLEARANCE_UNIT_PILLS } from "./clearanceHelpers";
import type {
  ClearanceCreateFormAction,
  ClearanceCreateFormState,
} from "./clearanceCreateModel";

export function ClearanceCreateSaleSection({
  form,
  selectableCategories,
  dispatch,
}: {
  form: ClearanceCreateFormState;
  selectableCategories: CategoryOption[];
  dispatch: Dispatch<ClearanceCreateFormAction>;
}) {
  return (
    <>
      <div className="quote-editor-section">
        <h3>售卖方式</h3>
        <div className="quote-mode-options">
          <label>
            <input
              type="radio"
              checked={form.saleMode === "PIECE"}
              onChange={() =>
                dispatch({ type: "SET_FIELD", patch: { saleMode: "PIECE" } })
              }
            />
            <i />
            <span>按件销售（同款逐件购买）</span>
          </label>
          <label>
            <input
              type="radio"
              checked={form.saleMode === "TAKE_ALL"}
              onChange={() =>
                dispatch({ type: "SET_FIELD", patch: { saleMode: "TAKE_ALL" } })
              }
            />
            <i />
            <span>整批打包（一单打包买断）</span>
          </label>
        </div>

        <div className="quote-field-grid">
          <label className="supplier-form-field supplier-field-span-2">
            <span>
              清仓标题 <em>*</em>
            </span>
            <input
              value={form.title}
              onChange={(e) =>
                dispatch({
                  type: "SET_FIELD",
                  patch: { title: e.target.value },
                })
              }
              placeholder={
                form.saleMode === "TAKE_ALL"
                  ? "例如：门店升级撤场商用冷柜与不锈钢货架整批转让"
                  : "例如：全新尾货铝合金折叠梯 5 步加厚款清仓"
              }
              aria-label="清仓批次标题"
            />
          </label>
          <label className="supplier-form-field">
            <span>
              所属分类 <em>*</em>
            </span>
            <select
              value={form.category}
              onChange={(e) =>
                dispatch({
                  type: "SET_FIELD",
                  patch: { category: e.target.value },
                })
              }
              aria-label="清仓批次分类"
            >
              {selectableCategories.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name || formatCategory(c.code)}
                </option>
              ))}
            </select>
          </label>
          <label className="supplier-form-field">
            <span>
              {form.saleMode === "TAKE_ALL"
                ? "整批打包总价（元）"
                : "单件清仓价（元）"}{" "}
              <em>*</em>
            </span>
            <div className="supplier-prefix-input">
              <i>¥</i>
              <input
                value={form.priceYuan}
                inputMode="decimal"
                onChange={(e) =>
                  dispatch({
                    type: "SET_FIELD",
                    patch: { priceYuan: e.target.value },
                  })
                }
                aria-label="清仓价格"
              />
            </div>
          </label>
          {form.saleMode === "PIECE" && (
            <>
              <label className="supplier-form-field">
                <span>
                  可售数量 <em>*</em>
                </span>
                <div className="supplier-suffix-input">
                  <input
                    value={form.initialStock}
                    inputMode="numeric"
                    aria-label="清仓初始库存"
                    onChange={(e) =>
                      dispatch({
                        type: "SET_FIELD",
                        patch: { initialStock: e.target.value },
                      })
                    }
                  />
                  <i>{form.pieceUnit || "件"}</i>
                </div>
              </label>
              <div className="supplier-form-field">
                <span>
                  计价单位 <em>*</em>
                </span>
                <input
                  value={form.pieceUnit}
                  maxLength={UNIT_MAX_LENGTH}
                  onChange={(e) =>
                    dispatch({
                      type: "SET_FIELD",
                      patch: { pieceUnit: e.target.value },
                    })
                  }
                  onBlur={() => {
                    if (form.pieceUnit.trim()) {
                      saveRecentCustomUnit(
                        form.pieceUnit,
                        "clearance",
                        CLEARANCE_UNIT_PILLS,
                      );
                    }
                  }}
                  placeholder="点击下方标签或直接输入自定义单位（如：台、件、组、公斤）"
                  aria-label="按件资产单位"
                />
                <UnitFieldAssist
                  value={form.pieceUnit}
                  builtInUnits={CLEARANCE_UNIT_PILLS}
                  storageScope="clearance"
                  onSelectUnit={(next) =>
                    dispatch({
                      type: "SET_FIELD",
                      patch: { pieceUnit: next },
                    })
                  }
                />
              </div>
            </>
          )}
        </div>
        <label className="merchant-check-chip merchant-inline-toggle">
          <input
            type="checkbox"
            checked={form.negotiable}
            onChange={(e) =>
              dispatch({
                type: "SET_FIELD",
                patch: { negotiable: e.target.checked },
              })
            }
          />
          <span>支持买家在线议价</span>
        </label>
      </div>

      {form.saleMode === "TAKE_ALL" && (
        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>整批包含物品明细</b>
            <small>只需填写物品名称、数量与单位</small>
          </div>
          <div className="merchant-asset-list">
            {form.bundleAssets.map((row, index) => (
              <div className="merchant-asset-row is-simple" key={index}>
                <input
                  value={row.name}
                  onChange={(e) =>
                    dispatch({
                      type: "UPDATE_BUNDLE_ROW",
                      index,
                      patch: { name: e.target.value },
                    })
                  }
                  placeholder="物品名称（如：立式双门冷柜 500L）"
                  aria-label={`资产行${index + 1}名称`}
                />
                <input
                  value={row.quantity}
                  inputMode="numeric"
                  onChange={(e) =>
                    dispatch({
                      type: "UPDATE_BUNDLE_ROW",
                      index,
                      patch: { quantity: e.target.value },
                    })
                  }
                  placeholder="数量"
                  aria-label={`资产行${index + 1}数量`}
                />
                <input
                  value={row.unit}
                  onChange={(e) =>
                    dispatch({
                      type: "UPDATE_BUNDLE_ROW",
                      index,
                      patch: { unit: e.target.value },
                    })
                  }
                  placeholder="单位"
                  aria-label={`资产行${index + 1}单位`}
                />
                <button
                  type="button"
                  className="quote-tier-delete"
                  disabled={form.bundleAssets.length <= 1}
                  onClick={() =>
                    dispatch({ type: "REMOVE_BUNDLE_ROW", index })
                  }
                  aria-label={`删除资产行${index + 1}`}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="quote-add-tier"
            onClick={() => dispatch({ type: "ADD_BUNDLE_ROW" })}
          >
            <Icon name="plus" size={15} />
            添加一项物品
          </button>
        </div>
      )}
    </>
  );
}
