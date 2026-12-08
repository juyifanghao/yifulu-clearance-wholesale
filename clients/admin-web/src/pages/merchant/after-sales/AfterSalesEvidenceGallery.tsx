import { useEffect, useState } from "react";
import { api } from "../../../services/api";
import { fetchAuthorizedEvidenceUrl } from "../merchantApi";

export interface AfterSalesEvidenceGalleryProps {
  reason: string;
  evidenceIds: ReadonlyArray<string>;
  onZoom: (url: string) => void;
}

/**
 * 买家申请原因与举证图片画廊：
 * 通过 fetchAuthorizedEvidenceUrl 加载受鉴权凭证图（由 apiCore 有界缓存统一管理 ObjectURL 生命周期与会话重置回收），
 * 并在卸载或凭证变更时阻止过期异步回写。
 */
export function AfterSalesEvidenceGallery({
  reason,
  evidenceIds,
  onZoom,
}: AfterSalesEvidenceGalleryProps) {
  const [evidenceUrls, setEvidenceUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!api.isLive() || evidenceIds.length === 0) return;
    let cancelled = false;
    void Promise.all(
      evidenceIds.map(async (evId) => {
        const url = await fetchAuthorizedEvidenceUrl(evId);
        return [evId, url] as const;
      }),
    ).then((entries) => {
      if (cancelled) return;
      const loaded: Record<string, string> = {};
      for (const [id, url] of entries) {
        if (url) loaded[id] = url;
      }
      if (Object.keys(loaded).length > 0) {
        setEvidenceUrls((prev) => ({ ...prev, ...loaded }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [evidenceIds]);

  return (
    <>
      <div className="order-section-title">买家申请原因与举证图片</div>
      <div className="merchant-reason-box">
        <p>{reason}</p>
        {evidenceIds.length > 0 && (
          <div className="aftersales-evidence-grid">
            {evidenceIds.map((evId, idx) => (
              <button
                type="button"
                key={evId}
                className="aftersales-evidence-thumb"
                onClick={() => {
                  if (evidenceUrls[evId]) {
                    onZoom(evidenceUrls[evId]);
                  }
                }}
                title="点击放大查看买家举证"
              >
                {evidenceUrls[evId] ? (
                  <img
                    src={evidenceUrls[evId]}
                    alt={`买家举证 ${idx + 1}`}
                  />
                ) : (
                  <span>举证图 {idx + 1}</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
