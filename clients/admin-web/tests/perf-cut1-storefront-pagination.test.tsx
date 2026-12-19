// @vitest-environment happy-dom

import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { useStorefrontCatalogAndBuyerData } from "../src/pages/storefront/app/useStorefrontCatalogAndBuyerData";
import { CatalogResultsSection } from "../src/pages/storefront/catalog/CatalogResultsSection";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type { CatalogItem } from "../src/pages/storefront/storefrontTypes";
import { buyerClient } from "../src/services/buyerClient";

function makeItem(id: string, title = id): CatalogItem {
  return {
    id,
    listingId: id,
    lotId: id,
    scene: "WHOLESALE",
    merchantId: "m_perf_1",
    merchantName: "源头示范仓",
    sellerType: "FACTORY",
    category: "GENERAL",
    title,
    availability: "AVAILABLE",
    available: 100,
    minOrderQty: 1,
    purchaseStep: 1,
    unit: "件",
    priceCents: 1200,
    tiers: [{ minQty: 1, unitPriceCents: 1200 }],
    images: [],
    imageUrls: [],
  } as unknown as CatalogItem;
}

describe("Cut 1 storefront pagination & payment orderId filter", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("issues only one catalog query when filtered, guards baseCatalogReady, and paginates on demand", async () => {
    const qc = createAppQueryClient();
    registerAppQueryClient(qc);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ status: "UP", pcStorefrontEnabled: true }),
    );
    vi.spyOn(storefrontApi, "loadCategories").mockResolvedValue([]);
    const pageSpy = vi
      .spyOn(buyerClient, "loadCatalogPage")
      .mockImplementation(async (params) => {
        if (!params.cursor) {
          return {
            items: [makeItem("cat_1", "胶带一号")],
            nextCursor: "cur_page_2",
          };
        }
        return {
          items: [makeItem("cat_2", "胶带二号")],
          nextCursor: null,
        };
      });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => {
        const activeUserIdRef = useRef<string | null>(null);
        return useStorefrontCatalogAndBuyerData({
          user: null,
          activeUserIdRef,
          catalogParams: {
            scene: "CLEARANCE",
            category: "PACKAGING",
            q: "胶带",
            singleUnitOnly: true,
          },
          requireLogin: () => undefined,
          onOpenCartDrawer: () => undefined,
          onNotify: () => undefined,
        });
      },
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.catalogLoading).toBe(false);
    });

    expect(pageSpy).toHaveBeenCalledTimes(1);
    expect(pageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        scene: "CLEARANCE",
        category: "PACKAGING",
        q: "胶带",
        singleUnitOnly: true,
        cursor: undefined,
      }),
    );
    expect(result.current.allItems.map((it) => it.id)).toEqual(["cat_1"]);
    // Cold-start filtered view falls back to current page items without extra fetch
    expect(result.current.baseCatalogItems.map((it) => it.id)).toEqual([
      "cat_1",
    ]);
    expect(result.current.catalogHasMore).toBe(true);
    expect(result.current.baseCatalogReady).toBe(false);

    await act(async () => {
      result.current.loadMoreCatalog();
    });

    await waitFor(() => {
      expect(result.current.allItems.map((it) => it.id)).toEqual([
        "cat_1",
        "cat_2",
      ]);
    });
    expect(pageSpy).toHaveBeenCalledTimes(2);
    expect(pageSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scene: "CLEARANCE",
        category: "PACKAGING",
        q: "胶带",
        singleUnitOnly: true,
        cursor: "cur_page_2",
      }),
    );
    expect(result.current.catalogHasMore).toBe(false);
    expect(result.current.baseCatalogReady).toBe(false);
  });

  it("keeps baseCatalogReady false until the final unfiltered page is loaded", async () => {
    const qc = createAppQueryClient();
    registerAppQueryClient(qc);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ status: "UP", pcStorefrontEnabled: true }),
    );
    vi.spyOn(storefrontApi, "loadCategories").mockResolvedValue([]);
    vi.spyOn(buyerClient, "loadCatalogPage")
      .mockResolvedValueOnce({
        items: [makeItem("all_1")],
        nextCursor: "cur_2",
      })
      .mockResolvedValueOnce({
        items: [makeItem("all_2")],
        nextCursor: null,
      });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => {
        const activeUserIdRef = useRef<string | null>(null);
        return useStorefrontCatalogAndBuyerData({
          user: null,
          activeUserIdRef,
          requireLogin: () => undefined,
          onOpenCartDrawer: () => undefined,
          onNotify: () => undefined,
        });
      },
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.catalogLoading).toBe(false);
    });
    expect(result.current.catalogHasMore).toBe(true);
    expect(result.current.baseCatalogReady).toBe(false);

    await act(async () => {
      result.current.loadMoreCatalog();
    });

    await waitFor(() => {
      expect(result.current.catalogHasMore).toBe(false);
    });
    expect(result.current.baseCatalogReady).toBe(true);
  });

  it("renders bottom 加载更多 button and inline retry state in CatalogResultsSection", () => {
    const onLoadMore = vi.fn();
    const { rerender } = render(
      <CatalogResultsSection
        filteredItems={[makeItem("p1", "现货胶带")]}
        multiSkuKeys={new Set()}
        loading={false}
        error=""
        hasMore
        loadingMore={false}
        loadMoreError=""
        onLoadMore={onLoadMore}
        onResetFilters={vi.fn()}
        onSelectProduct={vi.fn()}
        onQuickAddToCart={vi.fn(async () => undefined)}
        onOpenShop={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    const loadMoreBtn = screen.getByTestId("catalog-load-more-btn");
    expect(loadMoreBtn.textContent).toBe("加载更多");
    fireEvent.click(loadMoreBtn);
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    rerender(
      <CatalogResultsSection
        filteredItems={[makeItem("p1", "现货胶带")]}
        multiSkuKeys={new Set()}
        loading={false}
        error=""
        hasMore
        loadingMore={false}
        loadMoreError="网络超时"
        onLoadMore={onLoadMore}
        onResetFilters={vi.fn()}
        onSelectProduct={vi.fn()}
        onQuickAddToCart={vi.fn(async () => undefined)}
        onOpenShop={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getAllByText("现货胶带").length).toBeGreaterThan(0);
    expect(screen.getByRole("alert").textContent).toBe("网络超时");
    expect(screen.getByTestId("catalog-load-more-btn").textContent).toBe(
      "重试加载更多",
    );
  });

  it("forwards orderId to /api/query in buyerClient.loadBuyerPayments", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ data: { items: [], nextCursor: null } }));

    await buyerClient.loadBuyerPayments(undefined, { orderId: "ord_12345" });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const requestedUrl = new URL(
      String(fetchSpy.mock.calls[0]?.[0]),
      "http://localhost",
    );
    expect(requestedUrl.pathname).toBe("/api/query");
    expect(requestedUrl.searchParams.get("view")).toBe("payments");
    expect(requestedUrl.searchParams.get("scope")).toBe("buyer");
    expect(requestedUrl.searchParams.get("orderId")).toBe("ord_12345");
  });
});
