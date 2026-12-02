import { useEffect, useState } from "react";
import { api } from "../services/api";
import { ImageLightbox } from "./Overlays";
import { CopyId, Icon } from "./primitives";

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
