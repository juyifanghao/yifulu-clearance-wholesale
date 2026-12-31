package com.yifulu.market.trigger;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 交易下单商品披露快照与审核记录快照的 HTTP 白名单投影器（按路由语境严格裁剪敏感成本与隐私字段）。
 * 仅承担真实业务冻结快照的读投影与脱敏，不包含旧版历史数据结构兼容升版逻辑。
 */
final class HistoricalSnapshot {
    private HistoricalSnapshot() {
    }

    private interface Shape {
        Object project(Object value);
    }

    private static final Shape TEXT = value -> value instanceof String ? value : null;
    private static final Shape FLAG = value -> value instanceof Boolean ? value : null;
    private static final Shape INTEGER = value -> {
        if (value instanceof Long || value instanceof Integer)
            return value;
        if (value instanceof BigDecimal number) {
            try {
                return number.longValueExact();
            } catch (ArithmeticException outsideIntegerRange) {
                return null;
            }
        }
        return null;
    };

    private static Shape list(Shape item) {
        return value -> {
            if (!(value instanceof List<?> source))
                return null;
            return source.stream().map(item::project).filter(Objects::nonNull).toList();
        };
    }

    private static Shape dictionary(Shape item) {
        return value -> {
            if (!(value instanceof Map<?, ?> source))
                return null;
            var result = new LinkedHashMap<String, Object>();
            source.forEach((key, entry) -> {
                Object projected = item.project(entry);
                if (key instanceof String name && projected != null)
                    result.put(name, projected);
            });
            return result;
        };
    }

    private static final class Fields implements Shape {
        private final Map<String, Shape> allowed = new LinkedHashMap<>();

        Fields add(Shape shape, String names) {
            for (String name : names.split(" "))
                allowed.put(name, shape);
            return this;
        }

        @Override
        public Map<String, Object> project(Object value) {
            if (!(value instanceof Map<?, ?> source))
                return null;
            var result = new LinkedHashMap<String, Object>();
            allowed.forEach((name, shape) -> {
                if (source.containsKey(name)) {
                    Object original = source.get(name);
                    Object projected = shape.project(original);
                    if (original == null || projected != null)
                        result.put(name, projected);
                }
            });
            return result;
        }
    }

    private static final Shape TEXTS = list(TEXT);
    private static final Shape FLAW_HOTSPOT = new Fields()
            .add(TEXT, "id grade part note evidenceId")
            .add(INTEGER, "xPct yPct");
    private static final Shape ASSET = new Fields().add(TEXT, "assetRef name unit")
            .add(INTEGER, "quantity allocatedPriceCents");
    private static final Shape DISCLOSURE = new Fields()
            .add(TEXT,
                    "condition defects publicLocation handoverTerms afterSalesTerms policyVersion ownershipDeclaration")
            .add(INTEGER, "manufactureYear").add(TEXTS, "images").add(list(FLAW_HOTSPOT), "flawHotspots");
    private static final Shape TIER = new Fields().add(INTEGER, "threshold unitPriceCents");
    private static final Shape PACKAGING_RULE = new Fields()
            .add(TEXT, "baseUnit saleUnit")
            .add(INTEGER, "unitsPerPackage");
    private static final Shape SAMPLE_POLICY = new Fields()
            .add(INTEGER, "sampleUnitPriceCents maxSampleQty");

    private static Fields clearance() {
        return new Fields().add(TEXT, "id merchantId title category saleMode expiresAt fulfillmentMode")
                .add(INTEGER, "version unitOrLotPriceCents deliveryFeeCents").add(FLAG, "negotiable")
                .add(list(ASSET), "assets").add(DISCLOSURE, "disclosure").add(TEXTS, "deliveryMethods")
                .add(PACKAGING_RULE, "packagingRule");
    }

    private static Fields wholesale() {
        return new Fields()
                .add(TEXT, "id merchantId spuId skuCode title category unit mixedGroupId description fulfillmentMode")
                .add(INTEGER, "version minOrderQty purchaseStep deliveryFeeCents").add(list(TIER), "tiers")
                .add(TEXTS, "images deliveryMethods").add(dictionary(TEXT), "specs")
                .add(PACKAGING_RULE, "packagingRule").add(SAMPLE_POLICY, "samplePolicy");
    }

    private static Fields listingReview(Fields content) {
        return content.add(TEXT, "supplierId supplierSkuCode").add(INTEGER, "supplierCostCents");
    }

    private static final Fields PUBLIC_LOT = clearance();
    private static final Fields PUBLIC_OFFER = wholesale();
    private static final Map<String, Fields> REVIEWS = Map.of(
            "CLEARANCE_LISTING", listingReview(clearance()),
            "WHOLESALE_LISTING", listingReview(wholesale()),
            "MERCHANT", new Fields().add(TEXT, "id ownerId legalName qualificationRef state reason payeeRef sellerType")
                    .add(INTEGER, "version").add(FLAG, "selfOperated").add(TEXTS, "categories")
                    .add(dictionary(TEXTS), "members"),
            "PaymentVoucher",
            new Fields()
                    .add(TEXT, "id ownerId merchantId paymentId payerNote state reviewedBy bankReference submittedAt")
                    .add(INTEGER, "version").add(TEXTS, "evidenceIds"),
            "PaymentOrder",
            new Fields().add(TEXT,
                    "id ownerId merchantId orderId channel payeeRef state providerTradeNo paidAt voucherDeadlineAt verificationDeadlineAt prepayRequestedAt")
                    .add(INTEGER, "version amountCents refundedCents"));

    private static final int MAX_DISCLOSURE_CACHE_ENTRIES = 512;
    private static final int MAX_CACHEABLE_RAW_LENGTH = 16_384;
    private static volatile CodecDisclosureCache disclosureCache;

    private record DisclosureCacheKey(String scene, String raw) {}

    private record CodecDisclosureCache(Codec codec, ConcurrentHashMap<DisclosureCacheKey, String> entries) {}

    static Map<String, Object> disclosure(Codec codec, String scene, String raw) {
        Fields shape = scene == null ? null : switch (scene) {
            case "CLEARANCE" -> PUBLIC_LOT;
            case "WHOLESALE" -> PUBLIC_OFFER;
            default -> null;
        };
        return project(codec, shape, raw);
    }

    static Map<String, Object> review(Codec codec, String targetType, String raw) {
        return project(codec, targetType == null ? null : REVIEWS.get(targetType), raw);
    }

    static String encodeDisclosure(Codec codec, String scene, String raw) {
        if (codec == null || scene == null || raw == null || raw.length() > MAX_CACHEABLE_RAW_LENGTH) {
            return codec.encode(disclosure(codec, scene, raw));
        }
        CodecDisclosureCache slot = disclosureCache;
        if (slot == null) {
            slot = new CodecDisclosureCache(codec, new ConcurrentHashMap<>(128));
            disclosureCache = slot;
        }
        if (slot.codec() != codec) {
            return codec.encode(disclosure(codec, scene, raw));
        }
        var key = new DisclosureCacheKey(scene, raw);
        String cached = slot.entries().get(key);
        if (cached != null) {
            return cached;
        }
        String encoded = codec.encode(disclosure(codec, scene, raw));
        if (slot.entries().size() >= MAX_DISCLOSURE_CACHE_ENTRIES) {
            slot.entries().clear();
        }
        slot.entries().putIfAbsent(key, encoded);
        return encoded;
    }

    static String encodeReview(Codec codec, String targetType, String raw) {
        return codec.encode(review(codec, targetType, raw));
    }

    private static Map<String, Object> project(Codec codec, Fields shape, String raw) {
        if (shape == null)
            return Map.of();
        Object source;
        try {
            source = codec.parse(raw);
        } catch (BusinessException invalidDocument) {
            return Map.of();
        }
        var projected = shape.project(source);
        return projected == null ? Map.of() : projected;
    }
}
