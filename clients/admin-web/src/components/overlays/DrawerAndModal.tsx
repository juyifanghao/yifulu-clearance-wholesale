import { useRef } from "react";
import { useOverlayLayer } from "../overlayStack";
import { Icon } from "../primitives";

/** 凭证大图全屏灯箱预览（供尚未迁移的商家工作台图集复用，留待 Wave F4 统一迁入 Antd Image） */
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
