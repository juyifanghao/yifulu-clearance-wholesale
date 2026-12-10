import { useEffect, useState } from "react";
import { PictureOutlined } from "@ant-design/icons";
import { Image } from "antd";
import { fetchAuthorizedMerchantEvidenceUrl } from "../../../queries/merchantQueries";

export interface AfterSalesEvidenceGalleryProps {
  reason: string;
  evidenceIds: ReadonlyArray<string>;
}

/**
 * 买家申请原因与举证图片画廊（Ant Design v6 Image.PreviewGroup）：
 * 通过 fetchAuthorizedMerchantEvidenceUrl 加载受鉴权凭证图，并在卸载或凭证变更时阻止过期异步回写。
 */
export function AfterSalesEvidenceGallery({
  reason,
  evidenceIds,
}: AfterSalesEvidenceGalleryProps) {
  const [evidenceUrls, setEvidenceUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (evidenceIds.length === 0) return;
    let cancelled = false;
    void Promise.all(
      evidenceIds.map(async (evId) => {
        const url = await fetchAuthorizedMerchantEvidenceUrl(evId);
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
    <div className="space-y-2">
      <div className="text-console font-semibold text-ink-primary">
        买家申请原因与举证图片
      </div>
      <div className="space-y-3 rounded-lg border border-line bg-canvas-subtle p-3.5">
        <p className="m-0 text-dense text-ink-primary">{reason || "—"}</p>
        {evidenceIds.length > 0 && (
          <Image.PreviewGroup>
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
              {evidenceIds.map((evId, idx) => {
                const src = evidenceUrls[evId];
                return (
                  <div
                    key={evId}
                    className="flex h-20 items-center justify-center overflow-hidden rounded-md border border-line bg-surface p-1"
                  >
                    {src ? (
                      <Image
                        src={src}
                        alt={`买家举证 ${idx + 1}`}
                        height={70}
                        className="object-contain"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-2xs text-ink-muted">
                        <PictureOutlined className="text-sm" />
                        <span>举证图 {idx + 1}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Image.PreviewGroup>
        )}
      </div>
    </div>
  );
}
