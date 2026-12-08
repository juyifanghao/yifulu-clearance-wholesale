import { parseYuanToCents } from "../../../domain/money";
import { useMemo, useState } from "react";
import { CopyId, EmptyState, Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import { formatMerchantError } from "../merchantApi";
import {
  createMerchantMixedPolicy,
  type MerchantMixedPolicy,
  type MerchantWholesaleDetail,
} from "../api/merchantWholesaleApi";
import { UNIT_MAX_LENGTH, saveRecentCustomUnit } from "../../../domain/unitDictionary";
import { SupplierDrawer } from "../shared";
import { UnitFieldAssist } from "../shared/UnitFieldAssist";
import { WHOLESALE_UNIT_PILLS, formatMixedPolicySummary } from "./offerHelpers";

export function MixedBatchPolicyDrawer({
  merchantId,
  policies,
  offerDetails,
  canCreate,
  onPolicyCreated,
  onPublishWithPolicy,
  onClose,
}: {
  merchantId: string;
  policies: MerchantMixedPolicy[];
  offerDetails: Map<string, MerchantWholesaleDetail>;
  canCreate: boolean;
  onPolicyCreated: (policy: MerchantMixedPolicy) => void;
  onPublishWithPolicy: (policyId: string) => void;
  onClose: () => void;
}) {
  const [thresholdType, setThresholdType] = useState<"QUANTITY" | "AMOUNT">(
    "QUANTITY",
  );
  const [minimumInput, setMinimumInput] = useState("20");
  const [quantityUnit, setQuantityUnit] = useState("箱");
  const [waiveSkuMinimum, setWaiveSkuMinimum] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const dirty =
    thresholdType !== "QUANTITY" ||
    minimumInput !== "20" ||
    quantityUnit !== "箱" ||
    !waiveSkuMinimum;

  const boundCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const detail of offerDetails.values()) {
      if (detail.mixedGroupId) {
        counts.set(
          detail.mixedGroupId,
          (counts.get(detail.mixedGroupId) ?? 0) + 1,
        );
      }
    }
    return counts;
  }, [offerDetails]);

  const handleSubmit = async () => {
    if (!canCreate) {
      setError("当前岗位无创建混批规则权限或店铺尚未激活");
      return;
    }
    let minimumValue = 0;
    if (thresholdType === "QUANTITY") {
      const parsed = Number(minimumInput);
      if (!Number.isInteger(parsed) || parsed < 2) {
        setError("按件数混批的最低总数量须为大于等于 2 的整数");
        return;
      }
      if (!quantityUnit.trim()) {
        setError("请选择或填写混批统一计价单位（如：箱、件）");
        return;
      }
      minimumValue = parsed;
    } else {
      const cents = parseYuanToCents(minimumInput);
      if (cents === null || cents <= 0) {
        setError("按金额混批的最低货款金额须大于 0 元");
        return;
      }
      minimumValue = cents;
    }

    setError("");
    setCreating(true);
    try {
      const created = api.isLive()
        ? await createMerchantMixedPolicy({
            merchantId,
            thresholdType,
            minimum: minimumValue,
            waiveSkuMinimum,
            quantityUnit:
              thresholdType === "QUANTITY" ? quantityUnit.trim() : "",
          })
        : {
            id: `mix_${Date.now().toString(36)}`,
            version: 0,
            merchantId,
            thresholdType,
            minimum: minimumValue,
            waiveSkuMinimum,
            quantityUnit:
              thresholdType === "QUANTITY" ? quantityUnit.trim() : "",
            enabled: true,
          };
      onPolicyCreated(created);
      setMinimumInput(thresholdType === "QUANTITY" ? "20" : "1000");
    } catch (cause) {
      setError(formatMerchantError(cause, "创建同店混批规则失败"));
    } finally {
      setCreating(false);
    }
  };

  return (
    <SupplierDrawer
      title="同店混批规则设置"
      dirty={dirty}
      busy={creating}
      onClose={onClose}
      className="quote-editor-drawer mixed-policy-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>新建混批规则组</b>
          </div>

          <div className="quote-mode-options">
            <label>
              <input
                type="radio"
                checked={thresholdType === "QUANTITY"}
                onChange={() => {
                  setThresholdType("QUANTITY");
                  setMinimumInput("20");
                }}
              />
              <i />
              <span>按混批最低总件数</span>
            </label>
            <label>
              <input
                type="radio"
                checked={thresholdType === "AMOUNT"}
                onChange={() => {
                  setThresholdType("AMOUNT");
                  setMinimumInput("1000");
                }}
              />
              <i />
              <span>按混批最低总金额</span>
            </label>
          </div>

          <div className="quote-field-grid">
            {thresholdType === "QUANTITY" ? (
              <>
                <label className="supplier-form-field">
                  <span>
                    混批最低总数量 <em>*</em>
                  </span>
                  <div className="supplier-suffix-input">
                    <input
                      value={minimumInput}
                      inputMode="numeric"
                      onChange={(e) => setMinimumInput(e.target.value)}
                      aria-label="混批最低总数量"
                    />
                    <i>{quantityUnit || "件"}</i>
                  </div>
                </label>
                <div className="supplier-form-field">
                  <span>
                    统一计价单位 <em>*</em>
                  </span>
                  <input
                    value={quantityUnit}
                    maxLength={UNIT_MAX_LENGTH}
                    onChange={(e) => setQuantityUnit(e.target.value)}
                    onBlur={() => {
                      if (quantityUnit.trim()) {
                        saveRecentCustomUnit(
                          quantityUnit,
                          "wholesale",
                          WHOLESALE_UNIT_PILLS,
                        );
                      }
                    }}
                    placeholder="点击下方标签或输入（须与关联商品计价单位完全一致）"
                    aria-label="混批计价单位"
                  />
                  <UnitFieldAssist
                    value={quantityUnit}
                    builtInUnits={WHOLESALE_UNIT_PILLS}
                    storageScope="wholesale"
                    onSelectUnit={setQuantityUnit}
                    extraHint="支持任意自定义单位（≤30字符），请确保与参与本混批规则的各商品计价单位写法完全一致（如 kg 与 公斤 不可混用）。"
                  />
                </div>
              </>
            ) : (
              <label className="supplier-form-field supplier-field-span-2">
                <span>
                  混批最低货款总金额（元，不含运费） <em>*</em>
                </span>
                <div className="supplier-prefix-input">
                  <i>¥</i>
                  <input
                    value={minimumInput}
                    inputMode="decimal"
                    onChange={(e) => setMinimumInput(e.target.value)}
                    placeholder="例如：1000"
                    aria-label="混批最低总金额"
                  />
                </div>
              </label>
            )}
          </div>

          <label className="merchant-check-chip merchant-inline-toggle">
            <input
              type="checkbox"
              checked={waiveSkuMinimum}
              onChange={(e) => setWaiveSkuMinimum(e.target.checked)}
            />
            <span>达标后免单款起批限制</span>
          </label>

          <div className="merchant-action-pair">
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canCreate || creating}
              onClick={() => void handleSubmit()}
            >
              {creating ? "保存中…" : "保存新增混批规则"}
            </button>
          </div>
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>已启用混批规则 ({policies.length})</b>
          </div>
          {policies.length === 0 ? (
            <EmptyState
              title="暂未配置同店混批规则"
              desc="在上方创建按总件数或按总金额混批规则后，发布同款多规格商品时可直接选用"
            />
          ) : (
            <div className="mixed-policy-list">
              {policies.map((policy) => {
                const boundCount = boundCountMap.get(policy.id) ?? 0;
                return (
                  <div className="mixed-policy-card" key={policy.id}>
                    <div>
                      <div className="mixed-policy-title">
                        <b>{formatMixedPolicySummary(policy)}</b>
                        <i
                          className={`supplier-status-pill tone-${
                            policy.enabled ? "green" : "gray"
                          }`}
                        >
                          {policy.enabled ? "生效中" : "已停用"}
                        </i>
                      </div>
                      <small>
                        规则编号 <CopyId id={policy.id} /> · 当前已关联{" "}
                        {boundCount} 款商品
                      </small>
                    </div>
                    {canCreate && policy.enabled && (
                      <button
                        type="button"
                        className="supplier-outline-button supplier-btn-xs"
                        onClick={() => onPublishWithPolicy(policy.id)}
                      >
                        用此规则批量发品
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>

      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={creating}
          onClick={onClose}
        >
          关闭
        </button>
      </div>
    </SupplierDrawer>
  );
}
