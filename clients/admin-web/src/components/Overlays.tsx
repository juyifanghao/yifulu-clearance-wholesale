import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { api } from "../services/api";
import type { SellerType } from "../types";
import { copyTextToClipboard } from "../utils/clipboard";
import { CopyId, Icon, PERMISSION_LABELS } from "./ui";

const activeOverlayStack: symbol[] = [];

export function hasOpenOverlay(): boolean {
  return activeOverlayStack.length > 0;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=\"hidden\"])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex=\"-1\"])",
].join(", ");

const INITIAL_AUTOFOCUS_SELECTOR = [
  "[data-autofocus]:not([disabled])",
  "[data-autofocus] input:not([disabled]):not([type=\"hidden\"])",
  "[data-autofocus] select:not([disabled])",
  "[data-autofocus] textarea:not([disabled])",
  "[data-autofocus] button:not([disabled])",
].join(", ");

const INITIAL_FIELD_SELECTOR = [
  "input:not([disabled]):not([type=\"hidden\"]):not(.sr-only-input)",
  "select:not([disabled])",
  "textarea:not([disabled])",
].join(", ");

function isElementVisible(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
  if (
    typeof window !== "undefined" &&
    typeof window.getComputedStyle === "function"
  ) {
    const computed = window.getComputedStyle(el);
    if (computed.display === "none" || computed.visibility === "hidden") {
      return false;
    }
  }
  return true;
}

function getFocusableDescendants(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-disabled") !== "true" &&
      el.tabIndex >= 0 &&
      isElementVisible(el),
  );
}

function pickInitialFocusTarget(container: HTMLElement): HTMLElement {
  const autoTargets = Array.from(
    container.querySelectorAll<HTMLElement>(INITIAL_AUTOFOCUS_SELECTOR),
  ).filter((el) => !el.hasAttribute("disabled") && isElementVisible(el));
  if (autoTargets.length > 0) return autoTargets[0];

  const fieldTargets = Array.from(
    container.querySelectorAll<HTMLElement>(INITIAL_FIELD_SELECTOR),
  ).filter((el) => !el.hasAttribute("disabled") && isElementVisible(el));
  if (fieldTargets.length > 0) return fieldTargets[0];

  const focusables = getFocusableDescendants(container);
  if (focusables.length > 0) return focusables[0];

  if (container.tabIndex < 0 && !container.hasAttribute("tabindex")) {
    container.tabIndex = -1;
  }
  return container;
}

export function useOverlayLayer<T extends HTMLElement = HTMLElement>(
  open: boolean,
  options: {
    onEscape?: () => void;
    containerRef: RefObject<T | null>;
    trapFocus?: boolean;
  },
): void {
  const { containerRef } = options;
  const onEscapeRef = useRef(options.onEscape);
  const trapFocusRef = useRef(options.trapFocus);

  useEffect(() => {
    onEscapeRef.current = options.onEscape;
    trapFocusRef.current = options.trapFocus;
  }, [options.onEscape, options.trapFocus]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    const layerId = Symbol("overlay-layer");
    activeOverlayStack.push(layerId);
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const container = containerRef.current;
    if (container && !container.contains(document.activeElement)) {
      const target = pickInitialFocusTarget(container);
      target.focus({ preventScroll: true });
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (activeOverlayStack[activeOverlayStack.length - 1] !== layerId) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onEscapeRef.current?.();
        return;
      }

      if (event.key === "Tab" && trapFocusRef.current !== false) {
        const activeContainer = containerRef.current;
        if (!activeContainer) return;
        const focusables = getFocusableDescendants(activeContainer);
        if (focusables.length === 0) {
          event.preventDefault();
          activeContainer.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const activeEl =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;

        if (event.shiftKey) {
          if (
            !activeEl ||
            !activeContainer.contains(activeEl) ||
            activeEl === activeContainer ||
            activeEl === first
          ) {
            event.preventDefault();
            last.focus();
          }
        } else if (
          !activeEl ||
          !activeContainer.contains(activeEl) ||
          activeEl === activeContainer ||
          activeEl === last
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      const idx = activeOverlayStack.lastIndexOf(layerId);
      if (idx !== -1) {
        activeOverlayStack.splice(idx, 1);
      }
      if (
        previousFocus &&
        document.body &&
        document.body.contains(previousFocus) &&
        typeof previousFocus.focus === "function"
      ) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open, containerRef]);
}

function DirtyCloseConfirmBar({
  message,
  busy,
  onKeepEditing,
  onDiscard,
}: {
  message: string;
  busy: boolean;
  onKeepEditing: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className="overlay-dirty-confirm" role="alert">
      <div className="overlay-dirty-confirm-text">
        <Icon name="alert" size={16} />
        <span>{message}</span>
      </div>
      <div className="overlay-dirty-confirm-actions">
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          disabled={busy}
          onClick={onKeepEditing}
        >
          继续编辑
        </button>
        <button
          type="button"
          className="btn btn-danger btn-xs"
          disabled={busy}
          onClick={onDiscard}
        >
          放弃修改
        </button>
      </div>
    </div>
  );
}

export function ImageLightbox({
  src,
  alt = "凭证大图预览",
  caption,
  onClose,
}: {
  src: string | null;
  alt?: string;
  caption?: string;
  onClose: () => void;
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  useOverlayLayer(Boolean(src), {
    onEscape: onClose,
    containerRef: frameRef,
    trapFocus: true,
  });

  if (!src) return null;

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      onClick={onClose}
    >
      <div
        ref={frameRef}
        tabIndex={-1}
        className="lightbox-frame"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="lightbox-toolbar">
          <span className="lightbox-caption">{caption || alt}</span>
          <div className="lightbox-actions">
            <a
              href={src}
              target="_blank"
              rel="noopener noreferrer"
              className="lightbox-action-btn"
            >
              <Icon name="external" size={15} />
              <span>新窗口打开</span>
            </a>
            <button
              type="button"
              className="lightbox-action-btn"
              onClick={onClose}
              aria-label="关闭大图预览"
            >
              <Icon name="close" size={16} />
              <span>关闭 (Esc)</span>
            </button>
          </div>
        </div>
        <div className="lightbox-canvas">
          <img src={src} alt={alt} className="lightbox-img" />
        </div>
      </div>
    </div>
  );
}

export function Drawer({
  open,
  title,
  subtitle,
  badge,
  width = "md",
  dirty = false,
  busy = false,
  dirtyMessage,
  onClose,
  footer,
  children,
}: {
  open: boolean;
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  width?: "md" | "lg";
  dirty?: boolean;
  busy?: boolean;
  dirtyMessage?: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const drawerRef = useRef<HTMLElement | null>(null);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);

  useEffect(() => {
    if (!open || !dirty) {
      setDirtyConfirmOpen(false);
    }
  }, [open, dirty]);

  const requestClose = useCallback(() => {
    if (busy) return;
    if (dirty) {
      setDirtyConfirmOpen(true);
      return;
    }
    onClose();
  }, [busy, dirty, onClose]);

  useOverlayLayer(open, {
    onEscape: requestClose,
    containerRef: drawerRef,
    trapFocus: true,
  });

  if (!open) return null;

  return (
    <div className="drawer-backdrop" onClick={requestClose}>
      <aside
        ref={drawerRef}
        tabIndex={-1}
        className={`feishu-drawer feishu-drawer-${width}`}
        role="dialog"
        aria-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="feishu-drawer-header">
          <div className="feishu-drawer-heading">
            <div className="feishu-drawer-title-row">
              <h2>{title}</h2>
              {badge}
            </div>
            {subtitle && <div className="feishu-drawer-sub">{subtitle}</div>}
          </div>
          <button
            type="button"
            className="icon-button"
            disabled={busy}
            onClick={requestClose}
            aria-label="关闭抽屉面板"
          >
            <Icon name="close" size={20} />
          </button>
        </header>
        {dirty && dirtyConfirmOpen && (
          <DirtyCloseConfirmBar
            message={
              dirtyMessage ??
              "当前填写的内容尚未提交保存，确认放弃已编辑内容吗？"
            }
            busy={busy}
            onKeepEditing={() => setDirtyConfirmOpen(false)}
            onDiscard={() => {
              setDirtyConfirmOpen(false);
              onClose();
            }}
          />
        )}
        <div className="feishu-drawer-body">{children}</div>
        {footer && <footer className="feishu-drawer-footer">{footer}</footer>}
      </aside>
    </div>
  );
}

export function ModalDialog({
  open,
  title,
  subtitle,
  width = "md",
  dirty = false,
  busy = false,
  dirtyMessage,
  onClose,
  footer,
  children,
}: {
  open: boolean;
  title: ReactNode;
  subtitle?: ReactNode;
  width?: "sm" | "md" | "lg";
  dirty?: boolean;
  busy?: boolean;
  dirtyMessage?: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);

  useEffect(() => {
    if (!open || !dirty) {
      setDirtyConfirmOpen(false);
    }
  }, [open, dirty]);

  const requestClose = useCallback(() => {
    if (busy) return;
    if (dirty) {
      setDirtyConfirmOpen(true);
      return;
    }
    onClose();
  }, [busy, dirty, onClose]);

  useOverlayLayer(open, {
    onEscape: requestClose,
    containerRef: modalRef,
    trapFocus: true,
  });

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={requestClose}>
      <div
        ref={modalRef}
        tabIndex={-1}
        className={`editor-modal feishu-modal feishu-modal-${width}`}
        role="dialog"
        aria-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div className="feishu-drawer-heading">
            <h2>{title}</h2>
            {subtitle && <div className="feishu-drawer-sub">{subtitle}</div>}
          </div>
          <button
            type="button"
            className="icon-button"
            disabled={busy}
            onClick={requestClose}
            aria-label="关闭弹窗"
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        {dirty && dirtyConfirmOpen && (
          <DirtyCloseConfirmBar
            message={
              dirtyMessage ??
              "当前填写的内容尚未提交保存，确认放弃已编辑内容吗？"
            }
            busy={busy}
            onKeepEditing={() => setDirtyConfirmOpen(false)}
            onDiscard={() => {
              setDirtyConfirmOpen(false);
              onClose();
            }}
          />
        )}
        <div className="editor-body feishu-modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export function EvidenceImage({
  evidenceId,
  directUrl,
  alt,
  label,
  compact = false,
  className = "",
}: {
  evidenceId?: string | null;
  directUrl?: string | null;
  alt: string;
  label?: string;
  compact?: boolean;
  className?: string;
}) {
  const [resolvedUrl, setResolvedUrl] = useState<string>(() => {
    if (directUrl) return directUrl;
    return api.getCachedEvidenceUrl(evidenceId) ?? "";
  });
  const [loading, setLoading] = useState<boolean>(() => {
    if (directUrl || api.getCachedEvidenceUrl(evidenceId)) return false;
    return Boolean(evidenceId && api.isLive());
  });
  const [failed, setFailed] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (directUrl) {
      setResolvedUrl(directUrl);
      setLoading(false);
      return;
    }
    const cached = api.getCachedEvidenceUrl(evidenceId);
    if (cached) {
      setResolvedUrl(cached);
      setLoading(false);
      return;
    }
    if (!evidenceId || !api.isLive()) {
      setResolvedUrl("");
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .fetchEvidenceObjectUrl(evidenceId)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        api.cacheEvidenceUrl(evidenceId, url);
        setResolvedUrl(url);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [evidenceId, directUrl]);

  if (!evidenceId && !directUrl) {
    return (
      <div className={`evidence-empty-card ${className}`.trim()}>
        <Icon name="box" size={18} />
        <span>暂未提交凭证文件</span>
      </div>
    );
  }

  return (
    <>
      <div
        className={`evidence-card ${compact ? "is-compact" : ""} ${className}`.trim()}
      >
        {label && (
          <div className="evidence-card-head">
            <span>{label}</span>
            {evidenceId && <CopyId id={evidenceId} />}
          </div>
        )}
        {loading ? (
          <div className="evidence-skeleton" aria-label="正在加载凭证图像" />
        ) : resolvedUrl && !failed ? (
          <button
            type="button"
            className="evidence-img-trigger"
            onClick={() => setZoomOpen(true)}
            title="点击放大查看高清原图"
          >
            <img
              src={resolvedUrl}
              alt={alt}
              className="evidence-img"
              onError={() => setFailed(true)}
            />
            <span className="evidence-zoom-badge">
              <Icon name="eye" size={14} />
              <span>查看大图</span>
            </span>
          </button>
        ) : (
          <div className="evidence-fallback">
            <Icon name="shield" size={20} />
            <div>
              <b>{api.isLive() ? "凭证文件暂无法直接预览" : "演示档案凭证已登记"}</b>
              {evidenceId && (
                <small>
                  凭证编号 <CopyId id={evidenceId} />
                </small>
              )}
            </div>
          </div>
        )}
      </div>
      {zoomOpen && resolvedUrl && (
        <ImageLightbox
          src={resolvedUrl}
          alt={alt}
          caption={label || alt}
          onClose={() => setZoomOpen(false)}
        />
      )}
    </>
  );
}

export function PresetReasonPills({
  options,
  value,
  onSelect,
  label = "快捷填入：",
}: {
  options: string[];
  value: string;
  onSelect: (reason: string) => void;
  label?: string;
}) {
  if (options.length === 0) return null;
  return (
    <div className="preset-reason-wrap">
      <span className="preset-reason-label">{label}</span>
      <div className="quick-pill-bar">
        {options.map((opt) => (
          <button
            key={opt}
            type="button"
            className={`quick-pill ${value.trim() === opt ? "is-active" : ""}`}
            onClick={() => onSelect(opt)}
          >
            {opt}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Popconfirm({
  title,
  desc,
  confirmText = "确认执行",
  danger = false,
  disabled = false,
  buttonTitle,
  className = "link-button",
  onConfirm,
  children,
}: {
  title: string;
  desc?: string;
  confirmText?: string;
  danger?: boolean;
  disabled?: boolean;
  buttonTitle?: string;
  className?: string;
  onConfirm: () => void | Promise<void>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const closeIfIdle = useCallback(() => {
    if (!busy) {
      setOpen(false);
    }
  }, [busy]);

  useOverlayLayer(open, {
    onEscape: closeIfIdle,
    containerRef: cardRef,
    trapFocus: true,
  });

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (busy) return;
      if (
        wrapRef.current &&
        event.target instanceof Node &&
        !wrapRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, busy]);

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="popconfirm-anchor" ref={wrapRef}>
      <button
        type="button"
        className={className}
        disabled={disabled}
        title={buttonTitle}
        onClick={() => setOpen((prev) => !prev)}
      >
        {children}
      </button>
      {open && (
        <div
          ref={cardRef}
          tabIndex={-1}
          className="popconfirm-card"
          role="alertdialog"
          aria-modal="true"
          aria-label={title}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="popconfirm-head">
            <span className={`popconfirm-icon ${danger ? "is-danger" : ""}`}>
              <Icon name="alert" size={15} />
            </span>
            <div>
              <b>{title}</b>
              {desc && <p>{desc}</p>}
            </div>
          </div>
          <div className="popconfirm-actions">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              className={`btn btn-xs ${danger ? "btn-danger" : "btn-primary"}`}
              disabled={busy}
              onClick={() => void handleConfirm()}
            >
              {busy ? "处理中…" : confirmText}
            </button>
          </div>
        </div>
      )}
    </span>
  );
}

export function CopyTextButton({
  value,
  label = "复制",
  className = "",
  onCopied,
}: {
  value?: string | null;
  label?: string;
  className?: string;
  onCopied?: (copiedValue: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (!value || !value.trim()) return null;
  const targetValue = value.trim();

  const handleCopy = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const ok = await copyTextToClipboard(targetValue);
    if (!mountedRef.current) return;
    if (ok) {
      setCopyFailed(false);
      setCopied(true);
      onCopied?.(targetValue);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1600);
    } else {
      setCopied(false);
      setCopyFailed(true);
      timerRef.current = window.setTimeout(() => {
        setCopyFailed(false);
        timerRef.current = null;
      }, 2600);
    }
  };

  const stateClass = copied
    ? "is-copied"
    : copyFailed
      ? "is-copy-failed"
      : "";

  return (
    <button
      type="button"
      className={`copy-text-btn ${stateClass} ${className}`.trim()}
      onClick={(event) => {
        void handleCopy(event);
      }}
    >
      {copied ? "已复制 ✓" : copyFailed ? "复制受限，请选中复制" : label}
    </button>
  );
}

export function PdfUploadCard({
  file,
  required = false,
  hint = "支持标准电子发票 PDF，单个文件不超过 2MB",
  onSelect,
}: {
  file: File | null;
  required?: boolean;
  hint?: string;
  onSelect: (next: File | null) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files?.[0] ?? null;
    if (dropped) onSelect(dropped);
  };

  return (
    <div
      className={`pdf-upload-card ${dragging ? "is-dragging" : ""} ${file ? "has-file" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        required={required && !file}
        className="sr-only-input"
        onChange={(event) => {
          const picked = event.target.files?.[0] ?? null;
          onSelect(picked);
          event.target.value = "";
        }}
      />
      {file ? (
        <div className="pdf-file-summary">
          <span className="pdf-badge">PDF</span>
          <div className="pdf-file-meta">
            <b>{file.name}</b>
            <small>{(file.size / 1024).toFixed(1)} KB · 已就绪待上传</small>
          </div>
          <div className="row-actions">
            <button
              type="button"
              className="link-button"
              onClick={() => inputRef.current?.click()}
            >
              更换文件
            </button>
            <button
              type="button"
              className="link-button link-red"
              onClick={() => onSelect(null)}
            >
              移除
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="pdf-drop-trigger"
          onClick={() => inputRef.current?.click()}
        >
          <span className="pdf-upload-icon">
            <Icon name="download" size={20} />
          </span>
          <b>点击选择或拖拽电子发票 PDF 到此处</b>
          <small>{hint}</small>
        </button>
      )}
    </div>
  );
}

const SELLER_TYPE_OPTIONS: Array<{
  value: SellerType;
  title: string;
  desc: string;
  icon: string;
}> = [
  {
    value: "MERCHANT",
    title: "认证商家",
    desc: "标准实名商贸企业主体，支持清仓与批发双板块经营",
    icon: "shop",
  },
  {
    value: "FACTORY",
    title: "源头工厂",
    desc: "自有产线与大宗供货能力，前台展示源头工厂认证标识",
    icon: "warehouse",
  },
  {
    value: "SELF_OPERATED",
    title: "平台自营",
    desc: "平台直营仓店体系，买家订单支持在系统内申请电子发票",
    icon: "shield",
  },
];

export function SellerTypeRadioGroup({
  value,
  currentValue,
  allowedTypes,
  onChange,
}: {
  value: SellerType;
  currentValue?: SellerType;
  allowedTypes?: SellerType[];
  onChange: (next: SellerType) => void;
}) {
  const visibleOptions =
    allowedTypes && allowedTypes.length > 0
      ? SELLER_TYPE_OPTIONS.filter((card) => allowedTypes.includes(card.value))
      : SELLER_TYPE_OPTIONS;
  return (
    <div className="seller-radio-grid">
      {visibleOptions.map((card) => {
        const selected = value === card.value;
        const isCurrent = currentValue === card.value;
        return (
          <button
            key={card.value}
            type="button"
            className={`seller-radio-card ${selected ? "is-selected" : ""}`}
            onClick={() => onChange(card.value)}
          >
            <span className="seller-radio-head">
              <span className="seller-radio-icon">
                <Icon name={card.icon} size={16} />
              </span>
              <b>
                {card.title}
                {isCurrent ? "（当前）" : ""}
              </b>
              <i className="seller-radio-check">{selected ? "✓" : ""}</i>
            </span>
            <small>{card.desc}</small>
          </button>
        );
      })}
    </div>
  );
}

export function AccountQuickPickBar({
  accounts,
  value,
  onSelect,
  label = "已知账号快捷填入：",
}: {
  accounts: Array<[string, string]>;
  value: string;
  onSelect: (userId: string) => void;
  label?: string;
}) {
  if (accounts.length === 0) return null;
  return (
    <div className="preset-reason-wrap">
      <span className="preset-reason-label">{label}</span>
      <div className="quick-pill-bar">
        {accounts.map(([uid, name]) => (
          <button
            key={uid}
            type="button"
            className={`quick-pill ${value === uid ? "is-active" : ""}`}
            onClick={() => onSelect(uid)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

export function PermissionMatrix({
  groups,
  selected,
  onToggleCode,
  onToggleGroup,
}: {
  groups: Array<{ title: string; codes: string[] }>;
  selected: string[];
  onToggleCode: (code: string) => void;
  onToggleGroup: (codes: string[]) => void;
}) {
  return (
    <div className="perm-matrix-wrap mt-14">
      {groups.map((group) => {
        const checkedCount = group.codes.filter((c) =>
          selected.includes(c),
        ).length;
        const allChecked = checkedCount === group.codes.length;
        return (
          <div className="perm-matrix-group" key={group.title}>
            <div className="perm-matrix-head">
              <b>
                {group.title}
                <small>
                  （{checkedCount}/{group.codes.length}）
                </small>
              </b>
              <button
                type="button"
                className="link-button"
                onClick={() => onToggleGroup(group.codes)}
              >
                {allChecked ? "清空本组" : "全选本组"}
              </button>
            </div>
            <div className="permission-code-grid">
              {group.codes.map((permission) => (
                <label key={permission} className="live-category-chip">
                  <input
                    type="checkbox"
                    checked={selected.includes(permission)}
                    onChange={() => onToggleCode(permission)}
                  />
                  <span>{PERMISSION_LABELS[permission] ?? permission}</span>
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
