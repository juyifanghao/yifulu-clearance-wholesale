import {
  useEffect,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { Icon } from "../../components/ui";
import { api } from "../../services/api";
import { fetchAuthorizedEvidenceUrl } from "./merchantApi";

export interface GalleryImageItem {
  id: string;
  name?: string;
  previewUrl?: string;
}

export function ProductGalleryUploader({
  images,
  listingId,
  isPublished = false,
  notExpired = true,
  maxCount = 8,
  disabled = false,
  uploading = false,
  label = "上传商品实拍图（支持拖拽或批量多选，PNG / JPG）",
  onAddFiles,
  onSetPrimary,
  onRemove,
}: {
  images: GalleryImageItem[];
  listingId?: string;
  isPublished?: boolean;
  notExpired?: boolean;
  maxCount?: number;
  disabled?: boolean;
  uploading?: boolean;
  label?: string;
  onAddFiles: (files: File[]) => Promise<void> | void;
  onSetPrimary: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const [dragActive, setDragActive] = useState(false);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});
  const [zoomSrc, setZoomSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const missing = images.filter(
      (img) =>
        !img.previewUrl &&
        !resolvedUrls[img.id] &&
        !api.getCachedEvidenceUrl(img.id) &&
        !(api.isLive() && listingId && isPublished && notExpired),
    );
    if (!api.isLive() || missing.length === 0) return;

    void Promise.all(
      missing.map(async (img) => {
        const url = await fetchAuthorizedEvidenceUrl(img.id);
        return [img.id, url] as const;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      const found: Record<string, string> = {};
      for (const [id, url] of pairs) {
        if (url) found[id] = url;
      }
      if (Object.keys(found).length > 0) {
        setResolvedUrls((prev) => ({ ...prev, ...found }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [images, listingId, isPublished, notExpired, resolvedUrls]);

  useEffect(() => {
    if (!zoomSrc) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setZoomSrc(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [zoomSrc]);

  const getThumbSrc = (item: GalleryImageItem): string => {
    if (failedIds[item.id]) return "";
    if (item.previewUrl) return item.previewUrl;
    const cached = api.getCachedEvidenceUrl(item.id);
    if (cached) return cached;
    if (resolvedUrls[item.id]) return resolvedUrls[item.id];
    if (api.isLive() && listingId && isPublished && notExpired) {
      return api.publicMediaUrl(listingId, item.id);
    }
    return "";
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const list = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (list.length > 0 && !disabled && !uploading) {
      void onAddFiles(list);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    if (!disabled && !uploading && images.length < maxCount) {
      setDragActive(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (disabled || uploading || images.length >= maxCount) return;
    const dropped = Array.from(event.dataTransfer.files || []);
    if (dropped.length > 0) {
      void onAddFiles(dropped);
    }
  };

  const canAddMore = !disabled && images.length < maxCount;

  return (
    <div className="gallery-uploader">
      {canAddMore && (
        <label
          className={`gallery-dropzone ${dragActive ? "is-dragover" : ""} ${
            uploading ? "is-uploading" : ""
          }`.trim()}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <input
            type="file"
            accept="image/png,image/jpeg"
            multiple
            disabled={disabled || uploading || images.length >= maxCount}
            onChange={handleFileChange}
            aria-label="上传商品实拍图片"
          />
          <span className="gallery-dropzone-icon">
            <Icon name="plus" size={18} />
          </span>
          <span className="gallery-dropzone-text">
            <b>
              {uploading
                ? "正在上传实拍图…"
                : `${label}（${images.length}/${maxCount}）`}
            </b>
            <small>第 1 张默认作为商品主图，支持一键切换主图与点击放大预览</small>
          </span>
        </label>
      )}

      {images.length > 0 && (
        <div className="gallery-thumb-grid">
          {images.map((item, idx) => {
            const src = getThumbSrc(item);
            const isPrimary = idx === 0;
            return (
              <div
                className={`gallery-thumb-card ${isPrimary ? "is-primary" : ""}`.trim()}
                key={item.id}
              >
                <button
                  type="button"
                  className="gallery-thumb-preview"
                  onClick={() => {
                    if (src) setZoomSrc(src);
                  }}
                  title={src ? "点击查看大图" : `实拍图 ${idx + 1}`}
                >
                  {src ? (
                    <img
                      src={src}
                      alt={item.name || `商品实拍图 ${idx + 1}`}
                      onError={() =>
                        setFailedIds((prev) => ({ ...prev, [item.id]: true }))
                      }
                    />
                  ) : (
                    <span className="gallery-thumb-fallback">
                      <Icon name="box" size={22} />
                      <small>实拍图 {idx + 1}</small>
                    </span>
                  )}
                </button>

                {isPrimary ? (
                  <span className="gallery-primary-badge">主图</span>
                ) : (
                  !disabled && (
                    <button
                      type="button"
                      className="gallery-set-primary-btn"
                      onClick={() => onSetPrimary(item.id)}
                    >
                      设为主图
                    </button>
                  )
                )}

                {!disabled && (
                  <button
                    type="button"
                    className="gallery-remove-btn"
                    onClick={() => onRemove(item.id)}
                    aria-label={`移除第${idx + 1}张图片`}
                    title="移除图片"
                  >
                    <Icon name="close" size={12} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {zoomSrc && (
        <div
          className="gallery-lightbox-backdrop"
          onClick={() => setZoomSrc(null)}
          role="dialog"
          aria-modal="true"
          aria-label="商品图片放大预览"
        >
          <div
            className="gallery-lightbox-body"
            onClick={(e) => e.stopPropagation()}
          >
            <img src={zoomSrc} alt="商品实拍大图预览" />
            <button
              type="button"
              className="gallery-lightbox-close"
              onClick={() => setZoomSrc(null)}
              aria-label="关闭大图预览"
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
