import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type { CategoryOption, LiveUser, ToastMessage } from "../../types";
import { categoryNameOf } from "../storefront/storefrontFormat";
import { translateStorefrontError } from "../storefront/storefrontApi";
import { SfIcon } from "../storefront/StorefrontIcons";
import { SingleImageUploadCard } from "../storefront/StorefrontWidgets";

interface RejectedMerchantDraft {
  id: string;
  legalName: string;
  categories: string[];
  qualificationRef: string;
  reason: string;
}

const FALLBACK_CATEGORIES: CategoryOption[] = [
  { code: "GENERAL", name: "日用百货" },
  { code: "HARDWARE", name: "五金工具" },
  { code: "PACKAGING", name: "包装耗材" },
  { code: "OFFICE", name: "办公文具" },
  { code: "EQUIPMENT", name: "商用设备" },
];

export function MerchantApplyFormCore({
  rejectedMerchantId,
  initialMerchantName = "",
  onApplied,
  onNotify,
}: {
  rejectedMerchantId?: string;
  initialMerchantName?: string;
  onApplied: (updatedUser: LiveUser) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const isResubmit = Boolean(rejectedMerchantId);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [legalName, setLegalName] = useState(initialMerchantName);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    "GENERAL",
  ]);
  const [rejectedState, setRejectedState] = useState({
    loading: isResubmit,
    qualificationRef: "",
    reason: "",
  });
  const [qualificationFile, setQualificationFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .loadCategories()
      .then((items) => {
        if (items.length > 0) {
          setCategories(items);
          setSelectedCategories((prev) =>
            prev.length > 0 ? prev : [items[0].code],
          );
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!rejectedMerchantId) {
      setRejectedState({ loading: false, qualificationRef: "", reason: "" });
      return;
    }
    let cancelled = false;
    setRejectedState((prev) => ({ ...prev, loading: true }));
    api
      .resource<Partial<RejectedMerchantDraft>>("merchants", rejectedMerchantId)
      .then((raw) => {
        if (cancelled || !raw) return;
        if (typeof raw.legalName === "string" && raw.legalName.trim()) {
          setLegalName(raw.legalName.trim());
        }
        if (Array.isArray(raw.categories) && raw.categories.length > 0) {
          setSelectedCategories(
            raw.categories.filter((c): c is string => typeof c === "string"),
          );
        }
        setRejectedState((prev) => ({
          ...prev,
          qualificationRef:
            typeof raw.qualificationRef === "string"
              ? raw.qualificationRef
              : prev.qualificationRef,
          reason: typeof raw.reason === "string" ? raw.reason : prev.reason,
        }));
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          setRejectedState((prev) => ({ ...prev, loading: false }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rejectedMerchantId]);

  const availableCategories =
    categories.length > 0 ? categories : FALLBACK_CATEGORIES;

  const toggleCategory = (code: string) => {
    setSelectedCategories((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
    );
    setError("");
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!isResubmit && !legalName.trim()) {
      setError("请填写营业执照上的企业或个体工商户名称");
      return;
    }
    if (!isResubmit && legalName.trim().length > 120) {
      setError("名称不能为空且长度不能超过 120 个字符");
      return;
    }
    if (selectedCategories.length === 0) {
      setError("请至少选择一个主营商品类目");
      return;
    }
    if (!qualificationFile && !rejectedState.qualificationRef) {
      setError("请上传清晰的营业执照照片");
      return;
    }
    setError("");
    setBusy(true);
    try {
      let qualificationRef = rejectedState.qualificationRef;
      if (qualificationFile) {
        const proof = await api.uploadEvidence(
          qualificationFile,
          "QUALIFICATION",
        );
        qualificationRef = proof.id;
      }

      if (isResubmit && rejectedMerchantId) {
        await api.runCommand("merchant.resubmit", {
          merchantId: rejectedMerchantId,
          qualificationRef,
          categories: selectedCategories,
        });
        const updatedUser = await api.me();
        onNotify("入驻资料已重新提交审核，请留意审核结果", "success");
        onApplied(updatedUser);
      } else {
        await api.runCommand("merchant.apply", {
          legalName: legalName.trim(),
          qualificationRef,
          categories: selectedCategories,
        });
        const updatedUser = await api.me();
        onNotify("开店入驻申请已提交，审核通过后即可发布商品", "success");
        onApplied(updatedUser);
      }
    } catch (cause) {
      setError(
        translateStorefrontError(
          cause,
          isResubmit
            ? "重新提交入驻资料失败，请稍后重试"
            : "提交开店申请失败，请稍后重试",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="sf-apply-form" onSubmit={handleSubmit}>
      {isResubmit && (
        <div className="sf-resubmit-banner" role="status">
          <b>上次入驻申请未通过审核，请核对修改后重新提交</b>
          <p>
            {rejectedState.loading
              ? "正在同步审核意见…"
              : rejectedState.reason
                ? `审核意见：${rejectedState.reason}`
                : "请补充或更换清晰的营业执照资质并确认经营类目。"}
          </p>
        </div>
      )}

      <label className="sf-auth-field">
        <span>企业 / 个体名称 {isResubmit ? "" : "*"}</span>
        <input
          type="text"
          value={legalName}
          maxLength={120}
          disabled={isResubmit}
          onChange={(e) => {
            setLegalName(e.target.value);
            setError("");
          }}
          placeholder="例如：金华精工塑料包装制品厂"
          required={!isResubmit}
        />
      </label>

      <div className="sf-auth-field">
        <span>主营商品类目（可多选）*</span>
        <div className="sf-apply-cats" role="group" aria-label="主营类目选择">
          {availableCategories.map((cat) => {
            const active = selectedCategories.includes(cat.code);
            return (
              <button
                key={cat.code}
                type="button"
                role="checkbox"
                aria-checked={active}
                className={`sf-apply-cat-chip ${active ? "is-checked" : ""}`}
                onClick={() => toggleCategory(cat.code)}
              >
                {active && <SfIcon name="check" size={13} />}
                <span>{categoryNameOf(cat.code, availableCategories)}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="sf-auth-field">
        <span>
          {isResubmit
            ? "营业执照照片（选填，不上传沿用原件）"
            : "营业执照照片 *"}
        </span>
        <SingleImageUploadCard
          file={qualificationFile}
          cardClassName="sf-upload-card"
          title={
            isResubmit
              ? "点击或拖拽上传新的营业执照照片"
              : "点击或拖拽上传营业执照照片"
          }
          hint={
            isResubmit && rejectedState.qualificationRef
              ? "支持 JPG / PNG（不超过 2MB），不上传将沿用原照片"
              : "支持 JPG / PNG，不超过 2MB"
          }
          onFileChange={(f) => {
            setQualificationFile(f);
            setError("");
          }}
          onError={() => {
            setQualificationFile(null);
            setError("");
          }}
        />
      </div>

      {error && <div className="sf-inline-alert">{error}</div>}

      <button
        type="submit"
        className="sf-btn sf-btn-primary sf-btn-block"
        disabled={busy || rejectedState.loading}
      >
        {busy
          ? isResubmit
            ? "正在重新提交…"
            : "正在提交入驻申请…"
          : isResubmit
            ? "重新提交开店审核"
            : "提交免费开店申请"}
      </button>
    </form>
  );
}
