import { useState } from "react";
import { Alert, Button, Checkbox, Form, Input, Modal, Space, Tag } from "antd";
import {
  formatMerchantClientError,
  useCreateMerchantPickupPointMutation,
  useUpdateMerchantPickupPointMutation,
  type MerchantPickupPointItem,
} from "../../../queries/merchantQueries";

const BUSINESS_HOURS_PILLS = [
  "09:00-21:00",
  "08:30-18:00",
  "09:00-19:00",
  "全天 24 小时",
];

interface PickupPointFormValues {
  name: string;
  address: string;
  contactPhone: string;
  businessHours: string;
  enabled: boolean;
}

export function PickupPointModal({
  liveUserId,
  merchantId,
  mode,
  initial,
  onClose,
  onSaved,
}: {
  liveUserId?: string;
  merchantId: string;
  mode: "create" | "edit";
  initial?: MerchantPickupPointItem;
  onClose: () => void;
  onSaved: (item: MerchantPickupPointItem) => void;
}) {
  const [form] = Form.useForm<PickupPointFormValues>();
  const [error, setError] = useState("");

  const createMutation = useCreateMerchantPickupPointMutation(
    liveUserId,
    merchantId,
  );
  const updateMutation = useUpdateMerchantPickupPointMutation(
    liveUserId,
    merchantId,
  );

  const watchedHours =
    Form.useWatch("businessHours", form) ??
    initial?.businessHours ??
    "09:00-21:00";

  const isBusy = createMutation.isPending || updateMutation.isPending;

  const submit = async () => {
    if (isBusy) return;
    const vals = form.getFieldsValue();
    const name = (vals.name ?? "").trim();
    const address = (vals.address ?? "").trim();
    const contactPhone = (vals.contactPhone ?? "").trim();
    const businessHours = (vals.businessHours ?? "").trim();

    if (!name) {
      setError("请填写门店或自提网点名称");
      return;
    }
    if (!address) {
      setError("请填写详细提货地址");
      return;
    }
    if (!contactPhone) {
      setError("请填写门店联系电话");
      return;
    }

    setError("");
    try {
      if (mode === "create") {
        const outcome = await createMutation.submitAsync({
          merchantId,
          name,
          address,
          contactPhone,
          businessHours,
        });
        if (!outcome.executed) return;
        onSaved(outcome.data);
      } else if (initial) {
        const outcome = await updateMutation.submitAsync({
          pickupPointId: initial.id,
          name,
          address,
          contactPhone,
          businessHours,
          enabled: Boolean(vals.enabled),
        });
        if (!outcome.executed) return;
        onSaved(outcome.data);
      }
    } catch (cause) {
      setError(formatMerchantClientError(cause, "保存自提网点失败"));
    }
  };

  return (
    <Modal
      open
      title={mode === "create" ? "新增自提门店网点" : "编辑自提门店网点"}
      onCancel={() => !isBusy && onClose()}
      footer={null}
      destroyOnHidden
    >
      <Form<PickupPointFormValues>
        form={form}
        layout="vertical"
        initialValues={{
          name: initial?.name ?? "",
          address: initial?.address ?? "",
          contactPhone: initial?.contactPhone ?? "",
          businessHours: initial?.businessHours ?? "09:00-21:00",
          enabled: initial?.enabled ?? true,
        }}
        onValuesChange={() => setError("")}
        onFinish={() => void submit()}
      >
        <Form.Item name="name" label="门店 / 自提点名称" required>
          <Input
            placeholder="例如：深圳福田华强北一店 / 龙岗平湖二店"
            aria-label="自提网点名称"
          />
        </Form.Item>

        <Form.Item name="address" label="详细自提地址" required>
          <Input
            placeholder="请填写省市区街道门牌及提货窗口说明"
            aria-label="自提网点地址"
          />
        </Form.Item>

        <Form.Item name="contactPhone" label="门店联系电话" required>
          <Input
            placeholder="例如：0755-83001122"
            aria-label="自提网点电话"
          />
        </Form.Item>

        <div className="mb-3">
          <div className="mb-1.5 text-console font-medium text-ink-primary">
            营业与提货时间
          </div>
          <Space size={[6, 6]} wrap className="mb-2">
            {BUSINESS_HOURS_PILLS.map((pill) => (
              <Tag
                key={pill}
                color={watchedHours === pill ? "orange" : "default"}
                className="m-0 cursor-pointer select-none"
                onClick={() => form.setFieldsValue({ businessHours: pill })}
              >
                {pill}
              </Tag>
            ))}
          </Space>
          <Form.Item name="businessHours" noStyle>
            <Input
              placeholder="例如：09:00-21:00"
              aria-label="营业时间"
            />
          </Form.Item>
        </div>

        {mode === "edit" && (
          <Form.Item name="enabled" valuePropName="checked">
            <Checkbox>
              启用该自提门店（停用后新订单不可选，不影响已生成订单）
            </Checkbox>
          </Form.Item>
        )}

        {error && (
          <div className="mb-3">
            <Alert type="error" showIcon title={error} />
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button disabled={isBusy} onClick={onClose}>
            取消
          </Button>
          <Button type="primary" htmlType="submit" loading={isBusy}>
            {mode === "create" ? "确认创建门店" : "保存门店修改"}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}
