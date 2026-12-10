package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.wholesale.adapter.repository.WholesaleOfferRelationalRepository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.WholesaleOfferMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferImageRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferSpecRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferTierRow;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import org.apache.ibatis.session.SqlSession;

/** 批发供货及其阶梯价/公开图片/规格子表关系型 MyBatis 仓储实现。 */
public final class MyBatisWholesaleOfferRelationalRepository implements WholesaleOfferRelationalRepository {
    private final WholesaleOfferMapper mapper;

    public MyBatisWholesaleOfferRelationalRepository(SqlSession sqlSession) {
        Objects.requireNonNull(sqlSession, "sqlSession");
        this.mapper = sqlSession.getMapper(WholesaleOfferMapper.class);
    }

    @Override
    public Optional<WholesaleOffer> findById(String id) {
        String normalizedId = Checks.text(id, "OFFER_ID", 80);
        WholesaleOfferRow row = mapper.selectById(normalizedId);
        return row == null ? Optional.empty() : Optional.of(hydrate(row));
    }

    @Override
    public Optional<WholesaleOffer> findByIdAndMerchantId(String id, String merchantId) {
        String normalizedId = Checks.text(id, "OFFER_ID", 80);
        String normalizedMerchant = Checks.text(merchantId, "MERCHANT_ID", 80);
        WholesaleOfferRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
        return row == null ? Optional.empty() : Optional.of(hydrate(row));
    }

    @Override
    public WholesaleOffer insert(WholesaleOffer offer) {
        Objects.requireNonNull(offer, "offer");
        mapper.insertOffer(
                offer.id(),
                offer.version(),
                offer.merchantId(),
                offer.spuId(),
                offer.skuCode(),
                offer.title(),
                offer.category(),
                offer.unit(),
                offer.minOrderQty(),
                offer.purchaseStep(),
                UtcDateTimeCodec.nullableForeignKey(offer.mixedGroupId()),
                UtcDateTimeCodec.toTinyInt(offer.deliveryMethods().contains(DeliveryMethod.SHIP)),
                UtcDateTimeCodec.toTinyInt(offer.deliveryMethods().contains(DeliveryMethod.PICKUP)),
                offer.deliveryFeeCents(),
                offer.description(),
                offer.fulfillmentMode().name(),
                UtcDateTimeCodec.nullableForeignKey(offer.supplierId()),
                offer.supplierSkuCode(),
                offer.supplierCostCents());
        insertChildren(offer);
        return offer;
    }

    @Override
    public WholesaleOffer updateWithOptimisticLock(WholesaleOffer offer, long expectedVersion) {
        Objects.requireNonNull(offer, "offer");
        int updated = mapper.updateOfferOptimistic(
                offer.id(),
                offer.spuId(),
                offer.skuCode(),
                offer.title(),
                offer.category(),
                offer.unit(),
                offer.minOrderQty(),
                offer.purchaseStep(),
                UtcDateTimeCodec.nullableForeignKey(offer.mixedGroupId()),
                UtcDateTimeCodec.toTinyInt(offer.deliveryMethods().contains(DeliveryMethod.SHIP)),
                UtcDateTimeCodec.toTinyInt(offer.deliveryMethods().contains(DeliveryMethod.PICKUP)),
                offer.deliveryFeeCents(),
                offer.description(),
                offer.fulfillmentMode().name(),
                UtcDateTimeCodec.nullableForeignKey(offer.supplierId()),
                offer.supplierSkuCode(),
                offer.supplierCostCents(),
                expectedVersion);
        if (updated == 0) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        replaceChildren(offer);
        return withNextVersion(offer, expectedVersion + 1);
    }

    private void insertChildren(WholesaleOffer offer) {
        mapper.insertTiers(toTierRows(offer.id(), offer.tiers()));
        mapper.insertImages(toImageRows(offer.id(), offer.images()));
        if (!offer.specs().isEmpty()) {
            mapper.insertSpecs(toSpecRows(offer.id(), offer.specs()));
        }
    }

    private void replaceChildren(WholesaleOffer offer) {
        mapper.deleteTiersByOfferId(offer.id());
        mapper.deleteImagesByOfferId(offer.id());
        mapper.deleteSpecsByOfferId(offer.id());
        insertChildren(offer);
    }

    private WholesaleOffer hydrate(WholesaleOfferRow row) {
        List<WholesaleOffer.Tier> tiers = mapper.selectTiersByOfferId(row.id()).stream()
                .map(item -> new WholesaleOffer.Tier(item.threshold(), item.unitPriceCents()))
                .toList();
        List<String> images = mapper.selectImagesByOfferId(row.id()).stream()
                .map(WholesaleOfferImageRow::imageRef)
                .toList();
        var specs = new TreeMap<String, String>();
        for (WholesaleOfferSpecRow specRow : mapper.selectSpecsByOfferId(row.id())) {
            specs.put(specRow.specKey(), specRow.specValue());
        }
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
                row.supplierCostCents());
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
                offer.stockId());
    }

    private static List<WholesaleOfferTierRow> toTierRows(String offerId, List<WholesaleOffer.Tier> tiers) {
        return tiers.stream()
                .map(tier -> new WholesaleOfferTierRow(offerId, tier.threshold(), tier.unitPriceCents()))
                .toList();
    }

    private static List<WholesaleOfferImageRow> toImageRows(String offerId, List<String> images) {
        var rows = new ArrayList<WholesaleOfferImageRow>(images.size());
        for (int index = 0; index < images.size(); index++) {
            rows.add(new WholesaleOfferImageRow(offerId, index + 1, images.get(index)));
        }
        return rows;
    }

    private static List<WholesaleOfferSpecRow> toSpecRows(String offerId, Map<String, String> specs) {
        var sorted = new TreeMap<>(specs);
        var rows = new ArrayList<WholesaleOfferSpecRow>(sorted.size());
        sorted.forEach((key, value) -> rows.add(new WholesaleOfferSpecRow(offerId, key, value)));
        return rows;
    }
}
