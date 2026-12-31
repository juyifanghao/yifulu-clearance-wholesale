package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRelationalRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 物流/自提包裹（{@link Shipment}）受控 MyBatis 关系型仓储适配器。
 *
 * <p>P0-4 根治：自提取件码加密存入 {@code pickup_code_enc}（绑定 AAD），SHA-256 摘要存入
 * {@code pickup_code_hash}，门店核销通过 {@link #findReadyPickupByCodeHash(String, String)}
 * O(1) 命中 {@code ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)}。
 */
public final class MyBatisShipmentRelationalRepository implements ShipmentRelationalRepository {
    static final String TABLE_NAME = "shipment";
    private static final String COL_PICKUP_CODE = "pickup_code_enc";
    private static final int BATCH_SIZE = 200;

    private final SpringMyBatisTx tx;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisShipmentRelationalRepository(SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory), cryptoSupport);
    }

    public MyBatisShipmentRelationalRepository(SpringMyBatisTx tx, FieldCryptoSupport cryptoSupport) {
        this.tx = Objects.requireNonNull(tx, "tx");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<Shipment> findById(String shipmentId) {
        if (shipmentId == null || shipmentId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = shipmentId.strip();
        return tx.inReadSnapshot(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectById(normalizedId);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(cryptoSupport, row, mapper.selectLinesByShipmentId(row.id())));
        });
    }

    @Override
    public Optional<Shipment> findByIdForUpdate(String shipmentId) {
        if (shipmentId == null || shipmentId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = shipmentId.strip();
        return tx.inActiveWriteSession(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectByIdForUpdate(normalizedId);
            if (row == null) {
                return Optional.empty();
            }
            List<ShipmentLineRow> lines = mapper.selectLinesByShipmentIdForUpdate(row.id());
            return Optional.of(toDomain(cryptoSupport, row, lines));
        });
    }

    @Override
    public Optional<Shipment> findByIdAndMerchantId(String shipmentId, String merchantId) {
        if (shipmentId == null || shipmentId.isBlank() || merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = shipmentId.strip();
        String normalizedMerchant = merchantId.strip();
        return tx.inReadSnapshot(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(cryptoSupport, row, mapper.selectLinesByShipmentId(row.id())));
        });
    }

    @Override
    public Optional<Shipment> findByIdAndOwnerId(String shipmentId, String ownerId) {
        if (shipmentId == null || shipmentId.isBlank() || ownerId == null || ownerId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = shipmentId.strip();
        String normalizedOwner = ownerId.strip();
        return tx.inReadSnapshot(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectByIdAndOwnerId(normalizedId, normalizedOwner);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(cryptoSupport, row, mapper.selectLinesByShipmentId(row.id())));
        });
    }

    @Override
    public Optional<Shipment> findByIdAndSupplierId(String shipmentId, String supplierId) {
        if (shipmentId == null || shipmentId.isBlank() || supplierId == null || supplierId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = shipmentId.strip();
        String normalizedSupplier = supplierId.strip();
        return tx.inReadSnapshot(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectByIdAndSupplierId(normalizedId, normalizedSupplier);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(cryptoSupport, row, mapper.selectLinesByShipmentId(row.id())));
        });
    }

    /** P0-4 门店核销 O(1) 复合索引点查：命中 ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)。 */
    public Optional<Shipment> findReadyPickupByCodeHash(String merchantId, String pickupCodeHash) {
        if (merchantId == null || merchantId.isBlank() || pickupCodeHash == null || pickupCodeHash.isBlank()) {
            return Optional.empty();
        }
        String normalizedMerchant = merchantId.strip();
        String normalizedHash = pickupCodeHash.strip();
        return tx.inReadSnapshot(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectReadyPickupByCodeHash(normalizedMerchant, normalizedHash);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(cryptoSupport, row, mapper.selectLinesByShipmentId(row.id())));
        });
    }

    @Override
    public List<Shipment> listByOrderId(String orderId) {
        if (orderId == null || orderId.isBlank()) {
            return List.of();
        }
        String normalizedOrder = orderId.strip();
        return tx.inReadSnapshot(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            return hydrateBatch(mapper, mapper.selectByOrderId(normalizedOrder));
        });
    }

    @Override
    public List<Shipment> listByDispatchId(String dispatchId) {
        if (dispatchId == null || dispatchId.isBlank()) {
            return List.of();
        }
        String normalizedDispatch = dispatchId.strip();
        return tx.inReadSnapshot(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            return hydrateBatch(mapper, mapper.selectByDispatchId(normalizedDispatch));
        });
    }

    @Override
    public KeysetPage listBySupplierKeyset(
            String supplierId, ShipmentState state, Instant cursorUpdatedAt, String cursorId, int limit) {
        String normalizedSupplier = FulfillmentSqlErrors.requireNonBlank(supplierId, "supplierId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorUpdatedAt, cursorId);
        return tx.inReadSnapshot(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            List<ShipmentRow> rows = querySupplierPage(
                    mapper, normalizedSupplier, state, cursorUpdatedAt, cursorId, pageSize + 1);
            return toKeysetPage(mapper, rows, pageSize, true);
        });
    }

    @Override
    public KeysetPage listByMerchantKeyset(
            String merchantId, ShipmentState state, Instant cursorCreatedAt, String cursorId, int limit) {
        String normalizedMerchant = FulfillmentSqlErrors.requireNonBlank(merchantId, "merchantId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorCreatedAt, cursorId);
        return tx.inReadSnapshot(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            List<ShipmentRow> rows = queryMerchantPage(
                    mapper, normalizedMerchant, state, cursorCreatedAt, cursorId, pageSize + 1);
            return toKeysetPage(mapper, rows, pageSize, false);
        });
    }

    @Override
    public KeysetPage listByOwnerKeyset(
            String ownerId, ShipmentState state, Instant cursorCreatedAt, String cursorId, int limit) {
        String normalizedOwner = FulfillmentSqlErrors.requireNonBlank(ownerId, "ownerId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorCreatedAt, cursorId);
        return tx.inReadSnapshot(session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            List<ShipmentRow> rows = queryOwnerPage(
                    mapper, normalizedOwner, state, cursorCreatedAt, cursorId, pageSize + 1);
            return toKeysetPage(mapper, rows, pageSize, false);
        });
    }

    @Override
    public void insert(Shipment shipment) {
        Objects.requireNonNull(shipment, "shipment");
        rejectLegacyRefundCasesBeforeDispatch(shipment);
        FulfillmentSqlErrors.requireInitialVersion(shipment.version());
        String pickupCodeEnc = encryptPickupCode(shipment.id(), shipment.pickupCode());
        FulfillmentSqlErrors.writeInTransaction(
                tx,
                session -> {
                    ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
                    mapper.insertShipment(
                            shipment.id(),
                            shipment.version(),
                            shipment.ownerId(),
                            shipment.merchantId(),
                            shipment.orderId(),
                            shipment.method().name(),
                            FulfillmentSqlErrors.emptyIfNull(shipment.carrier()),
                            FulfillmentSqlErrors.emptyIfNull(shipment.trackingNo()),
                            shipment.pickupLocation(),
                            FulfillmentSqlErrors.toNullableUtcDateTime(shipment.pickupExpiresAt()),
                            pickupCodeEnc,
                            FulfillmentSqlErrors.emptyIfNull(shipment.pickupHash()),
                            shipment.state(),
                            shipment.fulfillmentMode().name(),
                            shipment.supplierId(),
                            shipment.dispatchId(),
                            shipment.trackingSource(),
                            shipment.carrierCode(),
                            shipment.externalShipmentNo(),
                            shipment.trackingCorrectionCount(),
                            shipment.previousCarrier(),
                            shipment.previousTrackingNo(),
                            FulfillmentSqlErrors.toNullableUtcDateTime(shipment.shippedAt()));
                    insertLines(mapper, shipment);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, Map.of()));
    }

    @Override
    public void updateWithOptimisticLock(Shipment shipment, long expectedVersion) {
        Objects.requireNonNull(shipment, "shipment");
        rejectLegacyRefundCasesBeforeDispatch(shipment);
        FulfillmentSqlErrors.requireNextVersion(shipment.version(), expectedVersion);
        String pickupCodeEnc = encryptPickupCode(shipment.id(), shipment.pickupCode());
        FulfillmentSqlErrors.writeInTransaction(
                tx,
                session -> {
                    ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
                    int updated = mapper.updateShipmentOptimistic(
                            shipment.id(),
                            shipment.merchantId(),
                            FulfillmentSqlErrors.emptyIfNull(shipment.carrier()),
                            FulfillmentSqlErrors.emptyIfNull(shipment.trackingNo()),
                            shipment.pickupLocation(),
                            FulfillmentSqlErrors.toNullableUtcDateTime(shipment.pickupExpiresAt()),
                            pickupCodeEnc,
                            FulfillmentSqlErrors.emptyIfNull(shipment.pickupHash()),
                            shipment.state(),
                            shipment.carrierCode(),
                            shipment.externalShipmentNo(),
                            shipment.trackingCorrectionCount(),
                            shipment.previousCarrier(),
                            shipment.previousTrackingNo(),
                            expectedVersion);
                    BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                    syncLinesDiff(mapper, shipment);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, Map.of()));
    }

    private static void rejectLegacyRefundCasesBeforeDispatch(Shipment shipment) {
        if (!shipment.refundCasesBeforeDispatch().isEmpty()) {
            throw new IllegalArgumentException(
                    "关系型 V2 仓储拒绝写入历史废弃字段 refundCasesBeforeDispatch");
        }
    }

    private static List<ShipmentRow> querySupplierPage(
            ShipmentMapper mapper,
            String supplierId,
            ShipmentState state,
            Instant cursorUpdatedAt,
            String cursorId,
            int fetchLimit) {
        if (state != null) {
            return cursorUpdatedAt == null
                    ? mapper.selectBySupplierAndStateFirstPage(supplierId, state.name(), fetchLimit)
                    : mapper.selectBySupplierAndStateAfterCursor(
                            supplierId,
                            state.name(),
                            FulfillmentSqlErrors.toUtcDateTime(cursorUpdatedAt),
                            cursorId.strip(),
                            fetchLimit);
        }
        return cursorUpdatedAt == null
                ? mapper.selectBySupplierAllStatesFirstPage(supplierId, fetchLimit)
                : mapper.selectBySupplierAllStatesAfterCursor(
                        supplierId,
                        FulfillmentSqlErrors.toUtcDateTime(cursorUpdatedAt),
                        cursorId.strip(),
                        fetchLimit);
    }

    private static List<ShipmentRow> queryMerchantPage(
            ShipmentMapper mapper,
            String merchantId,
            ShipmentState state,
            Instant cursorCreatedAt,
            String cursorId,
            int fetchLimit) {
        if (state != null) {
            return cursorCreatedAt == null
                    ? mapper.selectByMerchantAndStateFirstPage(merchantId, state.name(), fetchLimit)
                    : mapper.selectByMerchantAndStateAfterCursor(
                            merchantId,
                            state.name(),
                            FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            fetchLimit);
        }
        return cursorCreatedAt == null
                ? mapper.selectByMerchantAllStatesFirstPage(merchantId, fetchLimit)
                : mapper.selectByMerchantAllStatesAfterCursor(
                        merchantId,
                        FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                        cursorId.strip(),
                        fetchLimit);
    }

    private static List<ShipmentRow> queryOwnerPage(
            ShipmentMapper mapper,
            String ownerId,
            ShipmentState state,
            Instant cursorCreatedAt,
            String cursorId,
            int fetchLimit) {
        if (state != null) {
            return cursorCreatedAt == null
                    ? mapper.selectByOwnerAndStateFirstPage(ownerId, state.name(), fetchLimit)
                    : mapper.selectByOwnerAndStateAfterCursor(
                            ownerId,
                            state.name(),
                            FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            fetchLimit);
        }
        return cursorCreatedAt == null
                ? mapper.selectByOwnerAllStatesFirstPage(ownerId, fetchLimit)
                : mapper.selectByOwnerAllStatesAfterCursor(
                        ownerId,
                        FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                        cursorId.strip(),
                        fetchLimit);
    }

    private KeysetPage toKeysetPage(
            ShipmentMapper mapper, List<ShipmentRow> fetched, int pageSize, boolean useUpdatedAtCursor) {
        if (fetched.isEmpty()) {
            return KeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<ShipmentRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<Shipment> items = hydrateBatch(mapper, pageRows);
        if (!hasMore) {
            return new KeysetPage(items, null, null, false);
        }
        ShipmentRow last = pageRows.get(pageRows.size() - 1);
        Instant nextTime = FulfillmentSqlErrors
                .fromUtcDateTime(useUpdatedAtCursor ? last.updatedAt() : last.createdAt());
        return new KeysetPage(items, nextTime, last.id(), true);
    }

    private List<Shipment> hydrateBatch(ShipmentMapper mapper, List<ShipmentRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        List<String> shipmentIds = rows.stream().map(ShipmentRow::id).toList();
        List<ShipmentLineRow> allLines = mapper.selectLinesByShipmentIds(shipmentIds);
        Map<String, List<ShipmentLineRow>> linesByShipment = new LinkedHashMap<>();
        for (ShipmentLineRow line : allLines) {
            linesByShipment.computeIfAbsent(line.shipmentId(), ignored -> new ArrayList<>()).add(line);
        }
        var result = new ArrayList<Shipment>(rows.size());
        for (ShipmentRow row : rows) {
            result.add(toDomain(cryptoSupport, row, linesByShipment.getOrDefault(row.id(), List.of())));
        }
        return List.copyOf(result);
    }

    private static void insertLines(ShipmentMapper mapper, Shipment shipment) {
        List<ShipmentLineRow> rows = toLineRows(shipment);
        for (int start = 0; start < rows.size(); start += BATCH_SIZE) {
            mapper.insertShipmentLines(rows.subList(start, Math.min(start + BATCH_SIZE, rows.size())));
        }
    }

    private static void syncLinesDiff(ShipmentMapper mapper, Shipment shipment) {
        List<ShipmentLineRow> existingRows = mapper.selectLinesByShipmentId(shipment.id());
        Map<String, ShipmentLineRow> existingByLine = new LinkedHashMap<>(existingRows.size());
        for (ShipmentLineRow row : existingRows) {
            existingByLine.put(row.lineId(), row);
        }
        List<ShipmentLineRow> desiredRows = toLineRows(shipment);
        Map<String, ShipmentLineRow> desiredByLine = new LinkedHashMap<>(desiredRows.size());
        for (ShipmentLineRow row : desiredRows) {
            desiredByLine.put(row.lineId(), row);
        }
        var toDelete = new ArrayList<String>();
        for (ShipmentLineRow existing : existingRows) {
            if (!desiredByLine.containsKey(existing.lineId())) {
                toDelete.add(existing.lineId());
            }
        }
        var toInsert = new ArrayList<ShipmentLineRow>();
        var toUpdate = new ArrayList<ShipmentLineRow>();
        for (ShipmentLineRow desired : desiredRows) {
            ShipmentLineRow existing = existingByLine.get(desired.lineId());
            if (existing == null) {
                toInsert.add(desired);
            } else if (!existing.equals(desired)) {
                toUpdate.add(desired);
            }
        }
        for (int start = 0; start < toDelete.size(); start += BATCH_SIZE) {
            mapper.deleteShipmentLinesByIds(
                    shipment.id(), toDelete.subList(start, Math.min(start + BATCH_SIZE, toDelete.size())));
        }
        for (int start = 0; start < toUpdate.size(); start += BATCH_SIZE) {
            mapper.updateShipmentLinesBatch(
                    shipment.id(), toUpdate.subList(start, Math.min(start + BATCH_SIZE, toUpdate.size())));
        }
        for (int start = 0; start < toInsert.size(); start += BATCH_SIZE) {
            mapper.insertShipmentLines(toInsert.subList(start, Math.min(start + BATCH_SIZE, toInsert.size())));
        }
    }

    private static List<ShipmentLineRow> toLineRows(Shipment shipment) {
        var rows = new ArrayList<ShipmentLineRow>(shipment.quantities().size());
        for (String lineId : new TreeSet<>(shipment.quantities().keySet())) {
            int quantity = shipment.quantities().get(lineId);
            int receivedQty = shipment.received().getOrDefault(lineId, 0);
            int inTransitRefundedQty = shipment.inTransitRefunded().getOrDefault(lineId, 0);
            rows.add(new ShipmentLineRow(shipment.id(), lineId, quantity, receivedQty, inTransitRefundedQty));
        }
        return rows;
    }

    private String encryptPickupCode(String shipmentId, String pickupCode) {
        if (pickupCode == null || pickupCode.isBlank()) {
            return null;
        }
        return cryptoSupport.encryptField(TABLE_NAME, shipmentId, COL_PICKUP_CODE, pickupCode.strip());
    }

    public static Shipment toDomain(
            FieldCryptoSupport cryptoSupport, ShipmentRow row, List<ShipmentLineRow> lineRows) {
        var quantities = new TreeMap<String, Integer>();
        var received = new TreeMap<String, Integer>();
        var inTransitRefunded = new TreeMap<String, Integer>();
        for (ShipmentLineRow line : lineRows) {
            quantities.put(line.lineId(), line.quantity());
            if (line.receivedQty() > 0) {
                received.put(line.lineId(), line.receivedQty());
            }
            if (line.inTransitRefundedQty() > 0) {
                inTransitRefunded.put(line.lineId(), line.inTransitRefundedQty());
            }
        }
        String pickupCode = row.pickupCodeEnc() == null
                ? ""
                : cryptoSupport.decryptField(TABLE_NAME, row.id(), COL_PICKUP_CODE, row.pickupCodeEnc());
        return new Shipment(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.orderId(),
                DeliveryMethod.parse(row.method()),
                quantities,
                received,
                row.carrier(),
                row.trackingNo(),
                row.pickupLocation(),
                FulfillmentSqlErrors.fromNullableUtcDateTime(row.pickupExpiresAt()),
                row.pickupCodeHash(),
                row.state(),
                FulfillmentMode.parse(row.fulfillmentMode()),
                row.supplierId(),
                row.dispatchId(),
                row.trackingSource(),
                row.carrierCode(),
                row.externalShipmentNo(),
                row.trackingCorrectionCount(),
                row.previousCarrier(),
                row.previousTrackingNo(),
                inTransitRefunded,
                Set.of(),
                FulfillmentSqlErrors.fromNullableUtcDateTime(row.createdAt()),
                pickupCode);
    }
}
