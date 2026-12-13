package com.yifulu.market.infrastructure.mybatis.catalog;

import com.fasterxml.jackson.core.type.TypeReference;
import com.yifulu.market.domain.catalog.model.valobj.PackagingRule;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.wholesale.adapter.repository.WholesaleOfferRelationalRepository;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.valobj.SamplePolicy;
import com.yifulu.market.infrastructure.mybatis.MyBatisJson;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.WholesaleOfferMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferRow;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSession;

/** 批发供货关系型 MyBatis 仓储实现（阶梯价/图片/规格已内聚为 JSON 列，审核发布状态已合并至主表）。 */
public final class MyBatisWholesaleOfferRelationalRepository implements WholesaleOfferRelationalRepository {
    private static final TypeReference<List<WholesaleOffer.Tier>> TIER_LIST_TYPE = new TypeReference<>() {
    };

    private final WholesaleOfferMapper mapper;

    public MyBatisWholesaleOfferRelationalRepository(SqlSession sqlSession) {
        Objects.requireNonNull(sqlSession, "sqlSession");
        this.mapper = sqlSession.getMapper(WholesaleOfferMapper.class);
    }

    @Override
    public Optional<WholesaleOffer> findById(String id) {
        String normalizedId = Checks.text(id, "OFFER_ID", 80);
        WholesaleOfferRow row = mapper.selectById(normalizedId);
        return row == null ? Optional.empty() : Optional.of(toDomain(row));
    }

    @Override
    public Optional<WholesaleOffer> findByIdAndMerchantId(String id, String merchantId) {
        String normalizedId = Checks.text(id, "OFFER_ID", 80);
        String normalizedMerchant = Checks.text(merchantId, "MERCHANT_ID", 80);
        WholesaleOfferRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
        return row == null ? Optional.empty() : Optional.of(toDomain(row));
    }

    @Override
    public WholesaleOffer insert(WholesaleOffer offer) {
        Objects.requireNonNull(offer, "offer");
        try {
            mapper.insertOffer(
                    offer.id(),
                    offer.version(),
                    offer.merchantId(),
                    offer.stockId(),
                    offer.spuId(),
                    offer.skuCode(),
                    normalizeSkuCode(offer.skuCode()),
                    offer.title(),
                    offer.category(),
                    offer.unit(),
                    offer.minOrderQty(),
                    offer.purchaseStep(),
                    minPriceCents(offer),
                    MyBatisJson.writeValue(offer.tiers()),
                    MyBatisJson.writeStringList(offer.images()),
                    MyBatisJson.writeStringMap(offer.specs()),
                    UtcDateTimeCodec.nullableForeignKey(offer.mixedGroupId()),
                    UtcDateTimeCodec.toTinyInt(offer.deliveryMethods().contains(DeliveryMethod.SHIP)),
                    UtcDateTimeCodec.toTinyInt(offer.deliveryMethods().contains(DeliveryMethod.PICKUP)),
                    offer.deliveryFeeCents(),
                    offer.description(),
                    offer.fulfillmentMode().name(),
                    UtcDateTimeCodec.nullableForeignKey(offer.supplierId()),
                    offer.supplierSkuCode(),
                    offer.supplierCostCents(),
                    offer.state(),
                    offer.reviewReason(),
                    UtcDateTimeCodec.toUtcDateTime(offer.publishedAt()),
                    encodeBaseUnit(offer.packagingRule(), offer.unit()),
                    offer.packagingRule().unitsPerPackage(),
                    offer.samplePolicy() == null ? null : offer.samplePolicy().sampleUnitPriceCents(),
                    offer.samplePolicy() == null ? 0 : offer.samplePolicy().maxSampleQty());
        } catch (RuntimeException ex) {
            if (UtcDateTimeCodec.isDuplicateKeyMatching(ex, "uk_wholesale_merchant_sku")) {
                throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
            }
            throw ex;
        }
        return withNextVersion(offer, offer.version());
    }

    @Override
    public WholesaleOffer updateWithOptimisticLock(WholesaleOffer offer, long expectedVersion) {
        Objects.requireNonNull(offer, "offer");
        try {
            int updated = mapper.updateOfferOptimistic(
                    offer.id(),
                    offer.stockId(),
                    offer.spuId(),
                    offer.skuCode(),
                    normalizeSkuCode(offer.skuCode()),
                    offer.title(),
                    offer.category(),
                    offer.unit(),
                    offer.minOrderQty(),
                    offer.purchaseStep(),
                    minPriceCents(offer),
                    MyBatisJson.writeValue(offer.tiers()),
                    MyBatisJson.writeStringList(offer.images()),
                    MyBatisJson.writeStringMap(offer.specs()),
                    UtcDateTimeCodec.nullableForeignKey(offer.mixedGroupId()),
                    UtcDateTimeCodec.toTinyInt(offer.deliveryMethods().contains(DeliveryMethod.SHIP)),
                    UtcDateTimeCodec.toTinyInt(offer.deliveryMethods().contains(DeliveryMethod.PICKUP)),
                    offer.deliveryFeeCents(),
                    offer.description(),
                    offer.fulfillmentMode().name(),
                    UtcDateTimeCodec.nullableForeignKey(offer.supplierId()),
                    offer.supplierSkuCode(),
                    offer.supplierCostCents(),
                    offer.state(),
                    offer.reviewReason(),
                    UtcDateTimeCodec.toUtcDateTime(offer.publishedAt()),
                    encodeBaseUnit(offer.packagingRule(), offer.unit()),
                    offer.packagingRule().unitsPerPackage(),
                    offer.samplePolicy() == null ? null : offer.samplePolicy().sampleUnitPriceCents(),
                    offer.samplePolicy() == null ? 0 : offer.samplePolicy().maxSampleQty(),
                    expectedVersion);
            if (updated == 0) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
        } catch (BusinessException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            if (UtcDateTimeCodec.isDuplicateKeyMatching(ex, "uk_wholesale_merchant_sku")) {
                throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
            }
            throw ex;
        }
        return withNextVersion(offer, expectedVersion + 1);
    }

    public static WholesaleOffer toDomain(WholesaleOfferRow row) {
        List<WholesaleOffer.Tier> tiers = MyBatisJson.readValue(row.tiersJson(), TIER_LIST_TYPE);
        List<String> images = MyBatisJson.readStringList(row.imagesJson());
        Map<String, String> specs = MyBatisJson.readStringMap(row.specsJson());
        PackagingRule packagingRule = decodePackagingRule(row.unit(), row.baseUnit(), row.unitsPerPackage());
        SamplePolicy samplePolicy = row.sampleUnitPriceCents() != null && row.maxSampleQty() > 0
                ? new SamplePolicy(row.sampleUnitPriceCents(), row.maxSampleQty())
                : null;
        return new WholesaleOffer(
                row.id(),
                row.version(),
                row.merchantId(),
                row.spuId(),
                row.skuCode(),
                row.title(),
                row.categoryCode(),
                row.unit(),
                row.minOrderQty(),
                row.purchaseStep(),
                tiers,
                UtcDateTimeCodec.nonNullString(row.mixedGroupId()),
                UtcDateTimeCodec.decodeDeliveryMethods(row.supportsShip(), row.supportsPickup()),
                row.deliveryFeeCents(),
                row.description(),
                images,
                specs,
                FulfillmentMode.parse(row.fulfillmentMode()),
                UtcDateTimeCodec.nonNullString(row.supplierId()),
                UtcDateTimeCodec.nonNullString(row.supplierSkuCode()),
                row.supplierCostCents(),
                row.state(),
                UtcDateTimeCodec.nonNullString(row.reviewReason()),
                UtcDateTimeCodec.toUtcInstant(row.publishedAt()),
                row.stockId(),
                packagingRule,
                samplePolicy);
    }

    private static String encodeBaseUnit(PackagingRule rule, String saleUnit) {
        if (rule == null || (!rule.hasMultiUnitConversion() && rule.baseUnit().equals(saleUnit))) {
            return "";
        }
        return rule.baseUnit();
    }

    private static PackagingRule decodePackagingRule(String saleUnit, String rawBaseUnit, int rawUnitsPerPackage) {
        int ratio = rawUnitsPerPackage <= 0 ? 1 : rawUnitsPerPackage;
        String baseUnit = (rawBaseUnit == null || rawBaseUnit.isBlank()) ? saleUnit : rawBaseUnit;
        return new PackagingRule(baseUnit, saleUnit, ratio);
    }

    private static long minPriceCents(WholesaleOffer offer) {
        return offer.tierPrice(offer.minOrderQty());
    }

    private static String normalizeSkuCode(String skuCode) {
        return skuCode.strip().toUpperCase(Locale.ROOT);
    }

    private static WholesaleOffer withNextVersion(WholesaleOffer offer, long nextVersion) {
        return new WholesaleOffer(
                offer.id(),
                nextVersion,
                offer.merchantId(),
                offer.spuId(),
                offer.skuCode(),
                offer.title(),
                offer.category(),
                offer.unit(),
                offer.minOrderQty(),
                offer.purchaseStep(),
                offer.tiers(),
                offer.mixedGroupId(),
                offer.deliveryMethods(),
                offer.deliveryFeeCents(),
                offer.description(),
                offer.images(),
                offer.specs(),
                offer.fulfillmentMode(),
                offer.supplierId(),
                offer.supplierSkuCode(),
                offer.supplierCostCents(),
                offer.state(),
                offer.reviewReason(),
                UtcDateTimeCodec.truncateToMillis(offer.publishedAt()),
                offer.stockId(),
                offer.packagingRule(),
                offer.samplePolicy());
    }
}
