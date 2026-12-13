// @vitest-environment happy-dom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppQueryClient, registerAppQueryClient } from "../src/hooks/useAppQueryClient";
import {
  createClearanceBlobRegistry,
  uploadClearanceGalleryFiles,
} from "../src/pages/merchant/clearance/clearanceBlobGuard";
import { OrderPhoto } from "../src/pages/storefront/StorefrontPrimitives";
import * as merchantQueries from "../src/queries/merchantQueries";
import { api } from "../src/services/api";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Live E2E media regressions (G02 blob guard & G04 OrderPhoto)", () => {
  it("uploadClearanceGalleryFiles reuses cached blob URL without revoking on handoff", async () => {
    const cachedBlob = "blob:http://127.0.0.1:8080/cached-existing-1";
    vi.spyOn(merchantQueries, "uploadMerchantProductEvidence").mockResolvedValue("ev_clearance_1");
    vi.spyOn(api, "getCachedEvidenceUrl").mockReturnValue(cachedBlob);
    const cacheSpy = vi.spyOn(api, "cacheEvidenceUrl").mockImplementation(() => {});
    const createSpy = vi.spyOn(URL, "createObjectURL");
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const registry = createClearanceBlobRegistry();
    const file = new File([new Uint8Array([1, 2, 3])], "lot.png", { type: "image/png" });
    const uploaded = await uploadClearanceGalleryFiles([file], {
      isMounted: () => true,
      registry,
    });

    expect(uploaded).toEqual([{ id: "ev_clearance_1", name: "lot.png", previewUrl: cachedBlob }]);
    expect(createSpy).not.toHaveBeenCalled();

    registry.handoffToCache(uploaded ?? []);
    registry.revokeAll();
    expect(cacheSpy).not.toHaveBeenCalled();
    expect(revokeSpy).not.toHaveBeenCalled();
  });

  it("OrderPhoto loads order snapshot evidence directly via order-media without probing public /api/media", async () => {
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const blobUrl = "blob:http://127.0.0.1:8080/order-media-1";
    const fetchOrderMediaSpy = vi
      .spyOn(storefrontApi, "fetchOrderMediaObjectUrl")
      .mockResolvedValue(blobUrl);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <OrderPhoto
          orderId="ord_hist_1"
          listingId="off_revised_1"
          disclosureSnapshot={JSON.stringify({ images: ["file_snap_1"] })}
          title="改价重审商品"
        />
      </QueryClientProvider>,
    );

    expect(container.querySelector('img[src*="/api/media/"]')).toBeNull();
    await waitFor(() => {
      expect(fetchOrderMediaSpy).toHaveBeenCalledWith("ord_hist_1", "file_snap_1");
      const img = container.querySelector("img");
      expect(img?.getAttribute("src")).toBe(blobUrl);
    });
  });
});
