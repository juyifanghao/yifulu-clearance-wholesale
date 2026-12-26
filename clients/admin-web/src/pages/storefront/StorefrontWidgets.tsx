import { useEffect, useId, useState, type DragEvent, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { Info, Plus, Upload, X } from "lucide-react";
import { SF_BTN_GHOST_SM, SF_BTN_OUTLINE_SM } from "./StorefrontPrimitives";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_IMAGE_EXT_RE = /\.(?:jpe?g|png|webp)$/i;
const IMAGE_ACCEPT_ATTR = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

export function isSupportedImageFile(file: Pick<File, "type" | "name">): boolean {
  const mime = (file.type || "").trim().toLowerCase();
  if (mime) {
    return ALLOWED_MIME.has(mime);
  }
  return ALLOWED_IMAGE_EXT_RE.test(file.name);
}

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
  const [open, setOpen] = useState(false);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        type="button"
        disabled={disabled}
        className={triggerClassName}
      >
        {children}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} className="z-50">
          <Popover.Popup
            aria-label={prompt}
            className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-dense text-ink-storefront shadow-lg outline-none"
          >
            <span className="font-medium text-ink-storefront">{prompt}</span>
            <button
              type="button"
              disabled={disabled}
              className="rounded-md bg-brand-storefront px-2.5 py-1 text-caption font-semibold text-white hover:bg-brand-storefront-hover disabled:opacity-50"
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              {confirmText}
            </button>
            <Popover.Close className="rounded-md bg-canvas-storefront px-2.5 py-1 text-caption font-medium text-ink-secondary hover:bg-line">
              {cancelText}
            </Popover.Close>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function StorefrontInfoHint({
  text,
  ariaLabel = "规则说明",
}: {
  text: string;
  ariaLabel?: string;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        type="button"
        openOnHover
        delay={120}
        aria-label={ariaLabel}
        className="inline-flex h-5 w-5 shrink-0 cursor-help items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-canvas-storefront hover:text-brand-storefront"
      >
        <Info size={14} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} className="z-50">
          <Popover.Popup className="max-w-xs rounded-xl border border-line bg-surface px-3 py-2 text-caption leading-relaxed font-normal text-ink-secondary shadow-lg outline-none">
            {text}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function SingleImageUploadCard({
  file,
  title,
  hint = "JPG / PNG / WebP，≤ 2MB",
  cardClassName = "",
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
    if (!isSupportedImageFile(candidate)) {
      const msg = "仅支持 JPG、PNG 或 WebP 格式图片";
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
    <div className="space-y-1.5">
      {file && previewUrl ? (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border border-brand-storefront-border bg-brand-storefront-soft/60 p-3 ${cardClassName}`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={previewUrl}
              alt={file.name}
              className="h-14 w-14 shrink-0 rounded-lg border border-line object-cover"
            />
            <div className="min-w-0">
              <b className="block truncate text-dense font-semibold text-ink-storefront">
                {file.name}
              </b>
              <small className="text-caption text-ink-muted">
                {formatFileSize(file.size)}
              </small>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <label
              htmlFor={inputId}
              className={`${SF_BTN_OUTLINE_SM} cursor-pointer`}
            >
              更换图片
            </label>
            <button
              type="button"
              className={SF_BTN_GHOST_SM}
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
            className="sr-only"
            accept={IMAGE_ACCEPT_ATTR}
            onChange={(e) => {
              handleCandidate(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      ) : (
        <label
          htmlFor={inputId}
          className={`flex cursor-pointer items-center gap-3 rounded-xl border border-dashed p-3.5 transition-colors ${
            dragging
              ? "border-brand-storefront bg-brand-storefront-soft"
              : "border-line-slate-strong bg-canvas-subtle hover:border-brand-storefront hover:bg-brand-storefront-soft/40"
          } ${cardClassName}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-storefront-soft text-brand-storefront">
            <Upload size={18} />
          </span>
          <span className="flex flex-col gap-0.5">
            <b className="text-dense font-semibold text-ink-storefront">
              {title}
            </b>
            <small className="text-caption text-ink-muted">{hint}</small>
          </span>
          <input
            id={inputId}
            type="file"
            className="sr-only"
            accept={IMAGE_ACCEPT_ATTR}
            onChange={(e) => {
              handleCandidate(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      )}
      {localErr && (
        <small className="block text-caption font-medium text-status-danger">
          {localErr}
        </small>
      )}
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
      if (!isSupportedImageFile(f)) {
        errMsg = "仅支持 JPG、PNG 或 WebP 格式图片";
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
    <div className="space-y-1.5">
      <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-5">
        {files.map((file, idx) => (
          <div
            key={`${file.name}-${file.size}-${idx}`}
            className="relative aspect-square overflow-hidden rounded-lg border border-line bg-canvas-subtle"
          >
            {previews[idx] && (
              <img
                src={previews[idx]}
                alt={file.name}
                className="h-full w-full object-cover"
              />
            )}
            <button
              type="button"
              className="absolute top-1 right-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white hover:bg-status-danger"
              onClick={() =>
                onFilesChange(files.filter((_, itemIdx) => itemIdx !== idx))
              }
              aria-label={`移除照片 ${file.name}`}
            >
              <X size={12} />
            </button>
          </div>
        ))}

        {files.length < maxCount && (
          <label
            htmlFor={inputId}
            className={`flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-2 text-center transition-colors ${
              dragging
                ? "border-brand-storefront bg-brand-storefront-soft text-brand-storefront"
                : "border-line-slate-strong bg-canvas-subtle text-ink-muted hover:border-brand-storefront hover:text-brand-storefront"
            }`}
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
            <Plus size={18} />
            <span className="text-2xs leading-tight font-medium">
              上传实拍图
              <small className="block text-2xs opacity-80">
                {files.length}/{maxCount}
              </small>
            </span>
            <input
              id={inputId}
              type="file"
              multiple
              className="sr-only"
              accept={IMAGE_ACCEPT_ATTR}
              onChange={(e) => {
                appendFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      <small className="block text-caption text-ink-muted">
        JPG / PNG / WebP，单张 ≤ 2MB
      </small>
      {localErr && (
        <small className="block text-caption font-medium text-status-danger">
          {localErr}
        </small>
      )}
    </div>
  );
}

export function ProductGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6"
      aria-busy="true"
      aria-label="商品列表加载中"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="overflow-hidden rounded-xl border border-line bg-surface shadow-card"
        >
          <div className="aspect-square w-full animate-pulse bg-canvas-muted" />
          <div className="space-y-2.5 p-3">
            <div className="h-3.5 w-11/12 animate-pulse rounded bg-canvas-muted" />
            <div className="h-3.5 w-2/3 animate-pulse rounded bg-canvas-muted" />
            <div className="flex items-center justify-between pt-1">
              <div className="h-5 w-20 animate-pulse rounded bg-canvas-muted" />
              <div className="h-4 w-12 animate-pulse rounded bg-canvas-muted" />
            </div>
            <div className="h-3 w-full animate-pulse rounded bg-canvas-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}
