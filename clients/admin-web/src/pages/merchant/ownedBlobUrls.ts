import type { GalleryImageItem } from "./ProductGalleryUploader";

export interface OwnedBlobUrlRegistry {
  trackAll: (localUrls: ReadonlyMap<string, string>) => void;
  revoke: (id: string) => void;
  handoff: (
    images: ReadonlyArray<{ id: string }>,
    cacheUrl: (id: string, url: string) => void,
  ) => void;
  revokeAll: () => void;
}

export function createOwnedBlobUrlRegistry(): OwnedBlobUrlRegistry {
  const urls = new Map<string, string>();
  return {
    trackAll(localUrls) {
      for (const [id, url] of localUrls.entries()) {
        const previous = urls.get(id);
        if (previous && previous !== url) URL.revokeObjectURL(previous);
        urls.set(id, url);
      }
    },
    revoke(id) {
      const owned = urls.get(id);
      if (owned) {
        URL.revokeObjectURL(owned);
        urls.delete(id);
      }
    },
    handoff(images, cacheUrl) {
      for (const img of images) {
        const owned = urls.get(img.id);
        if (owned) {
          cacheUrl(img.id, owned);
          urls.delete(img.id);
        }
      }
    },
    revokeAll() {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}

function revokeUrlMap(localUrls: Map<string, string>) {
  for (const url of localUrls.values()) URL.revokeObjectURL(url);
  localUrls.clear();
}

export async function uploadMerchantGalleryFiles(
  files: ReadonlyArray<File>,
  deps: {
    isLive: boolean;
    mockPrefix: string;
    uploadProductImage: (file: File) => Promise<string>;
    getCachedEvidenceUrl: (evidenceId: string) => string | undefined;
    isMounted: () => boolean;
  },
): Promise<{
  uploaded: GalleryImageItem[];
  localUrls: Map<string, string>;
}> {
  const uploaded: GalleryImageItem[] = [];
  const localUrls = new Map<string, string>();
  try {
    for (const file of files) {
      if (!deps.isMounted()) {
        revokeUrlMap(localUrls);
        return { uploaded: [], localUrls };
      }
      const id = deps.isLive
        ? await deps.uploadProductImage(file)
        : `${deps.mockPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
      if (!deps.isMounted()) {
        revokeUrlMap(localUrls);
        return { uploaded: [], localUrls };
      }
      const cached = deps.getCachedEvidenceUrl(id);
      const previewUrl = cached ?? URL.createObjectURL(file);
      if (!cached) {
        const previous = localUrls.get(id);
        if (previous && previous !== previewUrl) URL.revokeObjectURL(previous);
        localUrls.set(id, previewUrl);
      }
      uploaded.push({ id, name: file.name, previewUrl });
    }
    return { uploaded, localUrls };
  } catch (cause) {
    revokeUrlMap(localUrls);
    throw cause;
  }
}
