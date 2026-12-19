import { useCallback, useMemo, type MutableRefObject } from "react";
import type { BuyerFavoriteItemResponseDTO } from "../../../generated/contracts";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import { queryKeys } from "../../../queries/queryKeys";
import { useStorefrontFavoritesQuery } from "../../../queries/storefrontQueries";
import type { LiveUser, ToastMessage } from "../../../types";
import {
  isDirectPublicMediaUrl,
  storefrontApi,
  translateStorefrontError,
} from "../storefrontApi";
import type { CatalogItem } from "../storefrontTypes";

function mapFavoriteDtoToCatalogItem(
  fav: BuyerFavoriteItemResponseDTO,
): CatalogItem {
  const isClearance = fav.scene === "CLEARANCE";
  const priceCents = fav.unitPriceCents ?? 0;
  const images = fav.firstImage ? [fav.firstImage] : [];
  return {
    id: fav.listingId,
    scene: isClearance ? "CLEARANCE" : "WHOLESALE",
    merchantId: fav.merchantId,
    merchantName: fav.shopName,
    sellerType: fav.sellerType,
    available: fav.available ? 1 : 0,
    availability: fav.availability,
    title: fav.title,
    category: "",
    priceCents,
    moqUnitPriceCents: priceCents,
    unit: fav.unit || undefined,
    images: isClearance ? undefined : images,
    publicUrl: isDirectPublicMediaUrl(fav.firstImage) ? fav.firstImage : undefined,
    disclosure: isClearance && images.length > 0 ? { images } : undefined,
  };
}

export function useStorefrontFavorites({
  user,
  activeUserIdRef,
  baseCatalogById,
  requireLogin,
  onNotify,
}: {
  user: LiveUser | null;
  activeUserIdRef: MutableRefObject<string | null>;
  baseCatalogById: Map<string, CatalogItem>;
  requireLogin: (
    action: (loggedUser: LiveUser) => void,
    prompt?: string,
  ) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const queryClient = useAppQueryClient();
  const favoritesQuery = useStorefrontFavoritesQuery(user?.id);

  const invalidateFavorites = useCallback(
    async (actorId: string) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.buyer.resource(actorId, "favorites"),
      });
    },
    [queryClient],
  );

  const favoriteResponse = user ? favoritesQuery.data : undefined;
  const staleFavoriteIds = useMemo(
    () => favoriteResponse?.staleListingIds ?? [],
    [favoriteResponse?.staleListingIds],
  );
  const availableFavoriteDtos = useMemo(() => {
    const staleSet = new Set(staleFavoriteIds);
    return (favoriteResponse?.items ?? []).filter(
      (it) => it.status !== "stale" && !staleSet.has(it.listingId),
    );
  }, [favoriteResponse?.items, staleFavoriteIds]);

  const favoriteIdSet = useMemo(
    () => new Set(availableFavoriteDtos.map((it) => it.listingId)),
    [availableFavoriteDtos],
  );
  const favoriteItems = useMemo(
    () =>
      availableFavoriteDtos.map(
        (fav) =>
          baseCatalogById.get(fav.listingId) ?? mapFavoriteDtoToCatalogItem(fav),
      ),
    [availableFavoriteDtos, baseCatalogById],
  );

  const handleToggleFavorite = useCallback(
    (item: CatalogItem) => {
      requireLogin((loggedUser) => {
        void (async () => {
          try {
            const res = await storefrontApi.toggleBuyerFavorite(item.id);
            if (activeUserIdRef.current !== loggedUser.id) return;
            await invalidateFavorites(loggedUser.id);
            onNotify(
              res.favorited
                ? `已收藏「${item.title}」`
                : `已取消收藏「${item.title}」`,
              "info",
            );
          } catch (cause) {
            if (activeUserIdRef.current !== loggedUser.id) return;
            onNotify(
              translateStorefrontError(cause, "收藏操作失败，请稍后重试"),
              "warning",
            );
          }
        })();
      }, "请登录会员账号后收藏常购货源");
    },
    [activeUserIdRef, invalidateFavorites, onNotify, requireLogin],
  );

  const handleRemoveFavorite = useCallback(
    (listingId: string) => {
      if (!user) return;
      const target = favoriteItems.find((it) => it.id === listingId);
      void (async () => {
        try {
          await storefrontApi.toggleBuyerFavorite(listingId);
          if (activeUserIdRef.current !== user.id) return;
          await invalidateFavorites(user.id);
          onNotify(
            target ? `已取消收藏「${target.title}」` : "已移除失效收藏",
            "info",
          );
        } catch (cause) {
          if (activeUserIdRef.current !== user.id) return;
          onNotify(
            translateStorefrontError(cause, "取消收藏失败，请稍后重试"),
            "warning",
          );
        }
      })();
    },
    [activeUserIdRef, favoriteItems, invalidateFavorites, onNotify, user],
  );

  const handleClearStaleFavorites = useCallback(() => {
    if (!user) return;
    void (async () => {
      try {
        const res = await storefrontApi.clearStaleBuyerFavorites();
        if (activeUserIdRef.current !== user.id) return;
        await invalidateFavorites(user.id);
        onNotify(
          `已清理 ${res.removedCount || staleFavoriteIds.length} 件失效收藏`,
          "info",
        );
      } catch (cause) {
        if (activeUserIdRef.current !== user.id) return;
        onNotify(
          translateStorefrontError(cause, "清理失效收藏失败，请稍后重试"),
          "warning",
        );
      }
    })();
  }, [activeUserIdRef, invalidateFavorites, onNotify, staleFavoriteIds.length, user]);

  return {
    staleFavoriteIds,
    favoriteIdSet,
    favoriteItems,
    handleToggleFavorite,
    handleRemoveFavorite,
    handleClearStaleFavorites,
  };
}
