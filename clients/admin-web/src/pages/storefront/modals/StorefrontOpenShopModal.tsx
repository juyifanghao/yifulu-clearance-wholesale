import { useEffect, useMemo, useState, type FormEvent } from "react";
import { BRAND } from "../../../generated/brand";
import { resolveMerchantEntry } from "../../../domain/merchantEntry";
import {
  useStorefrontCategoriesQuery,
  useStorefrontOnboardingQualificationQuery,
  useStorefrontSubmitOnboardingMutation,
} from "../../../queries/storefrontQueries";
import type { CategoryOption, LiveUser, ToastMessage } from "../../../types";
import {
  SF_ALERT_ERROR,
  SF_ALERT_NOTICE,
  SF_BTN_PRIMARY,
  SF_INPUT,
  StorefrontDialog,
} from "../StorefrontPrimitives";
import { SingleImageUploadCard } from "../StorefrontWidgets";
import { translateStorefrontError } from "../storefrontApi";
import { categoryNameOf } from "../storefrontFormat";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  isFactorySellerEnabled,
  type StorefrontCapabilities,
} from "../storefrontTypes";

const FALLBACK_CATEGORIES: CategoryOption[] = [
  { code: "GENERAL", name: "日用百货" },
  { code: "HARDWARE", name: "五金工具" },
  { code: "PACKAGING", name: "包装耗材" },
  { code: "OFFICE", name: "办公文具" },
  { code: "EQUIPMENT", name: "商用设备" },
];

export function StorefrontOpenShopModal({
  open,
  user = null,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  onClose,
  onApplied,
  onNotify,
}: {
  open: boolean;
  user?: LiveUser | null;
  capabilities?: StorefrontCapabilities;
  onClose: () => void;
  onApplied: (updatedUser: LiveUser) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const factoryEnabled = isFactorySellerEnabled(capabilities);
  const rejectedMerchant = resolveMerchantEntry(user).ownerRejectedMerchant;
  const rejectedMerchantId = rejectedMerchant?.id;
  const isResubmit = Boolean(rejectedMerchantId);

  const [legalName, setLegalName] = useState(rejectedMerchant?.name ?? "");
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    "GENERAL",
  ]);
  const [qualificationFile, setQualificationFile] = useState<File | null>(null);
  const [userEdited, setUserEdited] = useState(false);
  const [error, setError] = useState("");

  const categoriesQuery = useStorefrontCategoriesQuery("ALL");
  const qualificationQuery = useStorefrontOnboardingQualificationQuery(
    user?.id,
    rejectedMerchantId,
    open && isResubmit,
  );
  const submitOnboardingMutation = useStorefrontSubmitOnboardingMutation(
    user?.id,
  );

  const availableCategories = useMemo(
    () =>
      categoriesQuery.data && categoriesQuery.data.length > 0
        ? categoriesQuery.data
        : FALLBACK_CATEGORIES,
    [categoriesQuery.data],
  );

  useEffect(() => {
    if (!open) return;
    setLegalName(rejectedMerchant?.name ?? "");
    setSelectedCategories(["GENERAL"]);
    setQualificationFile(null);
    setUserEdited(false);
    setError("");
  }, [open, rejectedMerchant?.name]);

  useEffect(() => {
    const raw = qualificationQuery.data;
    if (!raw || userEdited) return;
    if (raw.legalName.trim()) {
      setLegalName(raw.legalName.trim());
    }
    if (raw.categories.length > 0) {
      setSelectedCategories(raw.categories);
    }
  }, [qualificationQuery.data, userEdited]);

  const existingQualificationRef =
    qualificationQuery.data?.qualificationRef ?? "";
  const rejectionReason = qualificationQuery.data?.reason ?? "";

  const toggleCategory = (code: string) => {
    setUserEdited(true);
    setError("");
    setSelectedCategories((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = legalName.trim();
    const cleanCats = selectedCategories.filter(Boolean);

    if (!isResubmit && !trimmedName) {
      setError("请填写营业执照上的企业或个体工商户名称");
      return;
    }
    if (!isResubmit && trimmedName.length > 120) {
      setError("名称不能为空且长度不能超过 120 个字符");
      return;
    }
    if (cleanCats.length === 0) {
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
        legalName: trimmedName,
        categories: cleanCats,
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

  const isCooperationOnly = !capabilities.externalMerchantEntryEnabled;

  if (isCooperationOnly) {
    return (
      <StorefrontDialog
        open={open}
        onClose={onClose}
        ariaLabel="设备回收与供货合作"
        title="设备回收 / 源头供货合作"
        closeLabel="关闭合作咨询窗口"
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4 overflow-y-auto p-5 text-console text-ink-secondary">
          <div className={SF_ALERT_NOTICE}>
            <strong className="block font-semibold text-ink-storefront">
              当前为平台自营直采专场，暂不开放第三方自主开店
            </strong>
            <p className="mt-1 text-dense">
              若您有企业撤场设备整批处置、仓库尾货清仓或源头工厂直供货源，欢迎直接对接{BRAND.brandName}自营采销团队快速评估收购或代发合作。
            </p>
          </div>
          <dl className="space-y-2.5 rounded-xl border border-line bg-canvas-subtle p-4 text-dense">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">设备回收 / 供货对接</dt>
              <dd className="font-semibold text-ink-storefront">{BRAND.brandName}自营采销部（{BRAND.supportPhone}）</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">工作时间</dt>
              <dd className="font-medium text-ink-storefront">周一至周六 09:00 - 18:30</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">受理范围</dt>
              <dd className="text-right font-medium text-ink-storefront">
                整厂设备清仓 · 尾货买断 · 工厂直发代发
              </dd>
            </div>
          </dl>
          <button
            type="button"
            className={`${SF_BTN_PRIMARY} h-10 w-full`}
            onClick={onClose}
          >
            我知道了
          </button>
        </div>
      </StorefrontDialog>
    );
  }

  const title = rejectedMerchant
    ? "修改并重新提交开店申请"
    : factoryEnabled
      ? "源头工厂 / 批发商家免费入驻"
      : "批发商家免费入驻";

  return (
    <StorefrontDialog
      open={open}
      onClose={onClose}
      ariaLabel={title}
      title={title}
      closeLabel="关闭开店申请窗口"
      maxWidthClass="max-w-lg"
      disableDismiss={submitOnboardingMutation.isPending}
    >
      <form
        className="space-y-4 overflow-y-auto p-5"
        onSubmit={(e) => void handleSubmit(e)}
      >
        {isResubmit &&
          (qualificationQuery.isError ? (
            <div className={`${SF_ALERT_ERROR} space-y-2`} role="alert">
              <div>
                <strong className="block font-semibold">
                  原入驻资质与审核意见加载失败，暂时无法沿用原营业执照，请点击重试或重新上传营业执照。
                </strong>
                <span className="mt-0.5 block text-caption opacity-90">
                  {translateStorefrontError(
                    qualificationQuery.error,
                    "服务暂时不可用，请稍后重试",
                  )}
                </span>
              </div>
              <button
                type="button"
                disabled={qualificationQuery.isFetching}
                onClick={() => void qualificationQuery.refetch()}
                className="inline-flex h-7 items-center rounded-md border border-red-300 bg-white px-2.5 text-caption font-semibold text-status-danger transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {qualificationQuery.isFetching ? "正在重试…" : "重试加载"}
              </button>
            </div>
          ) : (
            <div className={SF_ALERT_NOTICE} role="status">
              <strong className="block font-semibold text-ink-storefront">
                上次入驻申请未通过审核，请核对修改后重新提交
              </strong>
              <span className="mt-0.5 block text-caption text-ink-secondary">
                {qualificationQuery.isPending
                  ? "正在同步审核意见…"
                  : rejectionReason
                    ? `审核意见：${rejectionReason}`
                    : "请补充或更换清晰的营业执照资质并确认经营类目。"}
              </span>
            </div>
          ))}

        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            企业 / 个体工商户名称 {!isResubmit && "*"}
          </span>
          <input
            type="text"
            maxLength={120}
            disabled={isResubmit || submitOnboardingMutation.isPending}
            aria-label="企业或个体名称"
            value={legalName}
            onChange={(e) => {
              setUserEdited(true);
              setLegalName(e.target.value);
              setError("");
            }}
            className={SF_INPUT}
            placeholder="例如：金华精工塑料包装制品厂"
          />
        </label>

        <div className="space-y-1.5">
          <span className="block text-dense font-medium text-ink-secondary">
            主营商品类目（可多选） *
          </span>
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label="主营类目选择"
          >
            {availableCategories.map((cat) => {
              const active = selectedCategories.includes(cat.code);
              return (
                <button
                  key={cat.code}
                  type="button"
                  disabled={submitOnboardingMutation.isPending}
                  aria-pressed={active}
                  className={`rounded-lg border px-3 py-1.5 text-dense font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    active
                      ? "border-brand-storefront bg-brand-storefront-soft text-brand-storefront"
                      : "border-line-strong bg-surface text-ink-secondary hover:border-brand-storefront"
                  }`}
                  onClick={() => toggleCategory(cat.code)}
                >
                  {categoryNameOf(cat.code, availableCategories)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="block text-dense font-medium text-ink-secondary">
            {!isResubmit
              ? "营业执照照片 *"
              : qualificationQuery.isError
                ? "营业执照照片（原件读取失败，请重试加载或重新上传）"
                : qualificationQuery.isPending || existingQualificationRef
                  ? "营业执照照片（选填，不上传沿用原件）"
                  : "营业执照照片 *"}
          </span>
          <SingleImageUploadCard
            file={qualificationFile}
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
            onFileChange={(next) => {
              if (submitOnboardingMutation.isPending) return;
              setQualificationFile(next);
              setError("");
            }}
          />
        </div>

        {error && (
          <div className={SF_ALERT_ERROR} role="alert">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={
            (isResubmit && qualificationQuery.isPending) ||
            submitOnboardingMutation.isPending
          }
          className={`${SF_BTN_PRIMARY} h-10 w-full`}
        >
          {submitOnboardingMutation.isPending
            ? "正在提交…"
            : isResubmit
              ? "重新提交开店审核"
              : "提交免费开店申请"}
        </button>
      </form>
    </StorefrontDialog>
  );
}
