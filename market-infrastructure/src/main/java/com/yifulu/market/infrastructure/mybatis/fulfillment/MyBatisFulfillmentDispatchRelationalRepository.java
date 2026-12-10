package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.yifulu.market.domain.fulfillment.adapter.repository.FulfillmentDispatchRelationalRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentDispatchState;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 供应商代发派单（{@link FulfillmentDispatch}）受控 MyBatis 关系型仓储适配器（应用层仅加密 {@code phone_enc}）。
 */
public final class MyBatisFulfillmentDispatchRelationalRepository implements FulfillmentDispatchRelationalRepository {
    static final String TABLE_NAME = "fulfillment_dispatch";
    private static final String COL_PHONE = "phone_enc";
    private static final Map<String, ErrorCode> UNIQUE_ERRORS = Map.of(
            "uk_dispatch_order_supplier", CommonErrorCode.UNIQUE_CLAIM_CONFLICT);

    private final SpringMyBatisTx tx;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisFulfillmentDispatchRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory), cryptoSupport);
    }

    public MyBatisFulfillmentDispatchRelationalRepository(
            SpringMyBatisTx tx, FieldCryptoSupport cryptoSupport) {
        this.tx = Objects.requireNonNull(tx, "tx");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<FulfillmentDispatch> findById(String dispatchId) {
        if (dispatchId == null || dispatchId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = dispatchId.strip();
        return tx.inReadSnapshot(session -> {
            FulfillmentDispatchMapper mapper = session.getMapper(FulfillmentDispatchMapper.class);
            FulfillmentDispatchRow row = mapper.selectById(normalizedId);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(cryptoSupport, row, mapper.selectLinesByDispatchId(row.id())));
        });
    }

    @Override
    public Optional<FulfillmentDispatch> findByIdForUpdate(String dispatchId) {
        if (dispatchId == null || dispatchId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = dispatchId.strip();
        return tx.inReadSnapshot(session -> {
            FulfillmentDispatchMapper mapper = session.getMapper(FulfillmentDispatchMapper.class);
            FulfillmentDispatchRow row = mapper.selectByIdForUpdate(normalizedId);
            if (row == null) {
                return Optional.empty();
            }
            List<FulfillmentDispatchLineRow> lines = mapper.selectLinesByDispatchIdForUpdate(row.id());
            return Optional.of(toDomain(cryptoSupport, row, lines));
        });
    }

    @Override
    public Optional<FulfillmentDispatch> findByIdAndMerchantId(String dispatchId, String merchantId) {
        if (dispatchId == null || dispatchId.isBlank() || merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = dispatchId.strip();
        String normalizedMerchant = merchantId.strip();
        return tx.inReadSnapshot(session -> {
            FulfillmentDispatchMapper mapper = session.getMapper(FulfillmentDispatchMapper.class);
            FulfillmentDispatchRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(cryptoSupport, row, mapper.selectLinesByDispatchId(row.id())));
        });
    }

    @Override
    public Optional<FulfillmentDispatch> findByIdAndSupplierId(String dispatchId, String supplierId) {
        if (dispatchId == null || dispatchId.isBlank() || supplierId == null || supplierId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = dispatchId.strip();
        String normalizedSupplier = supplierId.strip();
        return tx.inReadSnapshot(session -> {
            FulfillmentDispatchMapper mapper = session.getMapper(FulfillmentDispatchMapper.class);
            FulfillmentDispatchRow row = mapper.selectByIdAndSupplierId(normalizedId, normalizedSupplier);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(cryptoSupport, row, mapper.selectLinesByDispatchId(row.id())));
        });
    }

    @Override
    public Optional<FulfillmentDispatch> findByOrderIdAndSupplierId(String orderId, String supplierId) {
        if (orderId == null || orderId.isBlank() || supplierId == null || supplierId.isBlank()) {
            return Optional.empty();
        }
        String normalizedOrder = orderId.strip();
        String normalizedSupplier = supplierId.strip();
        return tx.inReadSnapshot(session -> {
            FulfillmentDispatchMapper mapper = session.getMapper(FulfillmentDispatchMapper.class);
            FulfillmentDispatchRow row = mapper.selectByOrderIdAndSupplierId(normalizedOrder, normalizedSupplier);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(cryptoSupport, row, mapper.selectLinesByDispatchId(row.id())));
        });
    }

    @Override
    public void insert(FulfillmentDispatch dispatch) {
        Objects.requireNonNull(dispatch, "dispatch");
        FulfillmentSqlErrors.requireInitialVersion(dispatch.version());
        String phoneEnc = cryptoSupport.encryptField(TABLE_NAME, dispatch.id(), COL_PHONE, dispatch.phone());
        LocalDateTime createdAtUtc = FulfillmentSqlErrors.toUtcDateTime(dispatch.createdAt());
        FulfillmentSqlErrors.writeInTransaction(
                tx,
                session -> {
                    FulfillmentDispatchMapper mapper = session.getMapper(FulfillmentDispatchMapper.class);
                    mapper.insertDispatch(
                            dispatch.id(),
                            dispatch.version(),
                            dispatch.merchantId(),
                            dispatch.orderId(),
                            dispatch.supplierId(),
                            dispatch.scene(),
                            dispatch.receiver(),
                            phoneEnc,
                            dispatch.address(),
                            dispatch.state(),
                            createdAtUtc,
                            createdAtUtc);
                    writeLines(mapper, dispatch, false);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, UNIQUE_ERRORS));
    }

    @Override
    public void updateWithOptimisticLock(FulfillmentDispatch dispatch, long expectedVersion) {
        Objects.requireNonNull(dispatch, "dispatch");
        FulfillmentSqlErrors.requireNextVersion(dispatch.version(), expectedVersion);
        String phoneEnc = cryptoSupport.encryptField(TABLE_NAME, dispatch.id(), COL_PHONE, dispatch.phone());
        FulfillmentSqlErrors.writeInTransaction(
                tx,
                session -> {
                    FulfillmentDispatchMapper mapper = session.getMapper(FulfillmentDispatchMapper.class);
                    int updated = mapper.updateDispatchOptimistic(
                            dispatch.id(),
                            dispatch.merchantId(),
                            dispatch.receiver(),
                            phoneEnc,
                            dispatch.address(),
                            dispatch.state(),
                            expectedVersion);
                    BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                    writeLines(mapper, dispatch, true);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(
                        ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, UNIQUE_ERRORS));
    }

    @Override
    public KeysetPage listBySupplierKeyset(
            String supplierId,
            FulfillmentDispatchState state,
            Instant cursorUpdatedAt,
            String cursorId,
            int limit) {
        String normalizedSupplier = FulfillmentSqlErrors.requireNonBlank(supplierId, "supplierId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorUpdatedAt, cursorId);
        return tx.inReadSnapshot(session -> {
            FulfillmentDispatchMapper mapper = session.getMapper(FulfillmentDispatchMapper.class);
            List<FulfillmentDispatchRow> rows = querySupplierPage(
                    mapper, normalizedSupplier, state, cursorUpdatedAt, cursorId, pageSize + 1);
            return toKeysetPage(mapper, rows, pageSize, true);
        });
    }

    @Override
    public KeysetPage listByMerchantKeyset(
            String merchantId,
            FulfillmentDispatchState state,
            Instant cursorCreatedAt,
            String cursorId,
            int limit) {
        String normalizedMerchant = FulfillmentSqlErrors.requireNonBlank(merchantId, "merchantId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorCreatedAt, cursorId);
        return tx.inReadSnapshot(session -> {
            FulfillmentDispatchMapper mapper = session.getMapper(FulfillmentDispatchMapper.class);
            List<FulfillmentDispatchRow> rows = queryMerchantPage(
                    mapper, normalizedMerchant, state, cursorCreatedAt, cursorId, pageSize + 1);
            return toKeysetPage(mapper, rows, pageSize, false);
        });
    }

    private static List<FulfillmentDispatchRow> querySupplierPage(
            FulfillmentDispatchMapper mapper,
            String supplierId,
            FulfillmentDispatchState state,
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

    private static List<FulfillmentDispatchRow> queryMerchantPage(
            FulfillmentDispatchMapper mapper,
            String merchantId,
            FulfillmentDispatchState state,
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

    private KeysetPage toKeysetPage(
            FulfillmentDispatchMapper mapper,
            List<FulfillmentDispatchRow> fetched,
            int pageSize,
            boolean useUpdatedAtCursor) {
        if (fetched.isEmpty()) {
            return KeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<FulfillmentDispatchRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<FulfillmentDispatch> items = hydrateBatch(mapper, pageRows);
        if (!hasMore) {
            return new KeysetPage(items, null, null, false);
        }
        FulfillmentDispatchRow last = pageRows.get(pageRows.size() - 1);
        Instant nextTime = FulfillmentSqlErrors
                .fromUtcDateTime(useUpdatedAtCursor ? last.updatedAt() : last.createdAt());
        return new KeysetPage(items, nextTime, last.id(), true);
    }

    private List<FulfillmentDispatch> hydrateBatch(
            FulfillmentDispatchMapper mapper, List<FulfillmentDispatchRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        List<String> dispatchIds = rows.stream().map(FulfillmentDispatchRow::id).toList();
        List<FulfillmentDispatchLineRow> allLines = mapper.selectLinesByDispatchIds(dispatchIds);
        Map<String, List<FulfillmentDispatchLineRow>> linesByDispatch = new LinkedHashMap<>();
        for (FulfillmentDispatchLineRow line : allLines) {
            linesByDispatch.computeIfAbsent(line.dispatchId(), ignored -> new ArrayList<>()).add(line);
        }
        var result = new ArrayList<FulfillmentDispatch>(rows.size());
        for (FulfillmentDispatchRow row : rows) {
            result.add(toDomain(cryptoSupport, row, linesByDispatch.getOrDefault(row.id(), List.of())));
        }
        return List.copyOf(result);
    }

    private static void writeLines(
            FulfillmentDispatchMapper mapper, FulfillmentDispatch dispatch, boolean clearExisting) {
        if (clearExisting) {
            mapper.deleteLinesByDispatchId(dispatch.id());
        }
        for (FulfillmentDispatch.DispatchLine line : dispatch.lines()) {
            int shippedQty = dispatch.shipped().getOrDefault(line.lineId(), 0);
            int refundedQty = dispatch.refunded().getOrDefault(line.lineId(), 0);
            mapper.insertDispatchLine(
                    dispatch.id(),
                    line.lineId(),
                    line.listingId(),
                    line.title(),
                    line.supplierSkuCode(),
                    line.quantity(),
                    line.supplierCostCents(),
                    shippedQty,
                    refundedQty);
        }
    }

    public static FulfillmentDispatch toDomain(
            FieldCryptoSupport cryptoSupport,
            FulfillmentDispatchRow row,
            List<FulfillmentDispatchLineRow> lineRows) {
        var lines = new ArrayList<FulfillmentDispatch.DispatchLine>(lineRows.size());
        var shipped = new TreeMap<String, Integer>();
        var refunded = new TreeMap<String, Integer>();
        for (FulfillmentDispatchLineRow lineRow : lineRows) {
            lines.add(new FulfillmentDispatch.DispatchLine(
                    lineRow.lineId(),
                    lineRow.listingId(),
                    lineRow.title(),
                    lineRow.supplierSkuCode(),
                    lineRow.quantity(),
                    lineRow.supplierCostCents()));
            if (lineRow.shippedQty() > 0) {
                shipped.put(lineRow.lineId(), lineRow.shippedQty());
            }
            if (lineRow.refundedQty() > 0) {
                refunded.put(lineRow.lineId(), lineRow.refundedQty());
            }
        }
        String phone = cryptoSupport.decryptField(TABLE_NAME, row.id(), COL_PHONE, row.phoneEnc());
        return new FulfillmentDispatch(
                row.id(),
                row.version(),
                row.merchantId(),
                row.orderId(),
                row.supplierId(),
                row.scene(),
                lines,
                row.receiver(),
                phone,
                row.address(),
                shipped,
                row.state(),
                FulfillmentSqlErrors.fromUtcDateTime(row.createdAt()),
                refunded);
    }
}
