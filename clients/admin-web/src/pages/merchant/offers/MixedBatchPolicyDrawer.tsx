import { useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Empty,
  Form,
  Input,
  InputNumber,
  Segmented,
  Tag,
} from "antd";
import { CopyId } from "../../../components/primitives";
import { parseYuanToCents } from "../../../domain/money";
import {
  UNIT_MAX_LENGTH,
  saveRecentCustomUnit,
} from "../../../domain/unitDictionary";
import {
  formatMerchantClientError,
  useCreateMixedBatchPolicyMutation,
  type MerchantMixedPolicy,
  type MerchantWholesaleDetail,
} from "../../../queries/merchantQueries";
import { UnitFieldAssist } from "../shared/UnitFieldAssist";
import { OfferDrawer } from "./OfferDrawer";
import { WHOLESALE_UNIT_PILLS, formatMixedPolicySummary } from "./offerHelpers";

interface MixedPolicyFormValues {
  thresholdType: "QUANTITY" | "AMOUNT";
  minimumQty: number | null;
  minimumAmountYuan: string;
  quantityUnit: string;
  waiveSkuMinimum: boolean;
}

export function MixedBatchPolicyDrawer({
  liveUserId,
  merchantId,
  policies,
  offerDetails,
  hasMoreOffers = false,
  canCreate,
  readOnlyReason,
  onPolicyCreated,
  onPublishWithPolicy,
  onClose,
}: {
  liveUserId?: string;
  merchantId: string;
  policies: MerchantMixedPolicy[];
  offerDetails: Map<string, MerchantWholesaleDetail>;
  hasMoreOffers?: boolean;
  canCreate: boolean;
  readOnlyReason?: string;
  onPolicyCreated?: (policy: MerchantMixedPolicy) => void;
  onPublishWithPolicy: (policyId: string) => void;
  onClose: () => void;
}) {
  const [form] = Form.useForm<MixedPolicyFormValues>();
  const [error, setError] = useState("");
  const [formDirty, setFormDirty] = useState(false);

  const thresholdType =
    Form.useWatch("thresholdType", form) ?? "QUANTITY";
  const quantityUnit = Form.useWatch("quantityUnit", form) ?? "箱";

  const createPolicyMutation = useCreateMixedBatchPolicyMutation(
    liveUserId,
    merchantId,
  );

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

  const handleSubmit = async (values: MixedPolicyFormValues) => {
    if (!canCreate) {
      setError("当前岗位无创建混批规则权限或店铺尚未激活");
      return;
    }

    let minimumValue = 0;
    if (values.thresholdType === "QUANTITY") {
      const parsed = Number(values.minimumQty);
      if (!Number.isInteger(parsed) || parsed < 2) {
        setError("按件数混批的最低总数量须为大于等于 2 的整数");
        return;
      }
      if (!values.quantityUnit?.trim()) {
        setError("请选择或填写混批统一计价单位（如：箱、件）");
        return;
      }
      minimumValue = parsed;
    } else {
      const rawAmount = String(values.minimumAmountYuan ?? "").trim();
      if (/^\d+\.\d{3,}$/.test(rawAmount)) {
        setError("按金额混批的最低货款金额最多支持两位小数");
        return;
      }
      if (!/^\d+(?:\.\d{1,2})?$/.test(rawAmount)) {
        setError("按金额混批的最低货款金额须大于 0 元，且最多两位小数");
        return;
      }
      const cents = parseYuanToCents(rawAmount);
      if (cents === null || cents <= 0) {
        setError("按金额混批的最低货款金额须大于 0 元");
        return;
      }
      minimumValue = cents;
    }

    setError("");
    try {
      const outcome = await createPolicyMutation.submitAsync({
        merchantId,
        thresholdType: values.thresholdType,
        minimum: minimumValue,
        waiveSkuMinimum: Boolean(values.waiveSkuMinimum),
        quantityUnit:
          values.thresholdType === "QUANTITY"
            ? values.quantityUnit.trim()
            : "",
      });
      if (!outcome.executed) return;
      onPolicyCreated?.(outcome.data);
      setFormDirty(false);
      form.setFieldsValue({
        minimumQty: 20,
        minimumAmountYuan: "1000",
      });
    } catch (cause) {
      setError(formatMerchantClientError(cause, "创建同店混批规则失败"));
    }
  };

  return (
    <OfferDrawer
      open
      size="large"
      title="同店混批规则设置"
      dirty={canCreate && formDirty}
      busy={createPolicyMutation.isPending}
      error={error}
      onClose={onClose}
      footer={({ requestClose }) => (
        <div className="flex items-center justify-end gap-2">
          <Button
            disabled={createPolicyMutation.isPending}
            onClick={requestClose}
          >
            关闭
          </Button>
        </div>
      )}
    >
      <div className="space-y-4">
        {!canCreate && (
          <Alert
            type="warning"
            showIcon
            title={
              readOnlyReason || "当前岗位无创建混批规则权限或店铺未营业，仅支持只读查看"
            }
          />
        )}

        <Card
          size="small"
          title="新建混批规则组"
          className="border-line shadow-2xs"
        >
          <Form<MixedPolicyFormValues>
            form={form}
            layout="vertical"
            initialValues={{
              thresholdType: "QUANTITY",
              minimumQty: 20,
              minimumAmountYuan: "1000",
              quantityUnit: "箱",
              waiveSkuMinimum: true,
            }}
            onValuesChange={() => {
              if (canCreate) setFormDirty(true);
              if (error) setError("");
            }}
            onFinish={(vals) => void handleSubmit(vals)}
          >
            <Form.Item name="thresholdType" label="混批门槛计算方式">
              <Segmented<"QUANTITY" | "AMOUNT">
                block
                disabled={!canCreate}
                options={[
                  { label: "按混批最低总件数", value: "QUANTITY" },
                  { label: "按混批最低总金额", value: "AMOUNT" },
                ]}
              />
            </Form.Item>

            {thresholdType === "QUANTITY" ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Form.Item
                  name="minimumQty"
                  label="混批最低总数量"
                  required
                >
                  <InputNumber
                    min={2}
                    step={1}
                    precision={0}
                    disabled={!canCreate}
                    className="w-full"
                    style={{ width: "100%" }}
                    aria-label="混批最低总数量"
                    suffix={
                      <span
                        className="inline-block max-w-[5.5rem] truncate align-bottom"
                        title={quantityUnit || "件"}
                      >
                        {quantityUnit || "件"}
                      </span>
                    }
                  />
                </Form.Item>

                <Form.Item
                  name="quantityUnit"
                  label="统一计价单位"
                  required
                >
                  <Input
                    maxLength={UNIT_MAX_LENGTH}
                    disabled={!canCreate}
                    aria-label="混批计价单位"
                    placeholder="须与关联商品计价单位完全一致"
                    onBlur={() => {
                      const cur = form.getFieldValue("quantityUnit");
                      if (typeof cur === "string" && cur.trim()) {
                        saveRecentCustomUnit(
                          cur,
                          "wholesale",
                          WHOLESALE_UNIT_PILLS,
                        );
                      }
                    }}
                  />
                </Form.Item>

                <div className="-mt-2 sm:col-span-2">
                  <UnitFieldAssist
                    value={quantityUnit}
                    builtInUnits={WHOLESALE_UNIT_PILLS}
                    storageScope="wholesale"
                    disabled={!canCreate}
                    onSelectUnit={(nextUnit) => {
                      if (!canCreate) return;
                      setFormDirty(true);
                      setError("");
                      form.setFieldsValue({ quantityUnit: nextUnit });
                    }}
                    extraHint="支持任意自定义单位（≤30字符），请确保与参与本混批规则的各商品计价单位写法完全一致。"
                  />
                </div>
              </div>
            ) : (
              <Form.Item
                name="minimumAmountYuan"
                label="混批最低货款总金额（元，不含运费）"
                required
              >
                <Input
                  prefix="¥"
                  maxLength={14}
                  disabled={!canCreate}
                  inputMode="decimal"
                  placeholder="例如：1000"
                  aria-label="混批最低总金额"
                />
              </Form.Item>
            )}

            <Form.Item name="waiveSkuMinimum" valuePropName="checked">
              <Checkbox disabled={!canCreate}>达标后免单款起批限制</Checkbox>
            </Form.Item>

            <Button
              type="primary"
              htmlType="submit"
              disabled={!canCreate}
              loading={createPolicyMutation.isPending}
            >
              保存新增混批规则
            </Button>
          </Form>
        </Card>

        <Card
          size="small"
          title={`已启用混批规则 (${policies.length})`}
          className="border-line shadow-2xs"
        >
          {policies.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <div className="space-y-1 py-1">
                  <div className="text-console font-medium text-ink-secondary">
                    暂未配置同店混批规则
                  </div>
                  <div className="text-dense text-ink-muted">
                    在上方创建按总件数或按总金额混批规则后，发布同款多规格商品时可直接选用
                  </div>
                </div>
              }
            />
          ) : (
            <div className="space-y-2.5">
              {policies.map((policy) => {
                const boundCount = boundCountMap.get(policy.id) ?? 0;
                return (
                  <div
                    key={policy.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-canvas-subtle px-3.5 py-2.5"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-console font-semibold text-ink-primary">
                          {formatMixedPolicySummary(policy)}
                        </strong>
                        <Tag
                          color={policy.enabled ? "success" : "default"}
                          variant="filled"
                          className="m-0"
                        >
                          {policy.enabled ? "生效中" : "已停用"}
                        </Tag>
                      </div>
                      <div className="text-caption text-ink-muted">
                        规则编号 <CopyId id={policy.id} /> ·{" "}
                        {hasMoreOffers ? (
                          <>
                            已加载商品中已关联 <strong>{boundCount}+</strong>{" "}
                            款（仅统计已加载）
                          </>
                        ) : (
                          <>
                            当前已关联 <strong>{boundCount}</strong> 款商品
                          </>
                        )}
                      </div>
                    </div>

                    {canCreate && policy.enabled && (
                      <Button
                        size="small"
                        onClick={() => onPublishWithPolicy(policy.id)}
                      >
                        用此规则批量发品
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </OfferDrawer>
  );
}
