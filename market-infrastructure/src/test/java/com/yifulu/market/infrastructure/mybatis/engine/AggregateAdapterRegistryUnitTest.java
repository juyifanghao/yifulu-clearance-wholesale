package com.yifulu.market.infrastructure.mybatis.engine;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.util.Collection;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import javax.sql.DataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;

/**
 * {@link AggregateAdapterRegistry} 与 5 个子域持久化适配器的限界上下文隔离及 O(1) 路由单元测试。
 */
class AggregateAdapterRegistryUnitTest {
    private static final String AES_KEY_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String HMAC_KEY_HEX = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";

    private record AdapterFixture(
            IdentityMerchantAggregateAdapter identityMerchant,
            CatalogInventoryAggregateAdapter catalogInventory,
            TradePaymentAggregateAdapter tradePayment,
            FulfillmentInvoiceAggregateAdapter fulfillmentInvoice,
            OperationsInfrastructureAdapter operationsInfrastructure,
            AggregateAdapterRegistry registry) {
        List<SubdomainAggregateAdapter> allAdapters() {
            return List.of(
                    identityMerchant,
                    catalogInventory,
                    tradePayment,
                    fulfillmentInvoice,
                    operationsInfrastructure);
        }
    }

    @Test
    void registryCoversAll38AggregatesWithZeroDuplicatesAndDirectLookup() {
        AdapterFixture fixture = newFixture();
        AggregateAdapterRegistry registry = fixture.registry();

        assertEquals(38, RelationalAggregateTable.values().length);
        assertEquals(38, registry.registeredTypes().size());

        Set<Class<? extends Aggregate>> seen = new HashSet<>();
        for (SubdomainAggregateAdapter adapter : fixture.allAdapters()) {
            for (Class<? extends Aggregate> type : adapter.supportedTypes()) {
                assertTrue(seen.add(type), "Duplicate type across adapters: " + type.getSimpleName());
                assertSame(adapter, registry.adapterFor(type));
            }
        }
        assertEquals(38, seen.size());
        for (RelationalAggregateTable table : RelationalAggregateTable.values()) {
            assertTrue(registry.registeredTypes().contains(table.aggregateClass()),
                    "Missing registration for " + table.aggregateClass().getSimpleName());
        }
    }

    @Test
    void eachSubdomainAdapterOwnsStrictlyItsBoundedContextAggregates() {
        AdapterFixture fixture = newFixture();

        assertEquals(
                Set.of(
                        UserAccount.class,
                        RoleDefinition.class,
                        RoleBinding.class,
                        PermissionRevision.class,
                        Merchant.class,
                        Storefront.class,
                        PickupPoint.class,
                        Supplier.class),
                fixture.identityMerchant().supportedTypes());

        assertEquals(
                Set.of(
                        Category.class,
                        InventoryItem.class,
                        Listing.class,
                        ClearanceLot.class,
                        MixedBatchPolicy.class,
                        WholesaleOffer.class,
                        StockReservation.class),
                fixture.catalogInventory().supportedTypes());

        assertEquals(
                Set.of(
                        Cart.class,
                        Quotation.class,
                        CheckoutQuote.class,
                        TradeOrder.class,
                        Appointment.class,
                        PaymentOrder.class,
                        PaymentVoucher.class,
                        RefundOrder.class),
                fixture.tradePayment().supportedTypes());

        assertEquals(
                Set.of(
                        FulfillmentDispatch.class,
                        Shipment.class,
                        WechatShippingSync.class,
                        AfterSalesCase.class,
                        InvoiceProfile.class,
                        InvoiceRequest.class),
                fixture.fulfillmentInvoice().supportedTypes());

        assertEquals(
                Set.of(
                        Session.class,
                        Evidence.class,
                        ReviewRecord.class,
                        Reconciliation.class,
                        CommandReceipt.class,
                        OutboxEvent.class,
                        InboxEntry.class,
                        AuditEntry.class,
                        SchedulerLease.class),
                fixture.operationsInfrastructure().supportedTypes());
    }

    @Test
    void infrastructureRecordsAreCleanlyIsolatedInOperationsInfrastructureAdapter() {
        AdapterFixture fixture = newFixture();
        Set<Class<? extends Aggregate>> infraTypes = Set.of(
                Session.class,
                AuditEntry.class,
                OutboxEvent.class,
                InboxEntry.class,
                CommandReceipt.class,
                SchedulerLease.class);

        List<SubdomainAggregateAdapter> coreCommerceAdapters = List.of(
                fixture.identityMerchant(),
                fixture.catalogInventory(),
                fixture.tradePayment(),
                fixture.fulfillmentInvoice());

        for (Class<? extends Aggregate> infraType : infraTypes) {
            assertSame(fixture.operationsInfrastructure(), fixture.registry().adapterFor(infraType));
            for (SubdomainAggregateAdapter coreAdapter : coreCommerceAdapters) {
                assertFalse(
                        coreAdapter.supportedTypes().contains(infraType),
                        coreAdapter.getClass().getSimpleName() + " must not own " + infraType.getSimpleName());
                assertThrows(
                        IllegalArgumentException.class,
                        () -> coreAdapter.find(null, infraType, "id_1"));
            }
        }
    }

    @Test
    void registryFailsFastOnDuplicateMissingOrEmptyAdapterRegistration() {
        AdapterFixture fixture = newFixture();

        // Missing aggregate types
        IllegalStateException missingEx = assertThrows(
                IllegalStateException.class,
                () -> new AggregateAdapterRegistry(List.of(
                        fixture.identityMerchant(),
                        fixture.catalogInventory(),
                        fixture.tradePayment(),
                        fixture.fulfillmentInvoice())));
        assertTrue(missingEx.getMessage().contains("Missing aggregate adapter registrations"));
        assertTrue(missingEx.getMessage().contains("Session"));

        // Duplicate aggregate type registration
        IllegalStateException dupEx = assertThrows(
                IllegalStateException.class,
                () -> new AggregateAdapterRegistry(List.of(
                        fixture.identityMerchant(),
                        fixture.identityMerchant(),
                        fixture.catalogInventory(),
                        fixture.tradePayment(),
                        fixture.fulfillmentInvoice(),
                        fixture.operationsInfrastructure())));
        assertTrue(dupEx.getMessage().contains("Duplicate aggregate adapter registration"));

        // Empty adapter supportedTypes
        SubdomainAggregateAdapter emptyAdapter = new StubAdapter(Set.of());
        assertThrows(
                IllegalArgumentException.class,
                () -> new AggregateAdapterRegistry(List.of(emptyAdapter)));
    }

    @Test
    void registryHandlesBlankIdsWithoutDbAccessAndValidatesVersionOnSave() {
        AdapterFixture fixture = newFixture();
        AggregateAdapterRegistry registry = fixture.registry();

        assertTrue(registry.find(null, TradeOrder.class, null).isEmpty());
        assertTrue(registry.find(null, TradeOrder.class, "   ").isEmpty());
        assertTrue(registry.findForUpdate(null, TradeOrder.class, "").isEmpty());

        Aggregate invalidVersionAggregate = new Aggregate() {
            @Override
            public String id() {
                return "agg_1";
            }

            @Override
            public long version() {
                return 2L;
            }

            @Override
            public String ownerId() {
                return "usr_1";
            }

            @Override
            public String merchantId() {
                return "";
            }

            @Override
            public String state() {
                return "ACTIVE";
            }
        };
        BusinessException ex = assertThrows(
                BusinessException.class,
                () -> registry.save(null, invalidVersionAggregate, 2L));
        assertEquals(PersistenceErrorCode.INVALID_AGGREGATE_VERSION.code(), ex.code());
        assertThrows(IllegalArgumentException.class, () -> registry.adapterFor(invalidVersionAggregate.getClass()));
    }

    private static AdapterFixture newFixture() {
        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + AES_KEY_HEX, "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
        var crypto = new FieldCryptoSupport(cipher, hasher);

        DataSource dummyDataSource = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return switch (method.getName()) {
                            case "equals" -> proxy == args[0];
                            case "hashCode" -> System.identityHashCode(proxy);
                            case "toString" -> "StubDataSource";
                            default -> throw new UnsupportedOperationException(method.getName());
                        };
                    }
                    throw new UnsupportedOperationException("Unexpected DataSource call: " + method.getName());
                });
        Configuration config = new Configuration(
                new Environment("unit-test", new SpringManagedTransactionFactory(), dummyDataSource));
        MyBatisConfigurationGuard.enforceDefaults(config);
        SqlSessionFactory stubFactory = (SqlSessionFactory) Proxy.newProxyInstance(
                SqlSessionFactory.class.getClassLoader(),
                new Class<?>[]{SqlSessionFactory.class},
                (proxy, method, args) -> {
                    if ("getConfiguration".equals(method.getName())) {
                        return config;
                    }
                    throw new UnsupportedOperationException("Unexpected SqlSessionFactory call: " + method.getName());
                });
        SpringMyBatisTx tx = SpringMyBatisTx.of(stubFactory);
        var batchHydrator = new RelationalBatchHydrator(crypto);
        Clock clock = Clock.systemUTC();

        var identityMerchant = new IdentityMerchantAggregateAdapter(tx, crypto, clock, batchHydrator);
        var catalogInventory = new CatalogInventoryAggregateAdapter(batchHydrator);
        var tradePayment = new TradePaymentAggregateAdapter(tx, crypto, clock, batchHydrator);
        var fulfillmentInvoice = new FulfillmentInvoiceAggregateAdapter(tx, crypto, batchHydrator);
        var operationsInfrastructure = new OperationsInfrastructureAdapter(tx, crypto, clock, batchHydrator);
        var registry = new AggregateAdapterRegistry(List.of(
                identityMerchant,
                catalogInventory,
                tradePayment,
                fulfillmentInvoice,
                operationsInfrastructure));
        return new AdapterFixture(
                identityMerchant,
                catalogInventory,
                tradePayment,
                fulfillmentInvoice,
                operationsInfrastructure,
                registry);
    }

    private record StubAdapter(Set<Class<? extends Aggregate>> supportedTypes) implements SubdomainAggregateAdapter {
        @Override
        public <T extends Aggregate> Optional<T> find(SqlSession session, Class<T> type, String id) {
            return Optional.empty();
        }

        @Override
        public <T extends Aggregate> Map<String, T> findAllByIds(
                SqlSession session, Class<T> type, Collection<String> ids) {
            return Map.of();
        }

        @Override
        public void save(SqlSession session, Aggregate aggregate, long expectedVersion) {
        }
    }
}
