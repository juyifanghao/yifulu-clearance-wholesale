const TARGET_COMPRESS_TRIGGER_BYTES = Math.floor(1.8 * 1024 * 1024);
export const MAX_UPLOAD_EVIDENCE_BYTES = 2 * 1024 * 1024;
export const MAX_PRE_COMPRESS_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_DIMENSION = 1920;
const SAFE_IMAGE_EXT_RE = /\.(?:jpe?g|png|webp)$/i;
const SAFE_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

function isCompressibleImage(file: File): boolean {
  const mime = (file.type || "").toLowerCase();
  if (mime === "image/svg+xml" || mime === "image/gif") return false;
  return SAFE_IMAGE_MIMES.has(mime) || (!mime && SAFE_IMAGE_EXT_RE.test(file.name));
}

async function decodeImageSource(
  file: File,
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void } | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close?.(),
      };
    } catch {
      // fallback to Image
    }
  }
  if (typeof Image === "undefined" || typeof URL === "undefined") return null;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("image decode failed"));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Top 9：上传前自动压缩大于 1.8MB 的手机原图（最大边 1920px，JPEG 渐进质量），
 * 确保 5~10MB 实拍图在 Web 端可直传成功；在无 Canvas/图像解码的测试环境静默回退原文件。
 */
export async function compressImageIfOversized(file: File): Promise<File> {
  if (file.size <= TARGET_COMPRESS_TRIGGER_BYTES) return file;
  if (!isCompressibleImage(file)) return file;
  if (typeof document === "undefined") return file;

  const decoded = await decodeImageSource(file);
  if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
    return file;
  }
  try {
    const longest = Math.max(decoded.width, decoded.height);
    const baseScale = longest > MAX_DIMENSION ? MAX_DIMENSION / longest : 1;
    const attempts: Array<{ scale: number; quality: number }> = [
      { scale: baseScale, quality: 0.82 },
      { scale: baseScale, quality: 0.65 },
      { scale: Math.min(baseScale, 1280 / Math.max(1, longest)), quality: 0.55 },
    ];
    const baseName = file.name.replace(/\.[^.]+$/, "") || "photo";

    for (const attempt of attempts) {
      const width = Math.max(1, Math.round(decoded.width * attempt.scale));
      const height = Math.max(1, Math.round(decoded.height * attempt.scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      decoded.draw(ctx, width, height);
      const blob = await canvasToBlob(canvas, "image/jpeg", attempt.quality);
      if (blob && blob.size > 0 && blob.size <= MAX_UPLOAD_EVIDENCE_BYTES) {
        return new File([blob], `${baseName}.jpg`, {
          type: "image/jpeg",
          lastModified: file.lastModified,
        });
      }
    }
    return file;
  } finally {
    decoded.cleanup();
  }
}
