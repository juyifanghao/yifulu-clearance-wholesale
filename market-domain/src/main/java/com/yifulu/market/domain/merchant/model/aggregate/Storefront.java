package com.yifulu.market.domain.merchant.model.aggregate;

import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.trade.model.valobj.StorefrontFreightConfig;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Objects;

/**
 * 商家公开店铺展示资料（与需平台审核的主体营业资质、收款引用解耦）。
 * id 与 merchantId 一致，一商家对应一店铺展示档案。
 */
@AggregateCode("Storefront")
public record Storefront(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String shopName,
        String logoRef,
        String intro,
        String servicePhone,
        String pickupAddress,
        Instant updatedAt,
        StorefrontFreightConfig freightConfig) implements Aggregate {
    public Storefront {
        Checks.text(id, "STOREFRONT_ID", 80);
        Checks.text(ownerId, "OWNER_ID", 80);
        Checks.text(merchantId, "MERCHANT_ID", 80);
        if (!id.equals(merchantId))
            throw new IllegalArgumentException("Storefront id must equal merchantId");
        Checks.text(shopName, "SHOP_NAME", 120);
        logoRef = logoRef == null ? "" : logoRef.strip();
        if (!logoRef.isEmpty())
            Checks.text(logoRef, "LOGO_REF", 120);
        intro = intro == null ? "" : intro.strip();
        if (!intro.isEmpty())
            Checks.text(intro, "SHOP_INTRO", 1000);
        servicePhone = servicePhone == null ? "" : servicePhone.strip();
        if (!servicePhone.isEmpty())
            Checks.text(servicePhone, "SERVICE_PHONE", 40);
        pickupAddress = pickupAddress == null ? "" : pickupAddress.strip();
        if (!pickupAddress.isEmpty())
            Checks.text(pickupAddress, "PICKUP_ADDRESS", 300);
        Objects.requireNonNull(updatedAt);
        freightConfig = freightConfig == null ? StorefrontFreightConfig.empty() : freightConfig;
    }

    public Storefront(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String shopName,
            String logoRef,
            String intro,
            String servicePhone,
            String pickupAddress,
            Instant updatedAt) {
        this(id, version, ownerId, merchantId, shopName, logoRef, intro, servicePhone, pickupAddress, updatedAt,
                StorefrontFreightConfig.empty());
    }

    public Storefront update(String nextName, String nextLogo, String nextIntro, String nextPhone, String nextPickup,
            Instant now) {
        return new Storefront(id, version + 1, ownerId, merchantId, nextName, nextLogo, nextIntro, nextPhone,
                nextPickup, now, freightConfig);
    }

    public Storefront updateFreightConfig(StorefrontFreightConfig nextFreightConfig, Instant now) {
        return new Storefront(id, version + 1, ownerId, merchantId, shopName, logoRef, intro, servicePhone,
                pickupAddress, now, nextFreightConfig == null ? StorefrontFreightConfig.empty() : nextFreightConfig);
    }
}
