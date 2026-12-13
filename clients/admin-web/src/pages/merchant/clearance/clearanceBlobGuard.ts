import { uploadMerchantProductEvidence as uploadProductImage } from "../../../queries/merchantQueries";
import { api } from "../../../services/api";
import type { GalleryImageItem } from "../ProductGalleryUploader";

export interface ClearanceBlobRegistry {
  track: (url: string) => void;
  revoke: (url?: string) => void;
  handoffToCache: (images: GalleryImageItem[]) => void;
  revokeAll: () => void;
}

export function createClearanceBlobRegistry(): ClearanceBlobRegistry {
  const owned = new Set<string>();
  return {
    track(url: string) {
      if (url.startsWith("blob:")) {
        owned.add(url);
      }
    },
    revoke(url?: string) {
      if (!url || !owned.has(url)) return;
      owned.delete(url);
      URL.revokeObjectURL(url);
    },
    handoffToCache(images: GalleryImageItem[]) {
      for (const img of images) {
        const url = img.previewUrl;
        if (!url || !owned.has(url)) continue;
        owned.delete(url);
        api.cacheEvidenceUrl(img.id, url);
      }
    },
    revokeAll() {
      for (const url of owned) {
        URL.revokeObjectURL(url);
      }
      owned.clear();
    },
  };
}

export async function uploadClearanceGalleryFiles(
  files: File[],
  options: {
    isMounted: () => boolean;
    registry: ClearanceBlobRegistry;
  },
): Promise<GalleryImageItem[] | null> {
  const uploaded: GalleryImageItem[] = [];
  const batchUrls: string[] = [];
  try {
    for (const file of files) {
      if (!options.isMounted()) {
        for (const url of batchUrls) options.registry.revoke(url);
        return null;
      }
      const id = await uploadProductImage(file);
      if (!options.isMounted()) {
        for (const url of batchUrls) options.registry.revoke(url);
        return null;
      }
      const cachedUrl = api.getCachedEvidenceUrl(id);
      const previewUrl = cachedUrl ?? URL.createObjectURL(file);
      if (!cachedUrl) {
        options.registry.track(previewUrl);
        batchUrls.push(previewUrl);
      }
      uploaded.push({ id, name: file.name, previewUrl });
    }
    if (!options.isMounted()) {
      for (const url of batchUrls) options.registry.revoke(url);
      return null;
    }
    return uploaded;
  } catch (cause) {
    for (const url of batchUrls) options.registry.revoke(url);
    throw cause;
  }
}
