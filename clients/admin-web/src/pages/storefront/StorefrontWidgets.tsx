import { useEffect, useId, useState, type DragEvent, type ReactNode } from "react";
import { SfIcon } from "./StorefrontIcons";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png"]);

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function InlinePopconfirm({
  prompt,
  confirmText = "确定",
  cancelText = "返回",
  disabled = false,
  triggerClassName,
  onConfirm,
  children,
}: {
  prompt: string;
  confirmText?: string;
  cancelText?: string;
  disabled?: boolean;
  triggerClassName: string;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!confirming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        e.stopPropagation();
        setConfirming(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirming]);

  if (!confirming) {
    return (
      <button
        type="button"
        className={triggerClassName}
        disabled={disabled}
        onClick={() => setConfirming(true)}
      >
        {children}
      </button>
    );
  }

  return (
    <span className="sf-popconfirm" role="group" aria-label={prompt}>
      <span className="sf-popconfirm-text">{prompt}</span>
      <button
        type="button"
        className="sf-popconfirm-ok"
        disabled={disabled}
        onClick={() => {
          setConfirming(false);
          onConfirm();
        }}
      >
        {confirmText}
      </button>
      <button
        type="button"
        className="sf-popconfirm-cancel"
        onClick={() => setConfirming(false)}
      >
        {cancelText}
      </button>
    </span>
  );
}

export function SingleImageUploadCard({
  file,
  title,
  hint = "支持拖拽或点击上传 JPG / PNG，单张不超过 2MB",
  cardClassName = "sf-upload-card",
  onFileChange,
  onError,
}: {
  file: File | null;
  title: string;
  hint?: string;
  cardClassName?: string;
  onFileChange: (next: File | null) => void;
  onError?: (msg: string) => void;
}) {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [localErr, setLocalErr] = useState("");

  useEffect(() => {
    if (!file) {
      setPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const handleCandidate = (candidate: File | null | undefined) => {
    if (!candidate) return;
    if (candidate.type && !ALLOWED_MIME.has(candidate.type)) {
      const msg = "仅支持 JPG 或 PNG 格式图片";
      setLocalErr(msg);
      onError?.(msg);
      return;
    }
    if (candidate.size > MAX_IMAGE_BYTES) {
      const msg = "图片大小超过 2MB，请压缩后重新选择";
      setLocalErr(msg);
      onError?.(msg);
      return;
    }
    setLocalErr("");
    onFileChange(candidate);
  };

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    handleCandidate(e.dataTransfer.files?.[0]);
  };

  return (
    <div className="sf-upload-card-wrap">
      {file && previewUrl ? (
        <div className={`${cardClassName} is-filled`}>
          <img
            src={previewUrl}
            alt={file.name}
            className="sf-upload-preview-img"
          />
          <div className="sf-upload-meta">
            <b>{file.name}</b>
            <small>{formatFileSize(file.size)}</small>
          </div>
          <div className="sf-upload-actions">
            <label htmlFor={inputId} className="sf-btn sf-btn-outline sf-btn-sm">
              更换图片
            </label>
            <button
              type="button"
              className="sf-btn sf-btn-ghost sf-btn-sm"
              onClick={() => {
                setLocalErr("");
                onFileChange(null);
              }}
            >
              移除
            </button>
          </div>
          <input
            id={inputId}
            type="file"
            className="sf-sr-only"
            accept="image/png,image/jpeg"
            onChange={(e) => {
              handleCandidate(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      ) : (
        <label
          htmlFor={inputId}
          className={`${cardClassName} ${dragging ? "is-dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <span className="sf-upload-icon-circle">
            <SfIcon name="upload" size={20} />
          </span>
          <span className="sf-upload-copy">
            <b>{title}</b>
            <small>{hint}</small>
          </span>
          <input
            id={inputId}
            type="file"
            className="sf-sr-only"
            accept="image/png,image/jpeg"
            onChange={(e) => {
              handleCandidate(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      )}
      {localErr && <small className="sf-upload-err">{localErr}</small>}
    </div>
  );
}

export function MultiImageUploadGrid({
  files,
  maxCount = 8,
  onFilesChange,
  onError,
}: {
  files: File[];
  maxCount?: number;
  onFilesChange: (next: File[]) => void;
  onError?: (msg: string) => void;
}) {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  const [previews, setPreviews] = useState<string[]>([]);
  const [localErr, setLocalErr] = useState("");

  useEffect(() => {
    const urls = files.map((f) => URL.createObjectURL(f));
    setPreviews(urls);
    return () => {
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [files]);

  const appendFiles = (incoming: FileList | null | undefined) => {
    if (!incoming || incoming.length === 0) return;
    const accepted: File[] = [];
    let errMsg = "";
    for (const f of Array.from(incoming)) {
      if (f.type && !ALLOWED_MIME.has(f.type)) {
        errMsg = "仅支持 JPG 或 PNG 格式图片";
        continue;
      }
      if (f.size > MAX_IMAGE_BYTES) {
        errMsg = `图片 ${f.name} 超过 2MB，已跳过`;
        continue;
      }
      accepted.push(f);
    }
    const merged = [...files, ...accepted].slice(0, maxCount);
    if (files.length + accepted.length > maxCount) {
      errMsg = `最多上传 ${maxCount} 张凭证照片`;
    }
    setLocalErr(errMsg);
    if (errMsg) onError?.(errMsg);
    if (accepted.length > 0) {
      onFilesChange(merged);
    }
  };

  return (
    <div className="sf-multi-upload">
      <div className="sf-multi-upload-grid">
        {files.map((file, idx) => (
          <div key={`${file.name}-${file.size}-${idx}`} className="sf-multi-thumb-item">
            {previews[idx] && (
              <img src={previews[idx]} alt={file.name} className="sf-multi-thumb-img" />
            )}
            <button
              type="button"
              className="sf-multi-thumb-del"
              onClick={() =>
                onFilesChange(files.filter((_, itemIdx) => itemIdx !== idx))
              }
              aria-label={`移除照片 ${file.name}`}
            >
              <SfIcon name="close" size={13} />
            </button>
          </div>
        ))}

        {files.length < maxCount && (
          <label
            htmlFor={inputId}
            className={`sf-upload-card sf-multi-upload-slot ${dragging ? "is-dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              appendFiles(e.dataTransfer.files);
            }}
          >
            <SfIcon name="plus" size={20} />
            <span>
              上传实拍图
              <small>
                {files.length}/{maxCount}
              </small>
            </span>
            <input
              id={inputId}
              type="file"
              multiple
              className="sf-sr-only"
              accept="image/png,image/jpeg"
              onChange={(e) => {
                appendFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      <small className="sf-multi-upload-hint">
        支持拖拽或批量选择 JPG/PNG 照片，单张不超过 2MB
      </small>
      {localErr && <small className="sf-upload-err">{localErr}</small>}
    </div>
  );
}

export function ProductGridSkeleton({ count = 10 }: { count?: number }) {
  return (
    <div className="sf-product-grid" aria-busy="true" aria-label="商品列表加载中">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="sf-skeleton-card">
          <div className="sf-skeleton-media sf-shimmer" />
          <div className="sf-skeleton-body">
            <div className="sf-skeleton-line sf-skeleton-w90 sf-shimmer" />
            <div className="sf-skeleton-line sf-skeleton-w65 sf-shimmer" />
            <div className="sf-skeleton-price-row">
              <div className="sf-skeleton-price sf-shimmer" />
              <div className="sf-skeleton-tag sf-shimmer" />
            </div>
            <div className="sf-skeleton-foot sf-shimmer" />
          </div>
        </div>
      ))}
    </div>
  );
}
