import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Descriptions,
  Divider,
  Input,
  Popconfirm,
  Select,
  Space,
  Tag,
} from "antd";
import { FREIGHT_MODE_LABEL } from "../../../constants/domainLabels";
import {
  centsToYuanInput,
  formatMoneyFromCents,
  formatStorefrontYuan,
  parseYuanToCents,
} from "../../../domain/money";
import type {
  FreightPolicyRequestDTO,
  FreightPolicyResponseDTO,
  StorefrontFreightConfigResponseDTO,
} from "../../../generated/contracts";
import {
  flattenInfinitePages,
  formatMerchantClientError,
  useMerchantClearanceLotsQuery,
  useMerchantWholesaleCatalogQuery,
  useSaveStorefrontFreightPolicyMutation,
} from "../../../queries/merchantQueries";
import type { ToastMessage } from "../../../types";

const FREIGHT_MODE_OPTIONS = [
  { value: "FIXED", label: "固定运费" },
  { value: "FREE", label: "卖家包邮" },
  { value: "PER_UNIT", label: "按件阶梯运费" },
  { value: "BY_WEIGHT", label: "按毛重阶梯运费" },
  { value: "FREIGHT_COLLECT", label: "专线运费到付" },
  { value: "NEGOTIATED_FREIGHT", label: "大宗协商运费" },
];

interface FreightFormState {
  mode: string;
  fixedFeeYuan: string;
  firstUnits: string;
  firstFeeYuan: string;
  nextUnits: string;
  nextFeeYuan: string;
  unitGrossWeightGrams: string;
  firstWeightGrams: string;
  stepWeightGrams: string;
  stepFeeYuan: string;
  estimatedMinYuan: string;
  estimatedMaxYuan: string;
  logisticsNote: string;
  handlingTerms: string;
}

const DEFAULT_FORM_STATE: FreightFormState = {
  mode: "FIXED",
  fixedFeeYuan: "0.00",
  firstUnits: "1",
  firstFeeYuan: "10.00",
  nextUnits: "1",
  nextFeeYuan: "2.00",
  unitGrossWeightGrams: "1000",
  firstWeightGrams: "1000",
  stepWeightGrams: "1000",
  stepFeeYuan: "5.00",
  estimatedMinYuan: "80.00",
  estimatedMaxYuan: "150.00",
  logisticsNote: "",
  handlingTerms: "",
};

function policyToFormState(policy?: FreightPolicyResponseDTO | null): FreightFormState {
  if (!policy || !policy.mode) {
    return { ...DEFAULT_FORM_STATE };
  }
  return {
    mode: policy.mode,
    fixedFeeYuan:
      policy.fixedFeeCents != null
        ? centsToYuanInput(policy.fixedFeeCents)
        : DEFAULT_FORM_STATE.fixedFeeYuan,
    firstUnits:
      policy.firstUnits != null
        ? String(policy.firstUnits)
        : DEFAULT_FORM_STATE.firstUnits,
    firstFeeYuan:
      policy.firstFeeCents != null
        ? centsToYuanInput(policy.firstFeeCents)
        : DEFAULT_FORM_STATE.firstFeeYuan,
    nextUnits:
      policy.nextUnits != null
        ? String(policy.nextUnits)
        : DEFAULT_FORM_STATE.nextUnits,
    nextFeeYuan:
      policy.nextFeeCents != null
        ? centsToYuanInput(policy.nextFeeCents)
        : DEFAULT_FORM_STATE.nextFeeYuan,
    unitGrossWeightGrams:
      policy.unitGrossWeightGrams != null
        ? String(policy.unitGrossWeightGrams)
        : DEFAULT_FORM_STATE.unitGrossWeightGrams,
    firstWeightGrams:
      policy.firstWeightGrams != null
        ? String(policy.firstWeightGrams)
        : DEFAULT_FORM_STATE.firstWeightGrams,
    stepWeightGrams:
      policy.stepWeightGrams != null
        ? String(policy.stepWeightGrams)
        : DEFAULT_FORM_STATE.stepWeightGrams,
    stepFeeYuan:
      policy.stepFeeCents != null
        ? centsToYuanInput(policy.stepFeeCents)
        : DEFAULT_FORM_STATE.stepFeeYuan,
    estimatedMinYuan:
      policy.estimatedMinCents != null
        ? centsToYuanInput(policy.estimatedMinCents)
        : "",
    estimatedMaxYuan:
      policy.estimatedMaxCents != null
        ? centsToYuanInput(policy.estimatedMaxCents)
        : "",
    logisticsNote: policy.logisticsNote ?? "",
    handlingTerms: policy.handlingTerms ?? "",
  };
}

function parsePositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function parseNonNegativeCents(raw: string): number | null {
  const cents = parseYuanToCents(raw);
  return cents !== null && cents >= 0 ? cents : null;
}

export function buildFreightPolicyPayload(
  form: FreightFormState,
): { ok: true; payload: FreightPolicyRequestDTO } | { ok: false; error: string } {
  const mode = form.mode;
  if (mode === "FREE") {
    return { ok: true, payload: { mode: "FREE" } };
  }
  if (mode === "FIXED") {
    const fixedFeeCents = parseNonNegativeCents(form.fixedFeeYuan);
    if (fixedFeeCents === null) {
      return { ok: false, error: "请填写有效的非负固定运费金额（元）" };
    }
    return { ok: true, payload: { mode: "FIXED", fixedFeeCents } };
  }
  if (mode === "PER_UNIT") {
    const firstUnits = parsePositiveInt(form.firstUnits);
    const firstFeeCents = parseNonNegativeCents(form.firstFeeYuan);
    const nextUnits = parsePositiveInt(form.nextUnits);
    const nextFeeCents = parseNonNegativeCents(form.nextFeeYuan);
    if (
      firstUnits === null ||
      firstFeeCents === null ||
      nextUnits === null ||
      nextFeeCents === null
    ) {
      return {
        ok: false,
        error: "按件阶梯运费需填写正整数首件/续件数量及非负金额（元）",
      };
    }
    return {
      ok: true,
      payload: {
        mode: "PER_UNIT",
        firstUnits,
        firstFeeCents,
        nextUnits,
        nextFeeCents,
      },
    };
  }
  if (mode === "BY_WEIGHT") {
    const unitGrossWeightGrams = parsePositiveInt(form.unitGrossWeightGrams);
    const firstWeightGrams = parsePositiveInt(form.firstWeightGrams);
    const firstFeeCents = parseNonNegativeCents(form.firstFeeYuan);
    const stepWeightGrams = parsePositiveInt(form.stepWeightGrams);
    const stepFeeCents = parseNonNegativeCents(form.stepFeeYuan);
    if (
      unitGrossWeightGrams === null ||
      firstWeightGrams === null ||
      firstFeeCents === null ||
      stepWeightGrams === null ||
      stepFeeCents === null
    ) {
      return {
        ok: false,
        error: "按重阶梯运费需填写正整数单件毛重/首重/续重（克）及非负金额（元）",
      };
    }
    return {
      ok: true,
      payload: {
        mode: "BY_WEIGHT",
        unitGrossWeightGrams,
        firstWeightGrams,
        firstFeeCents,
        stepWeightGrams,
        stepFeeCents,
      },
    };
  }
  if (mode === "FREIGHT_COLLECT") {
    const minTrimmed = form.estimatedMinYuan.trim();
    const maxTrimmed = form.estimatedMaxYuan.trim();
    const estimatedMinCents = minTrimmed
      ? parseNonNegativeCents(minTrimmed)
      : null;
    const estimatedMaxCents = maxTrimmed
      ? parseNonNegativeCents(maxTrimmed)
      : null;
    if (
      (minTrimmed && estimatedMinCents === null) ||
      (maxTrimmed && estimatedMaxCents === null)
    ) {
      return { ok: false, error: "预估到付运费区间金额格式无效" };
    }
    if (
      estimatedMinCents !== null &&
      estimatedMaxCents !== null &&
      estimatedMaxCents < estimatedMinCents
    ) {
      return { ok: false, error: "预估到付最高运费不能低于最低运费" };
    }
    const logisticsNote = form.logisticsNote.trim();
    if (!logisticsNote) {
      return { ok: false, error: "专线运费到付模式必须填写专线物流与到付说明" };
    }
    if (logisticsNote.length > 300) {
      return { ok: false, error: "专线物流与到付说明不能超过 300 字" };
    }
    return {
      ok: true,
      payload: {
        mode: "FREIGHT_COLLECT",
        estimatedMinCents,
        estimatedMaxCents,
        logisticsNote,
      },
    };
  }
  if (mode === "NEGOTIATED_FREIGHT") {
    const handlingTerms = form.handlingTerms.trim();
    if (!handlingTerms) {
      return {
        ok: false,
        error: "大宗协商运费模式必须填写装卸、叉车或吊装责任条款说明",
      };
    }
    if (handlingTerms.length > 300) {
      return {
        ok: false,
        error: "装卸、叉车或吊装责任条款说明不能超过 300 字",
      };
    }
    return {
      ok: true,
      payload: {
        mode: "NEGOTIATED_FREIGHT",
        handlingTerms,
      },
    };
  }
  return { ok: false, error: "不支持的运费模式" };
}

function summarizePolicy(policy?: FreightPolicyResponseDTO | null): string {
  if (!policy || !policy.mode) {
    return "未单独配置（沿用商品各自固定运费）";
  }
  const label = FREIGHT_MODE_LABEL[policy.mode] ?? policy.mode;
  if (policy.mode === "FIXED") {
    return `${label} · ${formatMoneyFromCents(policy.fixedFeeCents ?? 0)}`;
  }
  if (policy.mode === "FREE") {
    return `${label} · 线上 ¥0.00`;
  }
  if (policy.mode === "PER_UNIT") {
    return `${label} · 首 ${policy.firstUnits ?? 1} 件 ${formatMoneyFromCents(policy.firstFeeCents ?? 0)}，每续 ${policy.nextUnits ?? 1} 件加 ${formatMoneyFromCents(policy.nextFeeCents ?? 0)}`;
  }
  if (policy.mode === "BY_WEIGHT") {
    return `${label} · 单件 ${policy.unitGrossWeightGrams ?? 0}g，首重 ${policy.firstWeightGrams ?? 0}g ${formatMoneyFromCents(policy.firstFeeCents ?? 0)}，每续 ${policy.stepWeightGrams ?? 0}g 加 ${formatMoneyFromCents(policy.stepFeeCents ?? 0)}`;
  }
  if (policy.mode === "FREIGHT_COLLECT") {
    const hasMin = policy.estimatedMinCents != null;
    const hasMax = policy.estimatedMaxCents != null;
    const range =
      hasMin && hasMax
        ? `预估 ¥${formatStorefrontYuan(policy.estimatedMinCents)}~¥${formatStorefrontYuan(policy.estimatedMaxCents)}`
        : hasMin
          ? `预估 ¥${formatStorefrontYuan(policy.estimatedMinCents)} 起`
          : hasMax
            ? `预估不超过 ¥${formatStorefrontYuan(policy.estimatedMaxCents)}`
            : "线下结算给物流商";
    return `${label} · ${range}${policy.logisticsNote ? `（${policy.logisticsNote}）` : ""}`;
  }
  if (policy.mode === "NEGOTIATED_FREIGHT") {
    return `${label} · 下单锁库待商家核价${policy.handlingTerms ? `（${policy.handlingTerms}）` : ""}`;
  }
  return label;
}

export function StorefrontFreightPolicyCard({
  liveUserId,
  merchantId,
  freightConfig,
  canEdit,
  canReadCatalog = canEdit,
  loading,
  hasLoadError,
  onRetry,
  onNotify,
}: {
  liveUserId?: string;
  merchantId: string;
  freightConfig?: StorefrontFreightConfigResponseDTO | null;
  canEdit: boolean;
  canReadCatalog?: boolean;
  loading: boolean;
  hasLoadError: boolean;
  onRetry?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [targetListingId, setTargetListingId] = useState("");
  const [formState, setFormState] = useState<FreightFormState>(() =>
    policyToFormState(freightConfig?.defaultPolicy),
  );
  const [error, setError] = useState("");
  const [removingListingId, setRemovingListingId] = useState<string | null>(
    null,
  );

  const saveFreightPolicyMutation = useSaveStorefrontFreightPolicyMutation(
    liveUserId,
    merchantId,
  );
  const catalogQueryEnabled =
    Boolean(merchantId) && canReadCatalog && !hasLoadError;
  const wholesaleCatalogQuery = useMerchantWholesaleCatalogQuery(
    liveUserId,
    merchantId,
    { enabled: catalogQueryEnabled, canReadInventory: false },
  );
  const clearanceLotsQuery = useMerchantClearanceLotsQuery(
    liveUserId,
    merchantId,
    { enabled: catalogQueryEnabled, canReadInventory: false },
  );

  useEffect(() => {
    if (!targetListingId.trim()) {
      setFormState(policyToFormState(freightConfig?.defaultPolicy));
    }
  }, [freightConfig?.defaultPolicy, targetListingId]);

  const listingEntries = Object.entries(freightConfig?.listingPolicies ?? {});
  const { listingOptions, listingTitleById } = useMemo(() => {
    const titleMap = new Map<string, string>();
    const options: Array<{ value: string; label: string }> = [
      { value: "", label: "全店默认运费策略（未单独覆盖的商品均生效）" },
    ];
    const seen = new Set<string>([""]);
    const wholesaleItems = flattenInfinitePages(
      wholesaleCatalogQuery.data?.pages,
    );
    for (const item of wholesaleItems) {
      const id = item.listingId || item.id;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const skuSuffix = item.skuCode ? ` · ${item.skuCode}` : "";
      const displayTitle = `[批发] ${item.title}${skuSuffix}`;
      titleMap.set(id, displayTitle);
      options.push({ value: id, label: displayTitle });
    }
    const clearanceItems = (clearanceLotsQuery.data?.pages ?? []).flatMap(
      (page) => page.items,
    );
    for (const item of clearanceItems) {
      const id = item.listingId || item.lotId;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const displayTitle = `[清仓] ${item.title}`;
      titleMap.set(id, displayTitle);
      options.push({ value: id, label: displayTitle });
    }
    for (const [lid] of listingEntries) {
      if (!seen.has(lid)) {
        seen.add(lid);
        options.push({ value: lid, label: `已配置商品 (${lid})` });
      }
    }
    return { listingOptions: options, listingTitleById: titleMap };
  }, [
    wholesaleCatalogQuery.data?.pages,
    clearanceLotsQuery.data?.pages,
    listingEntries,
  ]);
  const disabled = !canEdit || loading || hasLoadError;
  const listingDisplayLabel = (lid: string) =>
    listingTitleById.get(lid) ?? lid;

  const patchForm = (patch: Partial<FreightFormState>) => {
    setError("");
    setFormState((prev) => ({ ...prev, ...patch }));
  };

  const handleSave = async () => {
    if (disabled) return;
    const built = buildFreightPolicyPayload(formState);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError("");
    const trimmedListing = targetListingId.trim();
    try {
      const outcome = await saveFreightPolicyMutation.submitAsync(
        trimmedListing
          ? {
              merchantId,
              listingId: trimmedListing,
              policy: built.payload,
            }
          : {
              merchantId,
              defaultPolicy: built.payload,
            },
      );
      if (!outcome.executed) return;
      onNotify(
        trimmedListing
          ? `已保存商品「${listingDisplayLabel(trimmedListing)}」的专属运费策略`
          : "店铺默认运费策略已保存生效",
        "success",
      );
      if (trimmedListing) {
        setTargetListingId("");
      }
    } catch (cause) {
      setError(formatMerchantClientError(cause, "保存运费策略失败"));
    }
  };

  const handleRemoveListingOverride = async (listingId: string) => {
    if (disabled) return;
    setRemovingListingId(listingId);
    setError("");
    try {
      const outcome = await saveFreightPolicyMutation.submitAsync({
        merchantId,
        listingId,
        removeListingPolicy: true,
      });
      if (!outcome.executed) return;
      if (targetListingId.trim() === listingId) {
        setTargetListingId("");
        setFormState(policyToFormState(freightConfig?.defaultPolicy));
      }
      onNotify(
        `已移除商品「${listingDisplayLabel(listingId)}」的单独运费覆盖`,
        "info",
      );
    } catch (cause) {
      setError(formatMerchantClientError(cause, "移除商品运费覆盖失败"));
    } finally {
      setRemovingListingId(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="merchant-freight-policy-panel">
      <Alert
        type="info"
        showIcon
        title="六模式运费与大宗协商运费说明"
        description="门店自提订单始终免线上运费且无需协商锁单；专线运费到付会在结算页明确提示线下付给物流商（严防误认包邮）；大宗协商运费下单后将锁定库存并进入「待核定运费」状态，待您核定运费并经买家确认后才开放支付。"
      />

      {hasLoadError ? (
        <Alert
          type="error"
          showIcon
          title="读取店铺运费策略失败，已禁止保存以防覆盖历史配置"
          description="请重新加载当前生效的运费规则后再修改保存，避免覆盖线上配置。"
          action={
            onRetry ? (
              <Button size="small" onClick={onRetry}>
                重新加载
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Descriptions bordered size="small" column={1}>
          <Descriptions.Item label="当前店铺默认运费策略">
            <Tag color="blue" variant="filled" className="m-0">
              {summarizePolicy(freightConfig?.defaultPolicy)}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="单商品独立覆盖规则">
            {listingEntries.length === 0 ? (
              <span className="text-ink-muted">
                暂无单商品覆盖（所有商品均按店铺默认策略或商品自带固定运费计算）
              </span>
            ) : (
              <div className="space-y-1.5">
                {listingEntries.map(([lid, pol]) => (
                  <div
                    key={lid}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-canvas-subtle px-2.5 py-1.5"
                  >
                    <div className="text-dense">
                      <strong className="text-ink-primary">
                        {listingDisplayLabel(lid)}
                      </strong>
                      <span className="ml-2 text-ink-secondary">
                        {summarizePolicy(pol)}
                      </span>
                    </div>
                    <Space size={6}>
                      <Button
                        size="small"
                        disabled={disabled}
                        onClick={() => {
                          setTargetListingId(lid);
                          setFormState(policyToFormState(pol));
                        }}
                      >
                        编辑
                      </Button>
                      <Popconfirm
                        title="确认移除该商品的专属运费覆盖？"
                        description="移除后该商品将立即恢复沿用全店默认运费策略。"
                        okText="确认移除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        disabled={disabled || removingListingId === lid}
                        onConfirm={() => void handleRemoveListingOverride(lid)}
                      >
                        <Button
                          size="small"
                          danger
                          disabled={disabled}
                          loading={removingListingId === lid}
                        >
                          移除
                        </Button>
                      </Popconfirm>
                    </Space>
                  </div>
                ))}
              </div>
            )}
          </Descriptions.Item>
        </Descriptions>
      )}

      <Divider className="my-2" />

      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="freight-policy-mode"
              className="mb-1 block text-dense font-medium text-ink-primary"
            >
              运费模式
            </label>
            <Select
              id="freight-policy-mode"
              aria-label="运费模式"
              className="w-full"
              disabled={disabled}
              value={formState.mode}
              options={FREIGHT_MODE_OPTIONS}
              onChange={(val) => patchForm({ mode: val })}
            />
          </div>
          <div>
            <label
              htmlFor="freight-policy-listing-id"
              className="mb-1 block text-dense font-medium text-ink-primary"
            >
              生效范围（默认全店生效，也可选择指定商品单独覆盖）
            </label>
            <Select
              id="freight-policy-listing-id"
              aria-label="单品运费覆盖商品选择"
              className="w-full"
              showSearch
              allowClear
              optionFilterProp="label"
              loading={
                catalogQueryEnabled &&
                (wholesaleCatalogQuery.isPending ||
                  clearanceLotsQuery.isPending)
              }
              disabled={disabled}
              value={targetListingId}
              placeholder="选择全店默认策略，或搜索选择本店商品单独覆盖"
              options={listingOptions}
              onChange={(val) => {
                setError("");
                const nextId = typeof val === "string" ? val : "";
                setTargetListingId(nextId);
                if (!nextId) {
                  setFormState(policyToFormState(freightConfig?.defaultPolicy));
                } else {
                  const existingOverride =
                    freightConfig?.listingPolicies?.[nextId];
                  setFormState(
                    policyToFormState(
                      existingOverride ?? freightConfig?.defaultPolicy,
                    ),
                  );
                }
              }}
            />
          </div>
        </div>

        {formState.mode === "FIXED" && (
          <div className="max-w-xs">
            <label
              htmlFor="freight-fixed-yuan"
              className="mb-1 block text-dense font-medium text-ink-primary"
            >
              固定运费金额（元）
            </label>
            <Input
              id="freight-fixed-yuan"
              aria-label="固定运费金额"
              disabled={disabled}
              value={formState.fixedFeeYuan}
              placeholder="例如：15.00"
              onChange={(e) => patchForm({ fixedFeeYuan: e.target.value })}
            />
          </div>
        )}

        {formState.mode === "FREE" && (
          <Alert
            type="success"
            showIcon
            title="卖家包邮：快递/物流配送线上运费统一计为 ¥0.00"
          />
        )}

        {formState.mode === "PER_UNIT" && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-dense font-medium text-ink-primary">
                首件数量
              </label>
              <Input
                aria-label="首件数量"
                disabled={disabled}
                value={formState.firstUnits}
                onChange={(e) => patchForm({ firstUnits: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-dense font-medium text-ink-primary">
                首件运费（元）
              </label>
              <Input
                aria-label="首件运费"
                disabled={disabled}
                value={formState.firstFeeYuan}
                onChange={(e) => patchForm({ firstFeeYuan: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-dense font-medium text-ink-primary">
                续件步长
              </label>
              <Input
                aria-label="续件步长"
                disabled={disabled}
                value={formState.nextUnits}
                onChange={(e) => patchForm({ nextUnits: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-dense font-medium text-ink-primary">
                每续运费（元）
              </label>
              <Input
                aria-label="每续运费"
                disabled={disabled}
                value={formState.nextFeeYuan}
                onChange={(e) => patchForm({ nextFeeYuan: e.target.value })}
              />
            </div>
          </div>
        )}

        {formState.mode === "BY_WEIGHT" && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
            <div>
              <label className="mb-1 block text-dense font-medium text-ink-primary">
                单件毛重（克）
              </label>
              <Input
                aria-label="单件毛重克"
                disabled={disabled}
                value={formState.unitGrossWeightGrams}
                onChange={(e) =>
                  patchForm({ unitGrossWeightGrams: e.target.value })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-dense font-medium text-ink-primary">
                首重（克）
              </label>
              <Input
                aria-label="首重克"
                disabled={disabled}
                value={formState.firstWeightGrams}
                onChange={(e) =>
                  patchForm({ firstWeightGrams: e.target.value })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-dense font-medium text-ink-primary">
                首重运费（元）
              </label>
              <Input
                aria-label="首重运费"
                disabled={disabled}
                value={formState.firstFeeYuan}
                onChange={(e) => patchForm({ firstFeeYuan: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-dense font-medium text-ink-primary">
                续重步长（克）
              </label>
              <Input
                aria-label="续重步长克"
                disabled={disabled}
                value={formState.stepWeightGrams}
                onChange={(e) => patchForm({ stepWeightGrams: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-dense font-medium text-ink-primary">
                每续重运费（元）
              </label>
              <Input
                aria-label="续重运费"
                disabled={disabled}
                value={formState.stepFeeYuan}
                onChange={(e) => patchForm({ stepFeeYuan: e.target.value })}
              />
            </div>
          </div>
        )}

        {formState.mode === "FREIGHT_COLLECT" && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-dense font-medium text-ink-primary">
                  预估到付最低运费（元，选填）
                </label>
                <Input
                  aria-label="预估到付最低运费"
                  disabled={disabled}
                  value={formState.estimatedMinYuan}
                  placeholder="例如：80.00"
                  onChange={(e) =>
                    patchForm({ estimatedMinYuan: e.target.value })
                  }
                />
              </div>
              <div>
                <label className="mb-1 block text-dense font-medium text-ink-primary">
                  预估到付最高运费（元，选填）
                </label>
                <Input
                  aria-label="预估到付最高运费"
                  disabled={disabled}
                  value={formState.estimatedMaxYuan}
                  placeholder="例如：150.00"
                  onChange={(e) =>
                    patchForm({ estimatedMaxYuan: e.target.value })
                  }
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-dense font-medium text-ink-primary">
                专线物流与到付说明 *
              </label>
              <Input.TextArea
                rows={2}
                aria-label="专线物流说明"
                disabled={disabled}
                maxLength={300}
                showCount
                value={formState.logisticsNote}
                placeholder="例如：德邦/安能专线物流直达，货到后由买家现场按实际运费结算给承运物流商"
                onChange={(e) => patchForm({ logisticsNote: e.target.value })}
              />
            </div>
          </div>
        )}

        {formState.mode === "NEGOTIATED_FREIGHT" && (
          <div>
            <label className="mb-1 block text-dense font-medium text-ink-primary">
              装卸 / 叉车 / 吊装责任条款说明 *
            </label>
            <Input.TextArea
              rows={3}
              aria-label="装卸条款说明"
              disabled={disabled}
              maxLength={300}
              showCount
              value={formState.handlingTerms}
              placeholder="例如：整车专车发运，卖家负责出库装车，买家负责到厂卸货及叉车/吊装费用"
              onChange={(e) => patchForm({ handlingTerms: e.target.value })}
            />
          </div>
        )}

        {error && <Alert type="error" showIcon title={error} />}

        <Space>
          <Button
            type="primary"
            disabled={disabled}
            loading={saveFreightPolicyMutation.isPending}
            onClick={() => void handleSave()}
          >
            {targetListingId.trim() ? "保存单品运费覆盖" : "保存店铺运费策略"}
          </Button>
          {targetListingId.trim() && (
            <Button
              disabled={saveFreightPolicyMutation.isPending || disabled}
              onClick={() => {
                setTargetListingId("");
                setFormState(policyToFormState(freightConfig?.defaultPolicy));
                setError("");
              }}
            >
              返回全店默认
            </Button>
          )}
        </Space>
      </div>
    </div>
  );
}
