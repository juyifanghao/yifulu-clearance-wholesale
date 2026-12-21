import { useEffect, useMemo, useState } from "react";
import { DeleteOutlined, EyeOutlined, FilePdfOutlined, InboxOutlined } from "@ant-design/icons";
import { Alert, Button, Image, Skeleton, Space, Upload } from "antd";
import { api } from "../../services/api";
import { CopyId } from "../primitives";

export const MAX_EVIDENCE_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_PDF_EVIDENCE_FILE_BYTES = 5 * 1024 * 1024;
const MAX_PRE_COMPRESS_IMAGE_BYTES = 15 * 1024 * 1024;
export type EvidenceAcceptMode = "pdf" | "image" | "image-or-pdf";

const SAFE_RASTER_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const SAFE_RASTER_EXT_RE = /\.(?:jpe?g|png|webp)$/i;
const PDF_EXT_RE = /\.pdf$/i;

export function isPdfEvidenceFile(file: Pick<File, "type" | "name">): boolean {
  const mime = (file.type || "").toLowerCase();
  return mime === "application/pdf" || (!mime && PDF_EXT_RE.test(file.name));
}

export function isSafeRasterImageFile(file: Pick<File, "type" | "name">): boolean {
  const mime = (file.type || "").toLowerCase();
  if (mime === "image/svg+xml") return false;
  return SAFE_RASTER_MIMES.has(mime) || (!mime && SAFE_RASTER_EXT_RE.test(file.name));
}

export function validateEvidenceFile(
  file: Pick<File, "size" | "type" | "name">,
  acceptMode: EvidenceAcceptMode = "image-or-pdf",
): { ok: true } | { ok: false; error: string } {
  const isPdf = isPdfEvidenceFile(file) || PDF_EXT_RE.test(file.name);
  const isImg = isSafeRasterImageFile(file);
  if (acceptMode === "pdf" && !isPdf) {
    return { ok: false, error: "不支持的文件格式，请上传标准 PDF 文件" };
  }
  if (acceptMode === "image" && !isImg) {
    return { ok: false, error: "不支持的图片格式，请上传 JPG / PNG / WebP 图片" };
  }
  if (!isImg && !isPdf) {
    return { ok: false, error: "不支持的文件格式，请上传 JPG / PNG / WebP 图片或标准 PDF 文件" };
  }
  if (isPdf && file.size > MAX_PDF_EVIDENCE_FILE_BYTES) {
    return { ok: false, error: "PDF 文件大小超过 5MB 限制，请压缩后重新上传" };
  }
  if (isImg && file.size > MAX_PRE_COMPRESS_IMAGE_BYTES) {
    return { ok: false, error: "图片体积超过 15MB 上限，请先裁剪后再上传" };
  }
  return { ok: true };
}

const ACCEPT_ATTR: Readonly<Record<EvidenceAcceptMode, string>> = {
  pdf: "application/pdf,.pdf",
  image: "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp",
  "image-or-pdf":
    "image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf",
};

export interface ConsoleEvidenceUploadProps {
  value: File | null;
  onChange: (file: File | null) => void;
  acceptMode?: EvidenceAcceptMode;
  title?: string;
  hint?: string;
  disabled?: boolean;
  onValidationError?: (message: string) => void;
}

export function ConsoleEvidenceUpload({
  value,
  onChange,
  acceptMode = "image-or-pdf",
  title,
  hint,
  disabled = false,
  onValidationError,
}: ConsoleEvidenceUploadProps) {
  const [validationError, setValidationError] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");

  useEffect(() => {
    if (!value || typeof URL.createObjectURL !== "function") {
      setPreviewUrl("");
      return;
    }
    const nextUrl = URL.createObjectURL(value);
    setPreviewUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [value]);

  const resolvedTitle =
    title ??
    (acceptMode === "pdf"
      ? "点击选择或拖拽电子发票 PDF 到此处"
      : acceptMode === "image"
        ? "点击选择或拖拽图片凭证到此处"
        : "点击选择或拖拽图片 / PDF 凭证到此处");
  const resolvedHint =
    hint ??
    (acceptMode === "pdf"
      ? "支持标准电子发票 PDF，单个文件不超过 5MB"
      : acceptMode === "image"
        ? "支持 JPG / PNG / WebP，单个文件不超过 2MB"
        : "支持 JPG / PNG / WebP（不超过 2MB）或标准 PDF（不超过 5MB）");
  const isSelectedPdf = useMemo(
    () => Boolean(value && (isPdfEvidenceFile(value) || PDF_EXT_RE.test(value.name))),
    [value],
  );

  return (
    <div className="space-y-2">
      <Upload.Dragger
        accept={ACCEPT_ATTR[acceptMode]}
        multiple={false}
        showUploadList={false}
        disabled={disabled}
        beforeUpload={(candidate) => {
          const checked = validateEvidenceFile(candidate, acceptMode);
          if (!checked.ok) {
            setValidationError(checked.error);
            onValidationError?.(checked.error);
            return Upload.LIST_IGNORE;
          }
          setValidationError("");
          onChange(candidate);
          return false;
        }}
      >
        <div className="py-2">
          <p className="ant-upload-drag-icon mb-2">
            {acceptMode === "pdf" ? <FilePdfOutlined /> : <InboxOutlined />}
          </p>
          <p className="text-console font-medium text-ink-primary">{resolvedTitle}</p>
          <p className="mt-1 text-dense text-ink-muted">{resolvedHint}</p>
        </div>
      </Upload.Dragger>

      {value && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-canvas-subtle px-3 py-2.5">
          <div className="flex items-center gap-3 min-w-0">
            {isSelectedPdf ? (
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-status-danger-soft text-dense font-semibold text-status-danger">
                PDF
              </span>
            ) : previewUrl ? (
              <Image src={previewUrl} alt={value.name} width={40} height={40} className="rounded object-cover" />
            ) : null}
            <div className="min-w-0">
              <div className="truncate text-console font-medium text-ink-primary">{value.name}</div>
              <div className="text-dense text-ink-muted">
                {(value.size / 1024).toFixed(1)} KB · 已校验就绪待上传
              </div>
            </div>
          </div>
          <Space size={6}>
            {isSelectedPdf && previewUrl && (
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => window.open(previewUrl, "_blank", "noopener,noreferrer")}
              >
                预览 PDF
              </Button>
            )}
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              disabled={disabled}
              onClick={() => {
                setValidationError("");
                onChange(null);
              }}
            >
              移除
            </Button>
          </Space>
        </div>
      )}

      {validationError && <Alert type="error" showIcon title={validationError} />}
    </div>
  );
}

interface ResolvedEvidenceSlot {
  url: string;
  loading: boolean;
  failed: boolean;
}

export function ConsoleEvidencePreviewGroup({
  evidenceIds,
  labelPrefix = "凭证附件",
}: {
  evidenceIds: readonly string[];
  labelPrefix?: string;
}) {
  const [slots, setSlots] = useState<Record<string, ResolvedEvidenceSlot>>({});

  useEffect(() => {
    let cancelled = false;
    for (const evidenceId of evidenceIds) {
      if (!evidenceId) continue;
      const cached = api.getCachedEvidenceUrl(evidenceId);
      if (cached) {
        setSlots((prev) => ({ ...prev, [evidenceId]: { url: cached, loading: false, failed: false } }));
        continue;
      }
      setSlots((prev) => ({ ...prev, [evidenceId]: { url: "", loading: true, failed: false } }));
      void api
        .fetchEvidenceObjectUrl(evidenceId)
        .then((url) => {
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          api.cacheEvidenceUrl(evidenceId, url);
          setSlots((prev) => ({ ...prev, [evidenceId]: { url, loading: false, failed: false } }));
        })
        .catch(() => {
          if (!cancelled) {
            setSlots((prev) => ({ ...prev, [evidenceId]: { url: "", loading: false, failed: true } }));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [evidenceIds]);

  if (evidenceIds.length === 0) return null;

  return (
    <Image.PreviewGroup>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {evidenceIds.map((evidenceId, index) => {
          const slot = slots[evidenceId];
          const itemLabel = evidenceIds.length > 1 ? `${labelPrefix} #${index + 1}` : labelPrefix;
          return (
            <div key={evidenceId} className="rounded-lg border border-line bg-canvas-subtle p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2 text-dense text-ink-secondary">
                <span className="font-medium">{itemLabel}</span>
                <CopyId id={evidenceId} />
              </div>
              {!slot || slot.loading ? (
                <Skeleton.Image active className="w-full" />
              ) : slot.url && !slot.failed ? (
                <Image
                  src={slot.url}
                  alt={itemLabel}
                  height={148}
                  className="w-full rounded object-contain bg-surface"
                  onError={() =>
                    setSlots((prev) => ({ ...prev, [evidenceId]: { url: "", loading: false, failed: true } }))
                  }
                />
              ) : (
                <div className="flex h-28 flex-col items-center justify-center rounded border border-dashed border-line bg-surface px-3 text-center text-dense text-ink-muted">
                  <span>凭证文件暂无法直接图像预览</span>
                  <span className="mt-1">
                    编号 <CopyId id={evidenceId} />
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Image.PreviewGroup>
  );
}
