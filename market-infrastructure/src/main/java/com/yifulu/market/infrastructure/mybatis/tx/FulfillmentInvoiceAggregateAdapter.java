package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceRequestMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisAfterSalesCaseRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisFulfillmentDispatchRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisInvoiceProfileRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisInvoiceRequestRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisShipmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisWechatShippingSyncRelationalRepository;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/**
 * 履约物流、售后与发票子域聚合持久化适配器。
 *
 * <p>仅依赖履约与发票子域 MyBatis 仓储，负责 {@code FulfillmentDispatch}、{@code Shipment}、
 * {@code WechatShippingSync}、{@code AfterSalesCase}、{@code InvoiceProfile}、{@code InvoiceRequest}
 * 及代发包裹批量按订单查询。
 */
public final class FulfillmentInvoiceAggregateAdapter implements SubdomainAggregateAdapter {
    static final Set<Class<? extends Aggregate>> SUPPORTED_TYPES = Set.of(
            FulfillmentDispatch.class,
            Shipment.class,
            WechatShippingSync.class,
            AfterSalesCase.class,
            InvoiceProfile.class,
            InvoiceRequest.class);

    private final MyBatisFulfillmentDispatchRelationalRepository dispatches;
    private final MyBatisShipmentRelationalRepository shipments;
    private final MyBatisWechatShippingSyncRelationalRepository wechatShippingSyncs;
    private final MyBatisAfterSalesCaseRelationalRepository afterSalesCases;
    private final MyBatisInvoiceProfileRelationalRepository invoiceProfiles;
    private final MyBatisInvoiceRequestRelationalRepository invoiceRequests;
    private final RelationalBatchHydrator batchHydrator;

    FulfillmentInvoiceAggregateAdapter(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport,
            RelationalBatchHydrator batchHydrator) {
        Objects.requireNonNull(tx, "tx");
        Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.batchHydrator = Objects.requireNonNull(batchHydrator, "batchHydrator");
        this.dispatches = new MyBatisFulfillmentDispatchRelationalRepository(tx, cryptoSupport);
        this.shipments = new MyBatisShipmentRelationalRepository(tx, cryptoSupport);
        this.wechatShippingSyncs = new MyBatisWechatShippingSyncRelationalRepository(tx, cryptoSupport);
        this.afterSalesCases = new MyBatisAfterSalesCaseRelationalRepository(tx);
        this.invoiceProfiles = new MyBatisInvoiceProfileRelationalRepository(tx, cryptoSupport);
        this.invoiceRequests = new MyBatisInvoiceRequestRelationalRepository(tx, cryptoSupport);
    }

    @Override
    public Set<Class<? extends Aggregate>> supportedTypes() {
        return SUPPORTED_TYPES;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<T> find(SqlSession session, Class<T> type, String id) {
        requireSupported(type);
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        Optional<? extends Aggregate> found = switch (RelationalAggregateTable.of(type)) {
            case FULFILLMENT_DISPATCH -> dispatches.findById(id);
            case SHIPMENT -> shipments.findById(id);
            case WECHAT_SHIPPING_SYNC -> wechatShippingSyncs.findById(id);
            case AFTER_SALES_CASE -> afterSalesCases.findById(id);
            case INVOICE_PROFILE -> invoiceProfiles.findById(id);
            case INVOICE_REQUEST -> invoiceRequests.findById(id);
            default -> throw new IllegalArgumentException(
                    "Unsupported fulfillment/invoice aggregate: " + type.getName());
        };
        return (Optional<T>) found;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<T> findForUpdate(SqlSession session, Class<T> type, String id) {
        requireSupported(type);
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        Optional<? extends Aggregate> nativeLocked = switch (RelationalAggregateTable.of(type)) {
            case FULFILLMENT_DISPATCH -> dispatches.findByIdForUpdate(id);
            case SHIPMENT -> shipments.findByIdForUpdate(id);
            case WECHAT_SHIPPING_SYNC -> wechatShippingSyncs.findByIdForUpdate(id);
            case AFTER_SALES_CASE -> afterSalesCases.findByIdForUpdate(id);
            case INVOICE_REQUEST -> invoiceRequests.findByIdForUpdate(id);
            default -> null;
        };
        if (nativeLocked != null) {
            return (Optional<T>) nativeLocked;
        }
        return SubdomainAggregateAdapter.super.findForUpdate(session, type, id);
    }

    @Override
    public <T extends Aggregate> Map<String, T> findAllByIds(
            SqlSession session, Class<T> type, Collection<String> ids) {
        requireSupported(type);
        return batchHydrator.findAllByIds(session, type, ids, this::find);
    }

    @Override
    public void save(SqlSession session, Aggregate aggregate, long expectedVersion) {
        requireSupported(aggregate.getClass());
        boolean isInsert = expectedVersion == -1L;
        switch (RelationalAggregateTable.of(aggregate.getClass())) {
            case FULFILLMENT_DISPATCH -> {
                FulfillmentDispatch dispatch = (FulfillmentDispatch) aggregate;
                if (isInsert) {
                    dispatches.insert(dispatch);
                } else {
                    dispatches.updateWithOptimisticLock(dispatch, expectedVersion);
                }
            }
            case SHIPMENT -> {
                Shipment shipment = (Shipment) aggregate;
                if (isInsert) {
                    shipments.insert(shipment);
                } else {
                    shipments.updateWithOptimisticLock(shipment, expectedVersion);
                }
            }
            case WECHAT_SHIPPING_SYNC -> {
                WechatShippingSync sync = (WechatShippingSync) aggregate;
                if (isInsert) {
                    wechatShippingSyncs.insert(sync);
                } else {
                    wechatShippingSyncs.updateWithOptimisticLock(sync, expectedVersion);
                }
            }
            case AFTER_SALES_CASE -> {
                AfterSalesCase afterSalesCase = (AfterSalesCase) aggregate;
                if (isInsert) {
                    afterSalesCases.insert(afterSalesCase);
                } else {
                    afterSalesCases.updateWithOptimisticLock(afterSalesCase, expectedVersion);
                }
            }
            case INVOICE_PROFILE -> {
                InvoiceProfile profile = (InvoiceProfile) aggregate;
                if (isInsert) {
                    invoiceProfiles.insert(profile);
                } else {
                    invoiceProfiles.updateWithOptimisticLock(profile, expectedVersion);
                }
            }
            case INVOICE_REQUEST -> {
                InvoiceRequest request = (InvoiceRequest) aggregate;
                if (isInsert) {
                    invoiceRequests.insert(request, Map.of());
                } else {
                    invoiceRequests.updateWithOptimisticLock(request, expectedVersion, Map.of());
                }
            }
            default -> throw new IllegalArgumentException(
                    "Unsupported fulfillment/invoice aggregate: " + aggregate.getClass().getName());
        }
    }

    public List<Shipment> findDropshipShipmentsByOrderIds(
            SqlSession session, String merchantId, Collection<String> orderIds) {
        return batchHydrator.findDropshipShipmentsByOrderIds(session, merchantId, orderIds);
    }

    Optional<String> findDispatchIdByOrderAndSupplier(SqlSession session, String orderId, String supplierId) {
        if (orderId == null || orderId.isBlank() || supplierId == null || supplierId.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(session.getMapper(FulfillmentDispatchMapper.class)
                .selectIdByOrderIdAndSupplierId(orderId.strip(), supplierId.strip()));
    }

    Optional<String> findInvoiceRequestIdByDocumentNo(SqlSession session, String documentNo) {
        if (documentNo == null || documentNo.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(
                session.getMapper(InvoiceRequestMapper.class).selectRequestIdByDocumentNo(documentNo.strip()));
    }

    Optional<String> findInvoiceRequestIdByDocumentEvidence(
            SqlSession session, String evidenceId, String fileSha256) {
        InvoiceRequestMapper mapper = session.getMapper(InvoiceRequestMapper.class);
        if (evidenceId != null && !evidenceId.isBlank()) {
            String byEvidence = mapper.selectRequestIdByDocumentEvidenceId(evidenceId.strip());
            if (byEvidence != null) {
                return Optional.of(byEvidence);
            }
        }
        if (fileSha256 != null && !fileSha256.isBlank()) {
            String bySha = mapper.selectRequestIdByDocumentSha256(fileSha256.strip().toLowerCase(Locale.ROOT));
            if (bySha != null) {
                return Optional.of(bySha);
            }
        }
        return Optional.empty();
    }

    Optional<Shipment> findReadyPickupByCodeHash(String merchantId, String pickupCodeHash) {
        return shipments.findReadyPickupByCodeHash(merchantId, pickupCodeHash);
    }

    private static void requireSupported(Class<? extends Aggregate> type) {
        if (!SUPPORTED_TYPES.contains(type)) {
            throw new IllegalArgumentException("Unsupported fulfillment/invoice aggregate: " + type.getName());
        }
    }
}
