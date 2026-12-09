package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRelationalRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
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
 * <p>核心防线：
 * <ul>
 *   <li>主表与 {@code shipment_line} 在单次 {@code REPEATABLE READ} 快照内组装，列表采用批量 {@code IN} 消除 N+1；</li>
 *   <li>{@link #findByIdForUpdate(String)} 同时对 {@code shipment} 与 {@code shipment_line} 执行 {@code FOR UPDATE}；</li>
 *   <li>{@code pickup_location_enc} 绑定 {@code ("shipment", id, "pickup_location_enc")} AAD 加密；</li>
 *   <li>通过 {@code ix_shipment_supplier_state_updated} 索引直查根治供应商视角全库扫包裹。</li>
 * </ul>
 */
public final class MyBatisShipmentRelationalRepository implements ShipmentRelationalRepository {
    static final String TABLE_NAME = "shipment";
    private static final String COL_PICKUP_LOCATION = "pickup_location_enc";

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisShipmentRelationalRepository(SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<Shipment> findById(String shipmentId) {
        if (shipmentId == null || shipmentId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = shipmentId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectById(normalizedId);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(row, mapper.selectLinesByShipmentId(row.id())));
        });
    }

    @Override
    public Optional<Shipment> findByIdForUpdate(String shipmentId) {
        if (shipmentId == null || shipmentId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = shipmentId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectByIdForUpdate(normalizedId);
            if (row == null) {
                return Optional.empty();
            }
            List<ShipmentLineRow> lines = mapper.selectLinesByShipmentIdForUpdate(row.id());
            return Optional.of(toDomain(row, lines));
        });
    }

    @Override
    public Optional<Shipment> findByIdAndMerchantId(String shipmentId, String merchantId) {
        if (shipmentId == null || shipmentId.isBlank() || merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = shipmentId.strip();
        String normalizedMerchant = merchantId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(row, mapper.selectLinesByShipmentId(row.id())));
        });
    }

    @Override
    public Optional<Shipment> findByIdAndOwnerId(String shipmentId, String ownerId) {
        if (shipmentId == null || shipmentId.isBlank() || ownerId == null || ownerId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = shipmentId.strip();
        String normalizedOwner = ownerId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectByIdAndOwnerId(normalizedId, normalizedOwner);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(row, mapper.selectLinesByShipmentId(row.id())));
        });
    }

    @Override
    public Optional<Shipment> findByIdAndSupplierId(String shipmentId, String supplierId) {
        if (shipmentId == null || shipmentId.isBlank() || supplierId == null || supplierId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = shipmentId.strip();
        String normalizedSupplier = supplierId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
            ShipmentRow row = mapper.selectByIdAndSupplierId(normalizedId, normalizedSupplier);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(row, mapper.selectLinesByShipmentId(row.id())));
        });
    }

    @Override
    public List<Shipment> listByOrderId(String orderId) {
        if (orderId == null || orderId.isBlank()) {
            return List.of();
        }
        String normalizedOrder = orderId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        String pickupLocationEnc = encryptPickupLocation(shipment.id(), shipment.pickupLocation());
        FulfillmentSessionContext.writeInTransaction(
                sessionFactory,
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
                            pickupLocationEnc,
                            FulfillmentSqlErrors.toNullableUtcDateTime(shipment.pickupExpiresAt()),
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
                    writeLines(mapper, shipment, false);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, Map.of()));
    }

    @Override
    public void updateWithOptimisticLock(Shipment shipment, long expectedVersion) {
        Objects.requireNonNull(shipment, "shipment");
        rejectLegacyRefundCasesBeforeDispatch(shipment);
        FulfillmentSqlErrors.requireNextVersion(shipment.version(), expectedVersion);
        String pickupLocationEnc = encryptPickupLocation(shipment.id(), shipment.pickupLocation());
        FulfillmentSessionContext.writeInTransaction(
                sessionFactory,
                session -> {
                    ShipmentMapper mapper = session.getMapper(ShipmentMapper.class);
                    int updated = mapper.updateShipmentOptimistic(
                            shipment.id(),
                            shipment.merchantId(),
                            FulfillmentSqlErrors.emptyIfNull(shipment.carrier()),
                            FulfillmentSqlErrors.emptyIfNull(shipment.trackingNo()),
                            pickupLocationEnc,
                            FulfillmentSqlErrors.toNullableUtcDateTime(shipment.pickupExpiresAt()),
                            FulfillmentSqlErrors.emptyIfNull(shipment.pickupHash()),
                            shipment.state(),
                            shipment.carrierCode(),
                            shipment.externalShipmentNo(),
                            shipment.trackingCorrectionCount(),
                            shipment.previousCarrier(),
                            shipment.previousTrackingNo(),
                            expectedVersion);
                    BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                    writeLines(mapper, shipment, true);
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
            result.add(toDomain(row, linesByShipment.getOrDefault(row.id(), List.of())));
        }
        return List.copyOf(result);
    }

    private static void writeLines(ShipmentMapper mapper, Shipment shipment, boolean clearExisting) {
        if (clearExisting) {
            mapper.deleteLinesByShipmentId(shipment.id());
        }
        for (String lineId : new TreeSet<>(shipment.quantities().keySet())) {
            int quantity = shipment.quantities().get(lineId);
            int receivedQty = shipment.received().getOrDefault(lineId, 0);
            int inTransitRefundedQty = shipment.inTransitRefunded().getOrDefault(lineId, 0);
            mapper.insertShipmentLine(shipment.id(), lineId, quantity, receivedQty, inTransitRefundedQty);
        }
    }

    private String encryptPickupLocation(String shipmentId, String pickupLocation) {
        if (pickupLocation == null) {
            return null;
        }
        return cryptoSupport.encryptField(TABLE_NAME, shipmentId, COL_PICKUP_LOCATION, pickupLocation);
    }

    private Shipment toDomain(ShipmentRow row, List<ShipmentLineRow> lineRows) {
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
        String pickupLocation = cryptoSupport.decryptNullableField(
                TABLE_NAME, row.id(), COL_PICKUP_LOCATION, row.pickupLocationEnc());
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
                pickupLocation,
                FulfillmentSqlErrors.fromNullableUtcDateTime(row.pickupExpiresAt()),
                row.pickupHash(),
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
                FulfillmentSqlErrors.fromNullableUtcDateTime(row.createdAt()));
    }
}
