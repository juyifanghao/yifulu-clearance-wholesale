package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.catalog.adapter.repository.ClearanceLotRelationalRepository;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.ClearanceLotMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotImageRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSession;

/** 清仓批次及资产/公开图片子表关系型 MyBatis 仓储实现。 */
public final class MyBatisClearanceLotRelationalRepository implements ClearanceLotRelationalRepository {
    private final ClearanceLotMapper mapper;

    public MyBatisClearanceLotRelationalRepository(SqlSession sqlSession) {
        Objects.requireNonNull(sqlSession, "sqlSession");
        this.mapper = sqlSession.getMapper(ClearanceLotMapper.class);
    }

    @Override
    public Optional<ClearanceLot> findById(String id) {
        String normalizedId = Checks.text(id, "LOT_ID", 80);
        ClearanceLotRow row = mapper.selectById(normalizedId);
        return row == null ? Optional.empty() : Optional.of(hydrate(row));
    }

    @Override
    public Optional<ClearanceLot> findByIdAndMerchantId(String id, String merchantId) {
        String normalizedId = Checks.text(id, "LOT_ID", 80);
        String normalizedMerchant = Checks.text(merchantId, "MERCHANT_ID", 80);
        ClearanceLotRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
        return row == null ? Optional.empty() : Optional.of(hydrate(row));
    }

    @Override
    public ClearanceLot insert(ClearanceLot lot) {
        Objects.requireNonNull(lot, "lot");
        Disclosure disclosure = lot.disclosure();
        mapper.insertLot(
                lot.id(),
                lot.version(),
                lot.merchantId(),
                lot.title(),
                lot.category(),
                lot.saleMode(),
                lot.unitOrLotPriceCents(),
                UtcDateTimeCodec.toTinyInt(lot.negotiable()),
                disclosure.condition(),
                disclosure.defects(),
                disclosure.manufactureYear(),
                disclosure.publicLocation(),
                disclosure.handoverTerms(),
                disclosure.afterSalesTerms(),
                disclosure.policyVersion(),
                disclosure.ownershipDeclaration(),
                UtcDateTimeCodec.toTinyInt(lot.deliveryMethods().contains(DeliveryMethod.SHIP)),
                UtcDateTimeCodec.toTinyInt(lot.deliveryMethods().contains(DeliveryMethod.PICKUP)),
                lot.deliveryFeeCents(),
                UtcDateTimeCodec.toUtcDateTime(lot.expiresAt()),
                lot.fulfillmentMode().name(),
                UtcDateTimeCodec.nullableForeignKey(lot.supplierId()),
                lot.supplierSkuCode(),
                lot.supplierCostCents());
        mapper.insertAssets(toAssetRows(lot.id(), lot.assets()));
        mapper.insertImages(toImageRows(lot.id(), disclosure.images()));
        return withVersionAndTruncatedTime(lot, lot.version());
    }

    @Override
    public ClearanceLot updateWithOptimisticLock(ClearanceLot lot, long expectedVersion) {
        Objects.requireNonNull(lot, "lot");
        Disclosure disclosure = lot.disclosure();
        int updated = mapper.updateLotOptimistic(
                lot.id(),
                lot.title(),
                lot.category(),
                lot.saleMode(),
                lot.unitOrLotPriceCents(),
                UtcDateTimeCodec.toTinyInt(lot.negotiable()),
                disclosure.condition(),
                disclosure.defects(),
                disclosure.manufactureYear(),
                disclosure.publicLocation(),
                disclosure.handoverTerms(),
                disclosure.afterSalesTerms(),
                disclosure.policyVersion(),
                disclosure.ownershipDeclaration(),
                UtcDateTimeCodec.toTinyInt(lot.deliveryMethods().contains(DeliveryMethod.SHIP)),
                UtcDateTimeCodec.toTinyInt(lot.deliveryMethods().contains(DeliveryMethod.PICKUP)),
                lot.deliveryFeeCents(),
                UtcDateTimeCodec.toUtcDateTime(lot.expiresAt()),
                lot.fulfillmentMode().name(),
                UtcDateTimeCodec.nullableForeignKey(lot.supplierId()),
                lot.supplierSkuCode(),
                lot.supplierCostCents(),
                expectedVersion);
        if (updated == 0) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        mapper.deleteAssetsByLotId(lot.id());
        mapper.insertAssets(toAssetRows(lot.id(), lot.assets()));
        mapper.deleteImagesByLotId(lot.id());
        mapper.insertImages(toImageRows(lot.id(), disclosure.images()));
        return withVersionAndTruncatedTime(lot, expectedVersion + 1);
    }

    private static ClearanceLot withVersionAndTruncatedTime(ClearanceLot lot, long version) {
        return new ClearanceLot(
                lot.id(),
                version,
                lot.merchantId(),
                lot.title(),
                lot.category(),
                lot.saleMode(),
                lot.assets(),
                lot.unitOrLotPriceCents(),
                lot.negotiable(),
                lot.disclosure(),
                lot.deliveryMethods(),
                lot.deliveryFeeCents(),
                UtcDateTimeCodec.truncateToMillis(lot.expiresAt()),
                lot.fulfillmentMode(),
                lot.supplierId(),
                lot.supplierSkuCode(),
                lot.supplierCostCents(),
                lot.state(),
                lot.reviewReason(),
                UtcDateTimeCodec.truncateToMillis(lot.publishedAt()),
                lot.stockId());
    }

    private ClearanceLot hydrate(ClearanceLotRow row) {
        List<ClearanceLot.AssetLine> assets = mapper.selectAssetsByLotId(row.id()).stream()
                .map(item -> new ClearanceLot.AssetLine(item.assetRef(), item.name(), item.quantity(), item.unit()))
                .toList();
        List<String> images = mapper.selectImagesByLotId(row.id()).stream()
                .map(ClearanceLotImageRow::imageRef)
                .toList();
        var disclosure = new Disclosure(
                row.disclosureCondition(),
                row.disclosureDefects(),
                row.disclosureManufactureYear(),
                row.disclosurePublicLocation(),
                images,
                row.disclosureHandoverTerms(),
                row.disclosureAfterSalesTerms(),
                row.disclosurePolicyVersion(),
                row.disclosureOwnershipDeclaration());
        return new ClearanceLot(
                row.id(),
                row.version(),
                row.merchantId(),
                row.title(),
                row.categoryCode(),
                row.saleMode(),
                assets,
                row.unitOrLotPriceCents(),
                row.negotiable(),
                disclosure,
                UtcDateTimeCodec.decodeDeliveryMethods(row.supportsShip(), row.supportsPickup()),
                row.deliveryFeeCents(),
                UtcDateTimeCodec.toUtcInstant(row.expiresAt()),
                FulfillmentMode.parse(row.fulfillmentMode()),
                UtcDateTimeCodec.nonNullString(row.supplierId()),
                UtcDateTimeCodec.nonNullString(row.supplierSkuCode()),
                row.supplierCostCents());
    }

    private static List<ClearanceLotAssetRow> toAssetRows(String lotId, List<ClearanceLot.AssetLine> assets) {
        var rows = new ArrayList<ClearanceLotAssetRow>(assets.size());
        for (int index = 0; index < assets.size(); index++) {
            ClearanceLot.AssetLine asset = assets.get(index);
            rows.add(new ClearanceLotAssetRow(
                    lotId,
                    index + 1,
                    asset.assetRef(),
                    asset.assetRef().strip().toUpperCase(Locale.ROOT),
                    asset.name(),
                    asset.quantity(),
                    asset.unit()));
        }
        return rows;
    }

    private static List<ClearanceLotImageRow> toImageRows(String lotId, List<String> images) {
        var rows = new ArrayList<ClearanceLotImageRow>(images.size());
        for (int index = 0; index < images.size(); index++) {
            rows.add(new ClearanceLotImageRow(lotId, index + 1, images.get(index)));
        }
        return rows;
    }
}
