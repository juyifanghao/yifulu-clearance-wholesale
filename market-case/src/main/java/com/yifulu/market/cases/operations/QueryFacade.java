package com.yifulu.market.cases.operations;

import com.yifulu.market.cases.catalog.CatalogItemView;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.fulfillment.SupplierDispatchView;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.IdentityQueryService;
import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.merchant.MerchantReadinessEvaluator;
import com.yifulu.market.cases.merchant.SupplierReconciliationQueryService;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** HTTP 查询入口；按读模型职责委派，不承载具体授权或组装逻辑。 */
@Service
@Transactional(readOnly = true)
public class QueryFacade {
    private final IdentityQueryService identity;
    private final CatalogQueryService catalog;
    private final DashboardQueryService dashboard;
    private final ResourceQueryService resources;
    private final SupplierReconciliationQueryService supplierReconciliation;
    private final CommandReceiptQueryService commandReceipts;

    @Autowired
    public QueryFacade(
            IdentityQueryService identity,
            CatalogQueryService catalog,
            DashboardQueryService dashboard,
            ResourceQueryService resources,
            SupplierReconciliationQueryService supplierReconciliation,
            CommandReceiptQueryService commandReceipts) {
        this.identity = Objects.requireNonNull(identity, "identity");
        this.catalog = Objects.requireNonNull(catalog, "catalog");
        this.dashboard = Objects.requireNonNull(dashboard, "dashboard");
        this.resources = Objects.requireNonNull(resources, "resources");
        this.supplierReconciliation = Objects.requireNonNull(supplierReconciliation, "supplierReconciliation");
        this.commandReceipts = Objects.requireNonNull(commandReceipts, "commandReceipts");
    }

    public QueryFacade(CaseSupport support, CatalogUnitOfWork catalogReads) {
        this(support, support, catalogReads, support.auditLogStore(), support.inboxStore(),
                support.reviewRecordStore(), support.userRoleStore());
    }

    public QueryFacade(
            ActorAuthorization authorization, ReadOnlyCaseRuntime runtime, CatalogUnitOfWork catalogReads) {
        this(
                authorization,
                runtime,
                catalogReads,
                resolveInfraStores(runtime, catalogReads).auditLogStore(),
                resolveInfraStores(runtime, catalogReads).inboxStore(),
                resolveInfraStores(runtime, catalogReads).reviewRecordStore(),
                resolveInfraStores(runtime, catalogReads).userRoleStore());
    }

    public QueryFacade(
            ActorAuthorization authorization,
            ReadOnlyCaseRuntime runtime,
            CatalogUnitOfWork catalogReads,
            AuditLogStore auditLogs,
            InboxStore inboxEntries,
            ReviewRecordStore reviewRecords,
            UserRoleStore userRoles) {
        Objects.requireNonNull(authorization, "authorization");
        Objects.requireNonNull(runtime, "runtime");
        Objects.requireNonNull(catalogReads, "catalogReads");
        Objects.requireNonNull(auditLogs, "auditLogs");
        Objects.requireNonNull(inboxEntries, "inboxEntries");
        Objects.requireNonNull(reviewRecords, "reviewRecords");
        Objects.requireNonNull(userRoles, "userRoles");
        this.identity = new IdentityQueryService(authorization, runtime);
        this.catalog = new CatalogQueryService(authorization, runtime, catalogReads);
        var access = new ReadAccessPolicy(authorization);
        this.dashboard = new DashboardQueryService(authorization, runtime);
        this.resources = new ResourceQueryService(
                authorization, runtime, access, auditLogs, inboxEntries, reviewRecords, userRoles);
        this.supplierReconciliation = new SupplierReconciliationQueryService(authorization, runtime);
        this.commandReceipts = new CommandReceiptQueryService(authorization, runtime);
    }

    private static InfraStoreProvider resolveInfraStores(
            ReadOnlyCaseRuntime runtime, CatalogUnitOfWork catalogReads) {
        if (catalogReads instanceof InfraStoreProvider provider) {
            return provider;
        }
        if (runtime instanceof CaseRuntime caseRuntime && caseRuntime.uow() instanceof InfraStoreProvider provider) {
            return provider;
        }
        throw new IllegalArgumentException(
                "CatalogUnitOfWork 未实现 InfraStoreProvider，请显式传入 AuditLogStore/InboxStore/ReviewRecordStore");
    }

    public IdentityQueryService.IdentityView me(Actor actor) {
        return identity.me(actor);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public List<Category> categories(String scene) {
        return catalog.categories(scene);
    }

    public void setWechatPayPort(WechatPayPort wechatPayPort) {
        catalog.setWechatPayPort(wechatPayPort);
        resources.setWechatPayPort(wechatPayPort);
    }

    public MerchantReadinessEvaluator.Result evaluateMerchantReadiness(Merchant merchant) {
        return catalog.evaluateReadiness(merchant);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public CatalogQueryService.ShopView shop(String merchantId) {
        return catalog.shop(merchantId);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public ReadPage catalog(String scene, String search, String merchant, String cursor) {
        return catalog.catalog(scene, search, merchant, cursor);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public ReadPage catalog(
            String scene,
            String category,
            String saleMode,
            String spuId,
            String search,
            String merchant,
            String cursor) {
        return catalog.catalog(scene, category, saleMode, spuId, search, merchant, cursor);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public ReadPage catalog(
            String scene,
            String category,
            String saleMode,
            String spuId,
            String search,
            String merchant,
            String cursor,
            String sortBy,
            Boolean inStockOnly) {
        return catalog.catalog(scene, category, saleMode, spuId, search, merchant, cursor, sortBy, inStockOnly);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public ReadPage catalog(
            String scene,
            String category,
            String saleMode,
            String spuId,
            String search,
            String merchant,
            String cursor,
            String sortBy,
            Boolean inStockOnly,
            Boolean singleUnitOnly,
            Boolean sampleOnly,
            Boolean mixedBatchOnly,
            Boolean inspectionOnly) {
        return catalog.catalog(
                scene,
                category,
                saleMode,
                spuId,
                search,
                merchant,
                cursor,
                sortBy,
                inStockOnly,
                singleUnitOnly,
                sampleOnly,
                mixedBatchOnly,
                inspectionOnly);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public CatalogItemView detail(String id) {
        return catalog.detail(id);
    }

    public Cart cart(Actor actor) {
        return catalog.cart(actor);
    }

    public CatalogQueryService.CartView cartView(Actor actor) {
        return catalog.cartView(actor);
    }

    public Map<String, Object> dashboard(Actor actor, String scope, String merchantId, String window) {
        return dashboard.dashboard(actor, scope, merchantId, window);
    }

    public Object resource(Actor actor, String kind, String id) {
        return resources.resource(actor, kind, id);
    }

    public <T> T resource(Actor actor, String kind, String id, java.util.function.Function<Object, T> visible,
            java.util.function.Function<com.yifulu.market.domain.trade.model.aggregate.TradeOrder, T> restrictedOrder) {
        return resources.resource(actor, kind, id, visible, restrictedOrder);
    }

    public <T> T resource(Actor actor, String kind, String id, java.util.function.Function<Object, T> visible,
            java.util.function.Function<com.yifulu.market.domain.trade.model.aggregate.TradeOrder, T> restrictedOrder,
            java.util.function.Function<SupplierDispatchView, T> dispatchView) {
        return resources.resource(actor, kind, id, visible, restrictedOrder, dispatchView);
    }

    public ReadPage listForResponse(Actor actor, String view, String scope, String merchantId, String supplierId,
            String cursor, String state, String orderId, boolean enrich) {
        return listForResponse(actor, view, scope, merchantId, supplierId, cursor, state, orderId, null, enrich);
    }

    public ReadPage listForResponse(Actor actor, String view, String scope, String merchantId, String supplierId,
            String cursor, String state, String orderId, String scene, boolean enrich) {
        return listForResponse(actor, view, scope, merchantId, supplierId, cursor, state, orderId, scene, null, enrich);
    }

    public ReadPage listForResponse(Actor actor, String view, String scope, String merchantId, String supplierId,
            String cursor, String state, String orderId, String scene, String phone, boolean enrich) {
        return resources.list(actor, view, scope, merchantId, supplierId, cursor, state, orderId, scene, phone, enrich,
                v -> v);
    }

    public ReadPage list(
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String cursor,
            String state) {
        return resources.list(actor, view, scope, merchantId, null, cursor, state);
    }

    public ReadPage list(
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String supplierId,
            String cursor,
            String state) {
        return resources.list(actor, view, scope, merchantId, supplierId, cursor, state, null, false);
    }

    public ReadPage list(
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String supplierId,
            String cursor,
            String state,
            String orderId,
            boolean enrich) {
        return resources.list(actor, view, scope, merchantId, supplierId, cursor, state, orderId, null, enrich);
    }

    public ReadPage list(
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String supplierId,
            String cursor,
            String state,
            String orderId,
            String scene,
            boolean enrich) {
        return resources.list(actor, view, scope, merchantId, supplierId, cursor, state, orderId, scene, enrich);
    }

    public SupplierReconciliationQueryService.ReconciliationReport supplierReconciliation(
            Actor actor,
            String merchantId,
            String supplierId,
            Instant from,
            Instant to) {
        return supplierReconciliation.report(actor, merchantId, supplierId, from, to);
    }

    public String supplierReconciliationCsv(
            Actor actor,
            String merchantId,
            String supplierId,
            Instant from,
            Instant to) {
        return supplierReconciliation.reportCsv(actor, merchantId, supplierId, from, to);
    }

    public String supplierReconciliationCsv(SupplierReconciliationQueryService.ReconciliationReport report) {
        return supplierReconciliation.toCsv(report);
    }

    public CommandReceiptQueryService.CommandReceiptView commandReceipt(
            Actor actor, String command, String key, String quoteId) {
        return commandReceipts.query(actor, command, key, quoteId);
    }

    public com.yifulu.market.domain.aftersales.model.valobj.RefundPoolAvailability afterSalesPools(
            Actor buyer, String orderId) {
        return resources.afterSalesPools(buyer, orderId);
    }
}
