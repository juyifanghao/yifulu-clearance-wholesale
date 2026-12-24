package com.yifulu.market.infrastructure.mybatis.catalog;

import com.fasterxml.jackson.core.type.TypeReference;
import com.yifulu.market.domain.catalog.adapter.repository.ClearanceLotRelationalRepository;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.FlawHotspot;
import com.yifulu.market.domain.catalog.model.valobj.PackagingRule;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.infrastructure.mybatis.MyBatisJson;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.ClearanceLotMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/** 清仓批次及物理资产子表关系型 MyBatis 仓储实现（图片已内聚为 {@code images_json}，审核发布状态已合并至主表）。 */
public final class MyBatisClearanceLotRelationalRepository implements ClearanceLotRelationalRepository {
    private static final TypeReference<List<FlawHotspotJson>> FLAW_HOTSPOT_LIST_TYPE = new TypeReference<>() {
    };

    private record FlawHotspotJson(
            String id, int xPct, int yPct, String grade, String part, String note, String evidenceId) {}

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
        try {
            mapper.insertLot(
                    lot.id(),
                    lot.version(),
                    lot.merchantId(),
                    lot.stockId(),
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
                    MyBatisJson.writeStringList(disclosure.images()),
                    encodeFlawHotspots(disclosure.flawHotspots()),
                    UtcDateTimeCodec.toTinyInt(lot.deliveryMethods().contains(DeliveryMethod.SHIP)),
                    UtcDateTimeCodec.toTinyInt(lot.deliveryMethods().contains(DeliveryMethod.PICKUP)),
                    lot.deliveryFeeCents(),
                    UtcDateTimeCodec.toUtcDateTime(lot.expiresAt()),
                    lot.fulfillmentMode().name(),
                    UtcDateTimeCodec.nullableForeignKey(lot.supplierId()),
                    lot.supplierSkuCode(),
                    lot.supplierCostCents(),
                    lot.state(),
                    lot.reviewReason(),
                    UtcDateTimeCodec.toUtcDateTime(lot.publishedAt()),
                    encodeBaseUnit(lot.packagingRule(), lot.packagingRule().saleUnit()),
                    lot.packagingRule().unitsPerPackage(),
                    encodeAllowedPickupPoints(lot.allowedPickupPointIds()));
            mapper.insertAssets(toAssetRows(lot.id(), lot.merchantId(), lot.assets()));
        } catch (RuntimeException ex) {
            if (UtcDateTimeCodec.isDuplicateKeyMatching(
                    ex, "uk_clearance_asset_merchant_ref", "uk_clearance_lot_asset_ref")) {
                throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
            }
            throw ex;
        }
        return withVersionAndTruncatedTime(lot, lot.version());
    }

    @Override
    public ClearanceLot updateWithOptimisticLock(ClearanceLot lot, long expectedVersion) {
        Objects.requireNonNull(lot, "lot");
        Disclosure disclosure = lot.disclosure();
        try {
            int updated = mapper.updateLotOptimistic(
                    lot.id(),
                    lot.stockId(),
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
                    MyBatisJson.writeStringList(disclosure.images()),
                    encodeFlawHotspots(disclosure.flawHotspots()),
                    UtcDateTimeCodec.toTinyInt(lot.deliveryMethods().contains(DeliveryMethod.SHIP)),
                    UtcDateTimeCodec.toTinyInt(lot.deliveryMethods().contains(DeliveryMethod.PICKUP)),
                    lot.deliveryFeeCents(),
                    UtcDateTimeCodec.toUtcDateTime(lot.expiresAt()),
                    lot.fulfillmentMode().name(),
                    UtcDateTimeCodec.nullableForeignKey(lot.supplierId()),
                    lot.supplierSkuCode(),
                    lot.supplierCostCents(),
                    lot.state(),
                    lot.reviewReason(),
                    UtcDateTimeCodec.toUtcDateTime(lot.publishedAt()),
                    encodeBaseUnit(lot.packagingRule(), lot.packagingRule().saleUnit()),
                    lot.packagingRule().unitsPerPackage(),
                    encodeAllowedPickupPoints(lot.allowedPickupPointIds()),
                    expectedVersion);
            if (updated == 0) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            syncAssetsDiff(lot.id(), lot.merchantId(), lot.assets());
        } catch (BusinessException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            if (UtcDateTimeCodec.isDuplicateKeyMatching(
                    ex, "uk_clearance_asset_merchant_ref", "uk_clearance_lot_asset_ref")) {
                throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
            }
            throw ex;
        }
        return withVersionAndTruncatedTime(lot, expectedVersion + 1);
    }

    public static ClearanceLot toDomain(ClearanceLotRow row, List<ClearanceLotAssetRow> assetRows) {
        List<ClearanceLot.AssetLine> assets = assetRows.stream()
                .map(item -> new ClearanceLot.AssetLine(
                        item.assetRef(), item.name(), item.quantity(), item.unit(), item.allocatedPriceCents()))
                .toList();
        List<String> images = MyBatisJson.readStringList(row.imagesJson());
        List<FlawHotspot> flawHotspots = decodeFlawHotspots(row.flawHotspotsJson());
        var disclosure = new Disclosure(
                row.disclosureCondition(),
                row.disclosureDefects(),
                row.disclosureManufactureYear(),
                row.disclosurePublicLocation(),
                images,
                row.disclosureHandoverTerms(),
                row.disclosureAfterSalesTerms(),
                row.disclosurePolicyVersion(),
                row.disclosureOwnershipDeclaration(),
                flawHotspots);
        ClearanceSaleMode parsedSaleMode = ClearanceSaleMode.parse(row.saleMode());
        String saleUnit = ClearanceLot.resolveSaleUnit(parsedSaleMode, assets);
        PackagingRule packagingRule = decodePackagingRule(saleUnit, row.baseUnit(), row.unitsPerPackage());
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
                row.supplierCostCents(),
                row.state(),
                UtcDateTimeCodec.nonNullString(row.reviewReason()),
                UtcDateTimeCodec.toUtcInstant(row.publishedAt()),
                row.stockId(),
                packagingRule,
                decodeAllowedPickupPoints(row.allowedPickupPointIdsJson()));
    }

    private static String encodeFlawHotspots(List<FlawHotspot> hotspots) {
        if (hotspots == null || hotspots.isEmpty()) {
            return null;
        }
        List<FlawHotspotJson> payload = hotspots.stream()
                .map(h -> new FlawHotspotJson(h.id(), h.xPct(), h.yPct(), h.grade(), h.part(), h.note(),
                        h.evidenceId()))
                .toList();
        return MyBatisJson.writeValue(payload);
    }

    private static List<FlawHotspot> decodeFlawHotspots(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        List<FlawHotspotJson> rows = MyBatisJson.readValue(json, FLAW_HOTSPOT_LIST_TYPE);
        if (rows == null || rows.isEmpty()) {
            return List.of();
        }
        return rows.stream()
                .map(r -> new FlawHotspot(r.id(), r.xPct(), r.yPct(), r.grade(), r.part(), r.note(), r.evidenceId()))
                .toList();
    }

    private static String encodeAllowedPickupPoints(List<String> ids) {
        if (ids == null || ids.isEmpty()) {
            return null;
        }
        return MyBatisJson.writeStringList(ids);
    }

    private static List<String> decodeAllowedPickupPoints(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        return MyBatisJson.readStringList(json);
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

    private ClearanceLot hydrate(ClearanceLotRow row) {
        return toDomain(row, mapper.selectAssetsByLotId(row.id()));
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
                lot.stockId(),
                lot.packagingRule(),
                lot.allowedPickupPointIds());
    }

    private void syncAssetsDiff(String lotId, String merchantId, List<ClearanceLot.AssetLine> assets) {
        List<ClearanceLotAssetRow> existingRows = mapper.selectAssetsByLotId(lotId);
        Map<Integer, ClearanceLotAssetRow> existingBySeq = new LinkedHashMap<>(existingRows.size());
        for (ClearanceLotAssetRow row : existingRows) {
            existingBySeq.put(row.seqNo(), row);
        }
        List<ClearanceLotAssetRow> desiredRows = toAssetRows(lotId, merchantId, assets);
        Map<Integer, ClearanceLotAssetRow> desiredBySeq = new LinkedHashMap<>(desiredRows.size());
        for (ClearanceLotAssetRow row : desiredRows) {
            desiredBySeq.put(row.seqNo(), row);
        }

        var toDeleteSeqs = new ArrayList<Integer>();
        for (ClearanceLotAssetRow existing : existingRows) {
            if (!desiredBySeq.containsKey(existing.seqNo())) {
                toDeleteSeqs.add(existing.seqNo());
            }
        }

        var changedSeqs = new ArrayList<Integer>();
        var toInsert = new ArrayList<ClearanceLotAssetRow>();
        Set<String> wantedChangedOrNewRefs = new HashSet<>();
        for (ClearanceLotAssetRow desired : desiredRows) {
            ClearanceLotAssetRow existing = existingBySeq.get(desired.seqNo());
            if (existing == null) {
                toInsert.add(desired);
                wantedChangedOrNewRefs.add(desired.assetRefNorm());
            } else if (!existing.equals(desired)) {
                changedSeqs.add(desired.seqNo());
                wantedChangedOrNewRefs.add(desired.assetRefNorm());
            }
        }

        var toUpdate = new ArrayList<ClearanceLotAssetRow>();
        for (Integer seqNo : changedSeqs) {
            ClearanceLotAssetRow existing = existingBySeq.get(seqNo);
            ClearanceLotAssetRow desired = desiredBySeq.get(seqNo);
            // 若旧行的归一化资产编号被另一条变更/新增行占用（如删头前移或顺序互换），先删旧行再插入避免唯一索引冲突
            if (!existing.assetRefNorm().equals(desired.assetRefNorm())
                    && wantedChangedOrNewRefs.contains(existing.assetRefNorm())) {
                toDeleteSeqs.add(seqNo);
                toInsert.add(desired);
            } else {
                toUpdate.add(desired);
            }
        }

        for (Integer seqNo : toDeleteSeqs) {
            mapper.deleteAsset(lotId, seqNo);
        }
        for (ClearanceLotAssetRow row : toUpdate) {
            mapper.updateAsset(row);
        }
        if (!toInsert.isEmpty()) {
            mapper.insertAssets(toInsert);
        }
    }

    private static List<ClearanceLotAssetRow> toAssetRows(
            String lotId, String merchantId, List<ClearanceLot.AssetLine> assets) {
        var rows = new ArrayList<ClearanceLotAssetRow>(assets.size());
        for (int index = 0; index < assets.size(); index++) {
            ClearanceLot.AssetLine asset = assets.get(index);
            rows.add(new ClearanceLotAssetRow(
                    lotId,
                    merchantId,
                    index + 1,
                    asset.assetRef(),
                    asset.assetRef().strip().toUpperCase(Locale.ROOT),
                    asset.name(),
                    asset.quantity(),
                    asset.unit(),
                    asset.allocatedPriceCents()));
        }
        return rows;
    }
}
