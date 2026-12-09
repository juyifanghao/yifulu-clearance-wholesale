import { useEffect, useRef, useState, type MouseEvent } from "react";
import { copyTextToClipboard } from "../../utils/clipboard";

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
