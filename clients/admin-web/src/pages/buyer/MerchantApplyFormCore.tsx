import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Form, Input, Select, Space, Tag } from "antd";
import { ConsoleEvidenceUpload } from "../../components/console/ConsoleEvidenceUpload";
import { ConsoleThemeProvider } from "../../components/theme/ConsoleThemeProvider";
import {
  useMerchantAllCategoriesQuery,
  useMerchantQualificationQuery,
  useSubmitMerchantOnboardingMutation,
} from "../../queries/merchantQueries";
import type { CategoryOption, LiveUser, ToastMessage } from "../../types";
import { translateStorefrontError } from "../storefront/storefrontApi";
import { categoryNameOf } from "../storefront/storefrontFormat";

const FALLBACK_CATEGORIES: CategoryOption[] = [
  { code: "GENERAL", name: "日用百货" },
  { code: "HARDWARE", name: "五金工具" },
  { code: "PACKAGING", name: "包装耗材" },
  { code: "OFFICE", name: "办公文具" },
  { code: "EQUIPMENT", name: "商用设备" },
];

interface MerchantApplyFormValues {
  legalName: string;
  categories: string[];
}

export function MerchantApplyFormCore({
  rejectedMerchantId,
  initialMerchantName = "",
  onApplied,
  onNotify,
  onSubmittingChange,
}: {
  rejectedMerchantId?: string;
  initialMerchantName?: string;
  onApplied: (updatedUser: LiveUser) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onSubmittingChange?: (submitting: boolean) => void;
}) {
  const isResubmit = Boolean(rejectedMerchantId);
  const [form] = Form.useForm<MerchantApplyFormValues>();
  const [qualificationFile, setQualificationFile] = useState<File | null>(null);
  const [userEdited, setUserEdited] = useState(false);
  const [error, setError] = useState("");

  const categoriesQuery = useMerchantAllCategoriesQuery();
  const qualificationQuery = useMerchantQualificationQuery(
    undefined,
    rejectedMerchantId,
    isResubmit,
  );
  const submitOnboardingMutation = useSubmitMerchantOnboardingMutation();

  useEffect(() => {
    onSubmittingChange?.(submitOnboardingMutation.isPending);
    return () => {
      onSubmittingChange?.(false);
    };
  }, [onSubmittingChange, submitOnboardingMutation.isPending]);

  const availableCategories = useMemo(
    () =>
      categoriesQuery.data && categoriesQuery.data.length > 0
        ? categoriesQuery.data
        : FALLBACK_CATEGORIES,
    [categoriesQuery.data],
  );

  useEffect(() => {
    const raw = qualificationQuery.data;
    if (!raw || userEdited) return;
    const patch: Partial<MerchantApplyFormValues> = {};
    if (raw.legalName.trim()) {
      patch.legalName = raw.legalName.trim();
    }
    if (raw.categories.length > 0) {
      patch.categories = raw.categories;
    }
    if (Object.keys(patch).length > 0) {
      form.setFieldsValue(patch);
    }
  }, [form, qualificationQuery.data, userEdited]);

  const watchedCategories =
    Form.useWatch("categories", form) ?? ["GENERAL"];
  const existingQualificationRef =
    qualificationQuery.data?.qualificationRef ?? "";
  const rejectionReason = qualificationQuery.data?.reason ?? "";

  const toggleCategoryChip = (code: string) => {
    if (submitOnboardingMutation.isPending) return;
    const cur = form.getFieldValue("categories") as string[] | undefined;
    const base = Array.isArray(cur) ? cur : [];
    const next = base.includes(code)
      ? base.filter((item) => item !== code)
      : [...base, code];
    setUserEdited(true);
    setError("");
    form.setFieldsValue({ categories: next });
  };

  const handleSubmit = async () => {
    const vals = form.getFieldsValue();
    const legalName = (vals.legalName ?? "").trim();
    const selectedCategories = Array.isArray(vals.categories)
      ? vals.categories.filter(Boolean)
      : [];

    if (!isResubmit && !legalName) {
      setError("请填写营业执照上的企业或个体工商户名称");
      return;
    }
    if (!isResubmit && legalName.length > 120) {
      setError("名称不能为空且长度不能超过 120 个字符");
      return;
    }
    if (selectedCategories.length === 0) {
      setError("请至少选择一个主营商品类目");
      return;
    }
    if (!qualificationFile && !existingQualificationRef) {
      setError("请上传清晰的营业执照照片");
      return;
    }

    setError("");
    try {
      const outcome = await submitOnboardingMutation.submitAsync({
        isResubmit,
        rejectedMerchantId,
        legalName,
        categories: selectedCategories,
        existingQualificationRef,
        qualificationFile,
      });
      if (!outcome.executed) return;
      onNotify(
        isResubmit
          ? "入驻资料已重新提交审核，请留意审核结果"
          : "开店入驻申请已提交，审核通过后即可发布商品",
        "success",
      );
      onApplied(outcome.data);
    } catch (cause) {
      setError(
        translateStorefrontError(
          cause,
          isResubmit
            ? "重新提交入驻资料失败，请稍后重试"
            : "提交开店申请失败，请稍后重试",
        ),
      );
    }
  };

  return (
    <ConsoleThemeProvider surface="merchant">
      <Form<MerchantApplyFormValues>
        form={form}
        layout="vertical"
        initialValues={{
          legalName: initialMerchantName,
          categories: ["GENERAL"],
        }}
        onValuesChange={() => {
          setUserEdited(true);
          setError("");
        }}
        onFinish={() => void handleSubmit()}
      >
        {isResubmit && (
          <div className="mb-4">
            {qualificationQuery.isError ? (
              <Alert
                type="error"
                showIcon
                role="alert"
                title="原入驻资质与审核意见加载失败，暂时无法沿用原营业执照，请点击重试或重新上传营业执照。"
                description={translateStorefrontError(
                  qualificationQuery.error,
                  "服务暂时不可用，请稍后重试",
                )}
                action={
                  <Button
                    size="small"
                    loading={qualificationQuery.isFetching}
                    onClick={() => void qualificationQuery.refetch()}
                  >
                    重试加载
                  </Button>
                }
              />
            ) : (
              <Alert
                type="warning"
                showIcon
                role="status"
                title="上次入驻申请未通过审核，请核对修改后重新提交"
                description={
                  qualificationQuery.isPending
                    ? "正在同步审核意见…"
                    : rejectionReason
                      ? `审核意见：${rejectionReason}`
                      : "请补充或更换清晰的营业执照资质并确认经营类目。"
                }
              />
            )}
          </div>
        )}

        <Form.Item
          name="legalName"
          label={`企业 / 个体工商户名称${isResubmit ? "" : ""}`}
          required={!isResubmit}
        >
          <Input
            maxLength={120}
            disabled={isResubmit || submitOnboardingMutation.isPending}
            aria-label="企业或个体名称"
            placeholder="例如：金华精工塑料包装制品厂"
          />
        </Form.Item>

        <Form.Item
          name="categories"
          label="主营商品类目（可多选）"
          required
        >
          <Select
            mode="multiple"
            allowClear
            disabled={submitOnboardingMutation.isPending}
            aria-label="主营类目选择"
            placeholder="请选择主营商品类目"
            options={availableCategories.map((cat) => ({
              value: cat.code,
              label: categoryNameOf(cat.code, availableCategories),
            }))}
          />
        </Form.Item>

        <Space size={[6, 6]} wrap className="-mt-2 mb-4">
          {availableCategories.map((cat) => {
            const active = watchedCategories.includes(cat.code);
            return (
              <Tag
                key={cat.code}
                color={active ? "orange" : "default"}
                className={`m-0 select-none ${
                  submitOnboardingMutation.isPending
                    ? "cursor-not-allowed opacity-50"
                    : "cursor-pointer"
                }`}
                onClick={() => toggleCategoryChip(cat.code)}
              >
                {categoryNameOf(cat.code, availableCategories)}
              </Tag>
            );
          })}
        </Space>

        <div className="mb-4">
          <div className="mb-1.5 text-console font-medium text-ink-primary">
            {!isResubmit ? (
              <>
                营业执照照片 <span className="text-status-danger">*</span>
              </>
            ) : qualificationQuery.isError ? (
              "营业执照照片（原件读取失败，请重试加载或重新上传）"
            ) : qualificationQuery.isPending || existingQualificationRef ? (
              "营业执照照片（选填，不上传沿用原件）"
            ) : (
              <>
                营业执照照片 <span className="text-status-danger">*</span>
              </>
            )}
          </div>
          <ConsoleEvidenceUpload
            value={qualificationFile}
            acceptMode="image"
            disabled={submitOnboardingMutation.isPending}
            title={
              isResubmit
                ? "点击或拖拽上传新的营业执照照片"
                : "点击或拖拽上传营业执照照片"
            }
            hint={
              isResubmit && qualificationQuery.isError
                ? "原营业执照读取失败，请先点击上方“重试加载”，或直接上传新的营业执照照片（JPG / PNG / WebP，不超过 2MB）"
                : isResubmit && existingQualificationRef
                  ? "支持 JPG / PNG / WebP（不超过 2MB），不上传将沿用原照片"
                  : "支持 JPG / PNG / WebP，单个文件不超过 2MB"
            }
            onChange={(file) => {
              setQualificationFile(file);
              setError("");
            }}
          />
        </div>

        {error && (
          <div className="mb-3">
            <Alert type="error" showIcon title={error} />
          </div>
        )}

        <Button
          type="primary"
          htmlType="submit"
          block
          size="large"
          disabled={isResubmit && qualificationQuery.isPending}
          loading={submitOnboardingMutation.isPending}
        >
          {isResubmit ? "重新提交开店审核" : "提交免费开店申请"}
        </Button>
      </Form>
    </ConsoleThemeProvider>
  );
}
