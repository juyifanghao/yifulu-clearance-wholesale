package com.yifulu.market.domain.merchant.model.aggregate;

import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Objects;

/**
 * 卖家公开的自提网点（例如公司自营卖家名下的多家直营门店）。
 * 网点是所属商家的交付地点，不是独立经营主体或收款方；停用后不再出现在公开读模型或新结算中，
 * 已下单交易保留下单时的网点名称、地址与联系方式快照。
 */
@AggregateCode("PickupPoint")
public record PickupPoint(
        String id,
        long version,
        String merchantId,
        String name,
        String address,
        String contactPhone,
        String businessHours,
        boolean enabled,
        Instant updatedAt,
        boolean supportsHeavyClearance) implements Aggregate {
    public PickupPoint(
            String id,
            long version,
            String merchantId,
            String name,
            String address,
            String contactPhone,
            String businessHours,
            boolean enabled,
            Instant updatedAt) {
        this(id, version, merchantId, name, address, contactPhone, businessHours, enabled, updatedAt, true);
    }

    public PickupPoint {
        Checks.text(id, "PICKUP_POINT_ID", 80);
        Checks.text(merchantId, "MERCHANT_ID", 80);
        name = Checks.text(name, "PICKUP_POINT_NAME", 80);
        address = Checks.text(address, "PICKUP_POINT_ADDRESS", 300);
        contactPhone = Checks.text(contactPhone, "PICKUP_POINT_PHONE", 40);
        businessHours = businessHours == null ? "" : businessHours.strip();
        if (!businessHours.isEmpty()) {
            businessHours = Checks.text(businessHours, "PICKUP_POINT_HOURS", 120);
        }
        Objects.requireNonNull(updatedAt);
    }

    @Override
    public String state() {
        return enabled ? "ACTIVE" : "DISABLED";
    }

    public PickupPoint update(
            String nextName,
            String nextAddress,
            String nextPhone,
            String nextHours,
            boolean nextEnabled,
            Instant now) {
        return update(nextName, nextAddress, nextPhone, nextHours, nextEnabled, supportsHeavyClearance, now);
    }

    public PickupPoint update(
            String nextName,
            String nextAddress,
            String nextPhone,
            String nextHours,
            boolean nextEnabled,
            boolean nextSupportsHeavyClearance,
            Instant now) {
        return new PickupPoint(
                id,
                version + 1,
                merchantId,
                nextName,
                nextAddress,
                nextPhone,
                nextHours,
                nextEnabled,
                now,
                nextSupportsHeavyClearance);
    }
}
