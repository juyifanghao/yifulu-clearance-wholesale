package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.yifulu.market.domain.fulfillment.adapter.repository.WechatShippingSyncRelationalRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.fulfillment.model.valobj.WechatShippingSyncState;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 微信小程序发货信息同步状态（{@link WechatShippingSync}）受控 MyBatis 关系型仓储适配器。
 *
 * <p>{@code payer_open_id_enc} 绑定 {@code ("wechat_shipping_sync", id, "payer_open_id_enc")} AAD 加密；
 * {@code uk_wx_ship_sync_shipment} 冲突映射为 {@link CommonErrorCode#UNIQUE_CLAIM_CONFLICT}；
 * {@link #listDueForSync(WechatShippingSyncState, Instant, int)} 命中 {@code ix_wx_ship_sync_poll}。
 */
public final class MyBatisWechatShippingSyncRelationalRepository implements WechatShippingSyncRelationalRepository {
    static final String TABLE_NAME = "wechat_shipping_sync";
    private static final String COL_PAYER_OPEN_ID = "payer_open_id_enc";
    private static final Map<String, ErrorCode> UNIQUE_ERRORS = Map.of(
            "uk_wx_ship_sync_shipment", CommonErrorCode.UNIQUE_CLAIM_CONFLICT);

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisWechatShippingSyncRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<WechatShippingSync> findById(String syncId) {
        if (syncId == null || syncId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = syncId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            WechatShippingSyncRow row = session.getMapper(WechatShippingSyncMapper.class).selectById(normalizedId);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<WechatShippingSync> findByIdForUpdate(String syncId) {
        if (syncId == null || syncId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = syncId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            WechatShippingSyncRow row = session.getMapper(WechatShippingSyncMapper.class)
                    .selectByIdForUpdate(normalizedId);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<WechatShippingSync> findByShipmentId(String shipmentId) {
        if (shipmentId == null || shipmentId.isBlank()) {
            return Optional.empty();
        }
        String normalizedShipment = shipmentId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            WechatShippingSyncRow row = session.getMapper(WechatShippingSyncMapper.class)
                    .selectByShipmentId(normalizedShipment);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public List<WechatShippingSync> listByOrderId(String orderId) {
        if (orderId == null || orderId.isBlank()) {
            return List.of();
        }
        String normalizedOrder = orderId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            List<WechatShippingSyncRow> rows = session.getMapper(WechatShippingSyncMapper.class)
                    .selectByOrderId(normalizedOrder);
            return rows.stream().map(this::toDomain).toList();
        });
    }

    @Override
    public List<WechatShippingSync> listDueForSync(WechatShippingSyncState state, Instant now, int limit) {
        Objects.requireNonNull(state, "state");
        Objects.requireNonNull(now, "now");
        int maxRows = FulfillmentSqlErrors.requirePageLimit(limit);
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            List<WechatShippingSyncRow> rows = session.getMapper(WechatShippingSyncMapper.class)
                    .selectDueForSync(state.name(), FulfillmentSqlErrors.toUtcDateTime(now), maxRows);
            return rows.stream().map(this::toDomain).toList();
        });
    }

    @Override
    public void insert(WechatShippingSync sync) {
        Objects.requireNonNull(sync, "sync");
        FulfillmentSqlErrors.requireInitialVersion(sync.version());
        String payerOpenIdEnc = encryptPayerOpenId(sync.id(), sync.payerOpenId());
        FulfillmentSessionContext.writeInTransaction(
                sessionFactory,
                session -> {
                    session.getMapper(WechatShippingSyncMapper.class).insertSync(
                            sync.id(),
                            sync.version(),
                            sync.buyerUserId(),
                            sync.merchantId(),
                            sync.orderId(),
                            sync.shipmentId(),
                            sync.paymentId(),
                            sync.transactionId(),
                            sync.logisticsType(),
                            sync.expressCompany(),
                            sync.trackingNo(),
                            sync.state(),
                            sync.attempts(),
                            sync.lastError(),
                            sync.providerTraceId(),
                            FulfillmentSqlErrors.toUtcDateTime(sync.nextAttemptAt()),
                            FulfillmentSqlErrors.toNullableUtcDateTime(sync.syncedAt()),
                            FulfillmentSqlErrors.toUtcDateTime(sync.updatedAt()),
                            payerOpenIdEnc,
                            sync.reportedSplitDelivery(),
                            toNullableTinyInt(sync.lastUploadAllDelivered()),
                            Boolean.TRUE.equals(sync.finalReportOnly()));
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, UNIQUE_ERRORS));
    }

    @Override
    public void updateWithOptimisticLock(WechatShippingSync sync, long expectedVersion) {
        Objects.requireNonNull(sync, "sync");
        FulfillmentSqlErrors.requireNextVersion(sync.version(), expectedVersion);
        String payerOpenIdEnc = encryptPayerOpenId(sync.id(), sync.payerOpenId());
        FulfillmentSessionContext.writeInTransaction(
                sessionFactory,
                session -> {
                    int updated = session.getMapper(WechatShippingSyncMapper.class).updateSyncOptimistic(
                            sync.id(),
                            sync.paymentId(),
                            sync.transactionId(),
                            sync.logisticsType(),
                            sync.expressCompany(),
                            sync.trackingNo(),
                            sync.state(),
                            sync.attempts(),
                            sync.lastError(),
                            sync.providerTraceId(),
                            FulfillmentSqlErrors.toUtcDateTime(sync.nextAttemptAt()),
                            FulfillmentSqlErrors.toNullableUtcDateTime(sync.syncedAt()),
                            FulfillmentSqlErrors.toUtcDateTime(sync.updatedAt()),
                            payerOpenIdEnc,
                            sync.reportedSplitDelivery(),
                            toNullableTinyInt(sync.lastUploadAllDelivered()),
                            Boolean.TRUE.equals(sync.finalReportOnly()),
                            expectedVersion);
                    BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(
                        ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, UNIQUE_ERRORS));
    }

    private String encryptPayerOpenId(String syncId, String payerOpenId) {
        if (payerOpenId == null || payerOpenId.isBlank()) {
            return null;
        }
        return cryptoSupport.encryptField(TABLE_NAME, syncId, COL_PAYER_OPEN_ID, payerOpenId.strip());
    }

    private static Integer toNullableTinyInt(Boolean flag) {
        if (flag == null) {
            return null;
        }
        return flag ? 1 : 0;
    }

    private WechatShippingSync toDomain(WechatShippingSyncRow row) {
        String payerOpenId = row.payerOpenIdEnc() == null
                ? ""
                : cryptoSupport.decryptField(TABLE_NAME, row.id(), COL_PAYER_OPEN_ID, row.payerOpenIdEnc());
        Boolean lastUploadAllDelivered = row.lastUploadAllDelivered() == null
                ? null
                : row.lastUploadAllDelivered() != 0;
        return new WechatShippingSync(
                row.id(),
                row.version(),
                row.buyerUserId(),
                row.merchantId(),
                row.orderId(),
                row.shipmentId(),
                row.paymentId(),
                row.transactionId(),
                row.logisticsType(),
                row.expressCompany(),
                row.trackingNo(),
                row.state(),
                row.attempts(),
                row.lastError(),
                row.providerTraceId(),
                FulfillmentSqlErrors.fromUtcDateTime(row.nextAttemptAt()),
                FulfillmentSqlErrors.fromNullableUtcDateTime(row.syncedAt()),
                FulfillmentSqlErrors.fromUtcDateTime(row.updatedAt()),
                payerOpenId,
                row.reportedSplitDelivery(),
                lastUploadAllDelivered,
                row.finalReportOnly());
    }
}
