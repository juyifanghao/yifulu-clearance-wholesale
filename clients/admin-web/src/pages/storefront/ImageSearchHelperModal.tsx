import { useEffect, useId, useState } from "react";
import { Camera, Search, Upload, X } from "lucide-react";
import { SEARCH_KEYWORD_MAX_LENGTH } from "./app/storefrontCatalogRules";
import {
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY,
  SF_INPUT,
  StorefrontDialog,
} from "./StorefrontPrimitives";

const QUICK_VISUAL_KEYWORDS = [
  "周转箱",
  "不锈钢工作台",
  "工作服",
  "封箱胶带",
  "仓储货架",
  "五金工具",
  "纸杯",
  "办公收纳",
];

function extractSuggestedKeywordFromFileName(name: string): string {
  const stem = name.replace(/\.[^.]+$/, "");
  const zhMatch = stem.match(/[\u4e00-\u9fa5]{2,12}/);
  if (zhMatch) return zhMatch[0];
  return "";
}

export function ImageSearchHelperModal({
  open,
  onClose,
  onSearchKeyword,
}: {
  open: boolean;
  onClose: () => void;
  onSearchKeyword: (keyword: string) => void;
}) {
  const inputId = useId();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [featureKeyword, setFeatureKeyword] = useState("");
  const [fileError, setFileError] = useState("");

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  useEffect(() => {
    if (!open) {
      setSelectedFile(null);
      setFeatureKeyword("");
      setFileError("");
    }
  }, [open]);

  const handleFilePick = (file: File | null | undefined) => {
    if (!file) return;
    if (file.type && !/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setFileError("请选择 JPG、PNG 或 WebP 格式的商品参考图");
      return;
    }
    setFileError("");
    setSelectedFile(file);
    const extracted = extractSuggestedKeywordFromFileName(file.name).slice(
      0,
      SEARCH_KEYWORD_MAX_LENGTH,
    );
    if (extracted && !featureKeyword.trim()) {
      setFeatureKeyword(extracted);
    }
  };

  const handleSubmit = (kw: string) => {
    const trimmed = kw.trim().slice(0, SEARCH_KEYWORD_MAX_LENGTH);
    if (!trimmed) return;
    onSearchKeyword(trimmed);
    onClose();
  };

  return (
    <StorefrontDialog
      open={open}
      onClose={onClose}
      ariaLabel="以图找货"
      title="以图找货（参考图辅助匹配）"
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-brand-storefront-border bg-brand-storefront-soft/70 px-3.5 py-2.5 text-dense leading-relaxed text-ink-secondary">
          上传采购样图作为比对参考，并补充品名、材质或规格关键词，系统将按站内在售货源为您精准匹配（当前版本暂未接入云端图像识别算法，仅在本地预览样图）。
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-stretch">
          <label
            htmlFor={inputId}
            className="relative flex h-36 w-full shrink-0 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-brand-storefront-border bg-[#fff9f5] text-center transition-colors hover:border-brand-storefront sm:w-36"
          >
            {previewUrl ? (
              <>
                <img
                  src={previewUrl}
                  alt="上传的商品参考图"
                  className="h-full w-full object-contain p-1.5"
                />
                <button
                  type="button"
                  aria-label="清除参考图"
                  className="absolute top-1.5 right-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                  onClick={(e) => {
                    e.preventDefault();
                    setSelectedFile(null);
                  }}
                >
                  <X size={13} />
                </button>
              </>
            ) : (
              <div className="flex flex-col items-center gap-1.5 px-3 text-ink-muted">
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-brand-storefront-soft text-brand-storefront">
                  <Upload size={16} />
                </div>
                <span className="text-dense font-semibold text-ink-storefront">
                  选择本地样图
                </span>
                <span className="text-2xs text-ink-muted">JPG / PNG / WebP</span>
              </div>
            )}
            <input
              id={inputId}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => {
                handleFilePick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>

          <div className="flex flex-1 flex-col justify-between gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor={`${inputId}-kw`}
                className="flex items-center gap-1.5 text-dense font-semibold text-ink-storefront"
              >
                <Camera size={14} className="text-brand-storefront" />
                补充货品特征或品名关键词
              </label>
              <input
                id={`${inputId}-kw`}
                type="text"
                maxLength={SEARCH_KEYWORD_MAX_LENGTH}
                className={SF_INPUT}
                placeholder="例如：加厚周转箱、不锈钢工作台、封箱胶带..."
                value={featureKeyword}
                onChange={(e) =>
                  setFeatureKeyword(
                    e.target.value.slice(0, SEARCH_KEYWORD_MAX_LENGTH),
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSubmit(featureKeyword);
                  }
                }}
              />
              {fileError && (
                <p className="text-caption font-medium text-status-danger">
                  {fileError}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                className={SF_BTN_OUTLINE_SM}
                onClick={onClose}
              >
                取消
              </button>
              <button
                type="button"
                className={SF_BTN_PRIMARY}
                disabled={!featureKeyword.trim()}
                onClick={() => handleSubmit(featureKeyword)}
              >
                <Search size={14} />
                匹配站内货源
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-2 border-t border-line pt-3">
          <div className="text-caption font-semibold text-ink-muted">
            高频以图/按品找货词：
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_VISUAL_KEYWORDS.map((kw) => (
              <button
                key={kw}
                type="button"
                className="rounded-full border border-line bg-canvas-subtle px-3 py-1 text-dense font-medium text-ink-secondary transition-colors hover:border-brand-storefront hover:bg-brand-storefront-soft hover:text-brand-storefront"
                onClick={() => handleSubmit(kw)}
              >
                {kw}
              </button>
            ))}
          </div>
        </div>
      </div>
    </StorefrontDialog>
  );
}
