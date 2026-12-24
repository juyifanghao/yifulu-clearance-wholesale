package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.api.dto.trade.FrequentPurchaseItemResponseDTO;
import java.util.List;

/** 小程序/PC 旗舰首屏聚合只读 CQRS 投影响应（对应 {@code GET /api/portal/home}，纯整数/长整数零浮点）。 */
public record PortalHomeResponseDTO(
        long serverNowEpochMs,
        String brandName,
        String legalEntityName,
        String supportPhone,
        String siteNotice,
        List<String> enabledScenes,
        List<String> allowedSellerTypes,
        List<BannerDTO> banners,
        List<KingkongCategoryDTO> kingkongCategories,
        DualChannelSummaryDTO dualChannels,
        long flashEndsAtEpochMs,
        List<FlashDealDTO> flashDeals,
        List<HotRankingDTO> hotRankings,
        List<FrequentPurchaseItemResponseDTO> quickRebuy) implements HttpData {

    public record BannerDTO(
            String id,
            String tag,
            String title,
            String subtitle,
            String ctaText,
            String targetScene,
            String targetCategory,
            String listingId) implements HttpData {}

    public record KingkongCategoryDTO(
            String code,
            String name,
            String iconKey,
            int listingCount) implements HttpData {}

    public record DualChannelSummaryDTO(
            int wholesaleCount,
            int clearanceCount,
            long lowestWholesalePriceCents,
            int clearanceNegotiableCount) implements HttpData {}

    public record FlashDealDTO(
            String listingId,
            String scene,
            String title,
            String promoTag,
            long unitPriceCents,
            long originalPriceCents,
            int minOrderQty,
            String unit,
            int soldCount,
            String image,
            String merchantId,
            String merchantName) implements HttpData {}

    public record HotRankingDTO(
            int rank,
            String listingId,
            String scene,
            String title,
            long unitPriceCents,
            String unit,
            int minOrderQty,
            int soldCount,
            String image,
            String merchantName) implements HttpData {}
}
