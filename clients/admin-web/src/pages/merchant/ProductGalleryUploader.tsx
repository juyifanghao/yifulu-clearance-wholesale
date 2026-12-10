import { useEffect, useRef, useState } from "react";
import {
  DeleteOutlined,
  InboxOutlined,
  PictureOutlined,
} from "@ant-design/icons";
import { Alert, Button, Image, Tag, Upload } from "antd";
import { validateEvidenceFile } from "../../components/console/ConsoleEvidenceUpload";
import { fetchAuthorizedMerchantEvidenceUrl } from "../../queries/merchantQueries";
import { api } from "../../services/api";

export interface GalleryImageItem {
  id: string;
  name?: string;
  previewUrl?: string;
}

/**
 * 商品实拍图集上传与主图切换组件（Ant Design v6 Upload.Dragger + Image.PreviewGroup）：
 * 复用 `validateEvidenceFile` 统一校验（<= 2MB 安全光栅图片），支持首图主图切换与鉴权缩略图解析。
 */
export function ProductGalleryUploader({
  images,
  listingId,
  isPublished = false,
  notExpired = true,
  maxCount = 8,
  disabled = false,
  uploading = false,
  label = "上传商品实拍图",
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
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});
  const [validationError, setValidationError] = useState("");
  const pendingBatchRef = useRef<File[]>([]);
  const batchScheduledRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const missing = images.filter(
      (img) =>
        !img.previewUrl &&
        !resolvedUrls[img.id] &&
        !api.getCachedEvidenceUrl(img.id) &&
        !(listingId && isPublished && notExpired),
    );
    if (missing.length === 0) return;

    void Promise.all(
      missing.map(async (img) => {
        const url = await fetchAuthorizedMerchantEvidenceUrl(img.id);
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

  const getThumbSrc = (item: GalleryImageItem): string => {
    if (failedIds[item.id]) return "";
    if (item.previewUrl) return item.previewUrl;
    const cached = api.getCachedEvidenceUrl(item.id);
    if (cached) return cached;
    if (resolvedUrls[item.id]) return resolvedUrls[item.id];
    if (listingId && isPublished && notExpired) {
      return api.publicMediaUrl(listingId, item.id);
    }
    return "";
  };

  const canAddMore = !disabled && images.length < maxCount;

  return (
    <div className="space-y-3">
      {canAddMore && (
        <Upload.Dragger
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          multiple
          showUploadList={false}
          disabled={disabled || uploading || images.length >= maxCount}
          aria-label="上传商品实拍图片"
          beforeUpload={(file) => {
            const checked = validateEvidenceFile(file, "image");
            if (!checked.ok) {
              setValidationError(checked.error);
              return Upload.LIST_IGNORE;
            }
            const remaining = maxCount - images.length - pendingBatchRef.current.length;
            if (remaining <= 0) {
              setValidationError(`最多可上传 ${maxCount} 张实拍图片`);
              return Upload.LIST_IGNORE;
            }
            setValidationError("");
            pendingBatchRef.current.push(file);
            if (!batchScheduledRef.current) {
              batchScheduledRef.current = true;
              queueMicrotask(() => {
                batchScheduledRef.current = false;
                const batch = pendingBatchRef.current.splice(0);
                if (batch.length > 0 && !disabled && !uploading) {
                  void onAddFiles(batch);
                }
              });
            }
            return false;
          }}
        >
          <div className="py-1.5">
            <p className="ant-upload-drag-icon mb-1">
              <InboxOutlined />
            </p>
            <p className="m-0 text-console font-medium text-ink-primary">
              {uploading
                ? "正在上传实拍图片…"
                : `${label}（${images.length}/${maxCount}）`}
            </p>
            <p className="mt-0.5 mb-0 text-caption text-ink-muted">
              支持 JPG / PNG / WebP（单张不超过 2MB），首图作为商品主图，支持多选拖拽
            </p>
          </div>
        </Upload.Dragger>
      )}

      {validationError && (
        <Alert type="error" showIcon title={validationError} />
      )}

      {images.length > 0 && (
        <Image.PreviewGroup>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {images.map((item, idx) => {
              const src = getThumbSrc(item);
              const isPrimary = idx === 0;
              return (
                <div
                  key={item.id}
                  className={[
                    "relative flex flex-col justify-between rounded-lg border p-2",
                    isPrimary
                      ? "border-brand-merchant bg-brand-merchant-soft"
                      : "border-line bg-canvas-subtle",
                  ].join(" ")}
                >
                  <div className="flex h-24 items-center justify-center overflow-hidden rounded bg-surface">
                    {src ? (
                      <Image
                        src={src}
                        alt={item.name || `商品实拍图 ${idx + 1}`}
                        height={92}
                        className="object-contain"
                        onError={() =>
                          setFailedIds((prev) => ({ ...prev, [item.id]: true }))
                        }
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-caption text-ink-muted">
                        <PictureOutlined className="text-base" />
                        <span>实拍图 {idx + 1}</span>
                      </div>
                    )}
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-1">
                    {isPrimary ? (
                      <Tag color="orange" variant="filled" className="m-0 text-2xs">
                        主图
                      </Tag>
                    ) : !disabled ? (
                      <Button
                        size="small"
                        type="link"
                        className="h-auto p-0 text-caption"
                        onClick={() => onSetPrimary(item.id)}
                      >
                        设为主图
                      </Button>
                    ) : (
                      <span className="text-2xs text-ink-muted">附图</span>
                    )}

                    {!disabled && (
                      <Button
                        size="small"
                        type="text"
                        danger
                        icon={<DeleteOutlined />}
                        onClick={() => onRemove(item.id)}
                        aria-label={`移除第${idx + 1}张图片`}
                        title="移除图片"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Image.PreviewGroup>
      )}
    </div>
  );
}
