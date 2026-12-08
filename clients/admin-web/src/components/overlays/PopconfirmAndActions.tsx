import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { copyTextToClipboard } from "../../utils/clipboard";
import { useOverlayLayer } from "../overlayStack";
import { Icon } from "../primitives";

/** 快捷预设原因选项条 */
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

/** 轻量气泡二次确认组件 */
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

/** 带剪贴板状态反馈的复制文本按钮 */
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
