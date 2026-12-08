import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useOverlayLayer } from "../overlayStack";
import { Icon } from "../primitives";

/** 抽屉或弹窗存在未保存修改时的二次确认提示条 */
export function DirtyCloseConfirmBar({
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

/** 凭证大图全屏灯箱预览 */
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

/** 右侧滑出抽屉面板（内置焦点陷阱、Esc 关闭与未保存拦截） */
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

/** 居中模态对话框（内置焦点陷阱、Esc 关闭与未保存拦截） */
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
