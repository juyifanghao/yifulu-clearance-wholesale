package com.yifulu.market.infrastructure.mybatis.tx;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.mybatis.catalog.row.MixedBatchPolicyRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentRow;
import com.yifulu.market.infrastructure.mybatis.merchant.StorefrontRow;
import com.yifulu.market.infrastructure.mybatis.operations.ReconciliationRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentVoucherRow;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderRow;
import com.yifulu.market.infrastructure.mybatis.trade.AppointmentRow;
import com.yifulu.market.infrastructure.mybatis.trade.QuotationRow;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;

/** 关系型分片批量水合器（{@link RelationalBatchHydrator}）主键映射语义与 AAD 绑定纯 Java 单元测试。 */
class RelationalBatchHydratorUnitTest {
    private static final String AES_KEY_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String HMAC_KEY_HEX = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";
    private static final LocalDateTime FIXED_TIME = LocalDateTime.of(2026, 4, 1, 10, 0, 0);

    @Test
    void emptyAndBlankInputsMakeZeroDatabaseCalls() {
        FieldCryptoSupport crypto = newCryptoSupport();
        RelationalBatchHydrator hydrator = newHydrator(crypto);
        AtomicInteger mapperCalls = new AtomicInteger();
        SqlSession session = proxySession(Map.of(), mapperCalls);

        assertTrue(hydrator.findAllByIds(session, MixedBatchPolicy.class, null).isEmpty());
        assertTrue(hydrator.findAllByIds(session, MixedBatchPolicy.class, List.of()).isEmpty());
        assertTrue(hydrator.findAllByIds(session, MixedBatchPolicy.class, Arrays.asList(null, "", "   "))
                .isEmpty());
        assertEquals(0, mapperCalls.get());
    }

    @Test
    void exactCaseMatchesPreserveOrderDeduplicateAndReturnUnmodifiableMap() {
        FieldCryptoSupport crypto = newCryptoSupport();
        RelationalBatchHydrator hydrator = newHydrator(crypto);
        List<List<String>> capturedChunks = new ArrayList<>();
        RelationalBatchMapper batchMapper = proxyMapper(RelationalBatchMapper.class, (method, args) -> {
            if ("selectMixedBatchPoliciesByIds".equals(method.getName())) {
                @SuppressWarnings("unchecked")
                List<String> ids = (List<String>) args[0];
                capturedChunks.add(List.copyOf(ids));
                return List.of(
                        mixedPolicyRow("mbp_3", 300),
                        mixedPolicyRow("mbp_1", 100),
                        mixedPolicyRow("mbp_2", 200));
            }
            throw new UnsupportedOperationException(method.getName());
        });
        SqlSession session = proxySession(Map.of(RelationalBatchMapper.class, batchMapper), new AtomicInteger());

        Map<String, MixedBatchPolicy> result = hydrator.findAllByIds(
                session,
                MixedBatchPolicy.class,
                List.of("mbp_2", "mbp_1", "mbp_2", "mbp_missing", "mbp_3"));

        assertEquals(List.of(List.of("mbp_2", "mbp_1", "mbp_missing", "mbp_3")), capturedChunks);
        assertEquals(List.of("mbp_2", "mbp_1", "mbp_3"), List.copyOf(result.keySet()));
        assertEquals(200, result.get("mbp_2").minimum());
        assertEquals(100, result.get("mbp_1").minimum());
        assertEquals(300, result.get("mbp_3").minimum());
        assertThrows(UnsupportedOperationException.class, () -> result.put("mbp_x", result.get("mbp_1")));
    }

    @Test
    void caseInsensitiveRequestedIdsResolveUnderRequestedKeyWhilePreservingCanonicalAad() {
        FieldCryptoSupport crypto = newCryptoSupport();
        RelationalBatchHydrator hydrator = newHydrator(crypto);

        // 1. 混批策略与明文店铺、以及仍加密的 Shipment.pickup_code_enc 聚合
        String canonicalStorefrontId = "mer_canonical";
        String canonicalShipmentId = "shp_canonical";
        String encryptedPickupCode = crypto.encryptField(
                "shipment", canonicalShipmentId, "pickup_code_enc", "12345678");

        RelationalBatchMapper batchMapper = proxyMapper(RelationalBatchMapper.class, (method, args) -> {
            if ("selectMixedBatchPoliciesByIds".equals(method.getName())) {
                return List.of(mixedPolicyRow("mbp_mixedcase", 500));
            }
            if ("selectStorefrontsByMerchantIds".equals(method.getName())) {
                return List.of(new StorefrontRow(
                        canonicalStorefrontId,
                        2L,
                        "usr_owner_1",
                        "义乌直批店",
                        "logo_1",
                        "主营日用百货",
                        "13800138000",
                        "义乌国际商贸城一区",
                        FIXED_TIME,
                        null));
            }
            if ("selectShipmentsByIds".equals(method.getName())) {
                return List.of(new ShipmentRow(
                        canonicalShipmentId,
                        1L,
                        "usr_buyer",
                        "mer_1",
                        "ord_1",
                        "PICKUP",
                        "",
                        "",
                        "义乌门店一区",
                        FIXED_TIME.plusDays(3),
                        encryptedPickupCode,
                        "a".repeat(64),
                        "READY",
                        "COMPANY_WAREHOUSE",
                        "",
                        "",
                        "OPS_MANUAL",
                        "",
                        "",
                        0,
                        "",
                        "",
                        FIXED_TIME,
                        FIXED_TIME));
            }
            throw new UnsupportedOperationException(method.getName());
        });
        ShipmentMapper shipmentMapper = proxyMapper(ShipmentMapper.class, (method, args) -> {
            if ("selectLinesByShipmentIds".equals(method.getName())) {
                return List.of(new ShipmentLineRow(canonicalShipmentId, "line_1", 2, 0, 0));
            }
            throw new UnsupportedOperationException(method.getName());
        });
        SqlSession session = proxySession(
                Map.of(RelationalBatchMapper.class, batchMapper, ShipmentMapper.class, shipmentMapper),
                new AtomicInteger());

        Map<String, MixedBatchPolicy> policies = hydrator.findAllByIds(
                session, MixedBatchPolicy.class, List.of("mbp_MixedCase", "mbp_mixedcase"));
        assertEquals(List.of("mbp_MixedCase", "mbp_mixedcase"), List.copyOf(policies.keySet()));
        assertNotNull(policies.get("mbp_MixedCase"));
        assertEquals("mbp_mixedcase", policies.get("mbp_MixedCase").id());
        assertEquals("mbp_mixedcase", policies.get("mbp_mixedcase").id());

        // 2. 透明明文聚合 Storefront：请求主键大小写不同，按请求键返回并保持库内规范主键
        Map<String, Storefront> storefronts = hydrator.findAllByIds(
                session, Storefront.class, List.of("MER_Canonical"));
        assertEquals(List.of("MER_Canonical"), List.copyOf(storefronts.keySet()));
        Storefront storefront = storefronts.get("MER_Canonical");
        assertNotNull(storefront);
        assertEquals(canonicalStorefrontId, storefront.id());
        assertEquals("13800138000", storefront.servicePhone());
        assertEquals("义乌国际商贸城一区", storefront.pickupAddress());

        // 3. 强敏感加密聚合 Shipment（pickup_code_enc）：请求主键大小写不同，AAD 必须严格绑定库内规范主键 shp_canonical 解密成功
        Map<String, Shipment> shipments = hydrator.findAllByIds(
                session, Shipment.class, List.of("SHP_Canonical"));
        assertEquals(List.of("SHP_Canonical"), List.copyOf(shipments.keySet()));
        Shipment shipment = shipments.get("SHP_Canonical");
        assertNotNull(shipment);
        assertEquals(canonicalShipmentId, shipment.id());
        assertEquals("12345678", shipment.pickupCode());
    }

    @Test
    void exactCaseMatchTakesPrecedenceWhenMultipleSpellingsExistInLoadedRows() {
        FieldCryptoSupport crypto = newCryptoSupport();
        RelationalBatchHydrator hydrator = newHydrator(crypto);
        RelationalBatchMapper batchMapper = proxyMapper(RelationalBatchMapper.class, (method, args) -> {
            if ("selectMixedBatchPoliciesByIds".equals(method.getName())) {
                return List.of(
                        mixedPolicyRow("mbp_Alpha", 100),
                        mixedPolicyRow("mbp_alpha", 200));
            }
            throw new UnsupportedOperationException(method.getName());
        });
        SqlSession session = proxySession(Map.of(RelationalBatchMapper.class, batchMapper), new AtomicInteger());

        Map<String, MixedBatchPolicy> result = hydrator.findAllByIds(
                session, MixedBatchPolicy.class, List.of("mbp_alpha", "mbp_Alpha", "MBP_ALPHA"));

        assertEquals(List.of("mbp_alpha", "mbp_Alpha", "MBP_ALPHA"), List.copyOf(result.keySet()));
        assertEquals("mbp_alpha", result.get("mbp_alpha").id());
        assertEquals(200, result.get("mbp_alpha").minimum());
        assertEquals("mbp_Alpha", result.get("mbp_Alpha").id());
        assertEquals(100, result.get("mbp_Alpha").minimum());
        // 未精确命中的异大小写请求按行返回先后确定性回退到首条加载记录
        assertEquals("mbp_Alpha", result.get("MBP_ALPHA").id());
        assertEquals(100, result.get("MBP_ALPHA").minimum());
    }

    @Test
    void exactCaseTablesEnforceStrictCaseMatchingConsistentWithSingleRowFindById() {
        FieldCryptoSupport crypto = newCryptoSupport();
        RelationalBatchHydrator hydrator = newHydrator(crypto);

        String payId = "pay_exact";
        String refId = "ref_exact";
        String vouId = "vou_exact";
        String recId = "rec_exact";

        PaymentOrderRow paymentRow = new PaymentOrderRow(
                payId,
                1L,
                "usr_buyer",
                "mer_1",
                "ord_1",
                "WECHAT",
                "wx_mch_1",
                10_000L,
                0L,
                "PENDING",
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                FIXED_TIME,
                null,
                null,
                null);
        RefundOrderRow refundRow = new RefundOrderRow(
                refId,
                1L,
                "usr_buyer",
                "mer_1",
                "ord_1",
                payId,
                "as_1",
                2_000L,
                "REQUESTED",
                null,
                null,
                null,
                null,
                "usr_ops",
                null,
                null,
                null,
                "",
                "",
                FIXED_TIME);
        PaymentVoucherRow voucherRow = new PaymentVoucherRow(
                vouId,
                1L,
                "usr_buyer",
                "mer_1",
                payId,
                "[\"ev_1\"]",
                "公户转账备注",
                "SUBMITTED",
                null,
                null,
                FIXED_TIME,
                null,
                null,
                null);
        ReconciliationRow reconciliationRow = new ReconciliationRow(
                recId,
                1L,
                "usr_fin",
                "mer_1",
                FIXED_TIME,
                "src_bill_001",
                10,
                FIXED_TIME.minusDays(1),
                FIXED_TIME,
                "WECHAT",
                "wx_mch_1",
                8,
                2,
                "[]",
                "MATCHED");

        RelationalBatchMapper batchMapper = proxyMapper(RelationalBatchMapper.class,
                (method, args) -> switch (method.getName()) {
                    case "selectPaymentOrdersByIds" -> List.of(paymentRow);
                    case "selectRefundOrdersByIds" -> List.of(refundRow);
                    case "selectPaymentVouchersByIds" -> List.of(voucherRow);
                    case "selectReconciliationsByIds" -> List.of(reconciliationRow);
                    default -> throw new UnsupportedOperationException(method.getName());
                });

        SqlSession session = proxySession(
                Map.of(RelationalBatchMapper.class, batchMapper),
                new AtomicInteger());

        Map<String, PaymentOrder> payments = hydrator.findAllByIds(
                session, PaymentOrder.class, List.of("pay_EXACT", payId));
        assertFalse(payments.containsKey("pay_EXACT"));
        assertTrue(payments.containsKey(payId));
        assertEquals("wx_mch_1", payments.get(payId).payeeRef());

        Map<String, RefundOrder> refunds = hydrator.findAllByIds(
                session, RefundOrder.class, List.of("REF_EXACT", refId));
        assertFalse(refunds.containsKey("REF_EXACT"));
        assertTrue(refunds.containsKey(refId));

        Map<String, PaymentVoucher> vouchers = hydrator.findAllByIds(
                session, PaymentVoucher.class, List.of("VOU_EXACT", vouId));
        assertFalse(vouchers.containsKey("VOU_EXACT"));
        assertTrue(vouchers.containsKey(vouId));
        assertEquals(List.of("ev_1"), vouchers.get(vouId).evidenceIds());

        Map<String, Reconciliation> reconciliations = hydrator.findAllByIds(
                session, Reconciliation.class, List.of("REC_EXACT", recId));
        assertFalse(reconciliations.containsKey("REC_EXACT"));
        assertTrue(reconciliations.containsKey(recId));
    }

    @Test
    void quotationsAndAppointmentsHydrateInSingleBatchAndPreserveCreatedAt() {
        FieldCryptoSupport crypto = newCryptoSupport();
        RelationalBatchHydrator hydrator = newHydrator(crypto);
        LocalDateTime qCreated = FIXED_TIME.minusHours(2);
        LocalDateTime aptTime = FIXED_TIME.plusDays(1);
        QuotationRow quoteRow = new QuotationRow(
                "qt_batch_1", 1L, "usr_buyer", "mer_1", "lot_1", 0L,
                "PIECE", 3, 45_000L, "批量水合议价单", "REQUESTED",
                null, null, qCreated, qCreated);
        AppointmentRow aptRow1 = new AppointmentRow(
                "apt_batch_1", 0L, "usr_buyer", "mer_1", "lot_1",
                aptTime, "预约1", "REQUESTED", "", "13800138000", FIXED_TIME);
        AppointmentRow aptRow2 = new AppointmentRow(
                "apt_batch_2", 1L, "usr_buyer", "mer_1", "lot_1",
                aptTime.plusHours(2), "预约2", "ACCEPTED", "欢迎验货", "13900139000", FIXED_TIME.plusMinutes(5));

        AtomicInteger mapperCalls = new AtomicInteger();
        RelationalBatchMapper batchMapper = proxyMapper(RelationalBatchMapper.class,
                (method, args) -> switch (method.getName()) {
                    case "selectQuotationsByIds" -> List.of(quoteRow);
                    case "selectAppointmentsByIds" -> List.of(aptRow2, aptRow1);
                    default -> throw new UnsupportedOperationException(method.getName());
                });
        SqlSession session = proxySession(Map.of(RelationalBatchMapper.class, batchMapper), mapperCalls);

        Map<String, Quotation> quotes = hydrator.findAllByIds(session, Quotation.class, List.of("qt_batch_1"));
        assertEquals(List.of("qt_batch_1"), List.copyOf(quotes.keySet()));
        assertEquals(qCreated.toInstant(ZoneOffset.UTC), quotes.get("qt_batch_1").createdAt());

        Map<String, Appointment> appointments = hydrator.findAllByIds(
                session, Appointment.class, List.of("apt_batch_1", "APT_BATCH_2"));
        assertEquals(List.of("apt_batch_1", "APT_BATCH_2"), List.copyOf(appointments.keySet()));
        assertEquals("REQUESTED", appointments.get("apt_batch_1").state());
        assertEquals("apt_batch_2", appointments.get("APT_BATCH_2").id());
        assertEquals("ACCEPTED", appointments.get("APT_BATCH_2").state());
        assertEquals(2, mapperCalls.get());
    }

    private static MixedBatchPolicyRow mixedPolicyRow(String id, long minimum) {
        return new MixedBatchPolicyRow(id, 1L, "mer_1", "QUANTITY", minimum, false, "件", true);
    }

    private static FieldCryptoSupport newCryptoSupport() {
        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + AES_KEY_HEX, "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
        return new FieldCryptoSupport(cipher, hasher);
    }

    private static RelationalBatchHydrator newHydrator(FieldCryptoSupport crypto) {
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
        var baseHydrator = new RelationalBatchHydrator(crypto);
        Clock clock = Clock.systemUTC();
        var registry = new AggregateAdapterRegistry(List.of(
                new IdentityMerchantAggregateAdapter(tx, crypto, clock, baseHydrator),
                new CatalogInventoryAggregateAdapter(baseHydrator),
                new TradePaymentAggregateAdapter(tx, crypto, clock, baseHydrator),
                new FulfillmentInvoiceAggregateAdapter(tx, crypto, baseHydrator),
                new OperationsInfrastructureAdapter(tx, crypto, baseHydrator)));
        return new RelationalBatchHydrator(crypto, registry::find);
    }

    private static SqlSession proxySession(Map<Class<?>, Object> mappers, AtomicInteger getMapperCalls) {
        return (SqlSession) Proxy.newProxyInstance(
                SqlSession.class.getClassLoader(),
                new Class<?>[]{SqlSession.class},
                (proxy, method, args) -> {
                    if ("getMapper".equals(method.getName())) {
                        getMapperCalls.incrementAndGet();
                        Class<?> mapperType = (Class<?>) args[0];
                        Object mapper = mappers.get(mapperType);
                        if (mapper == null) {
                            throw new IllegalStateException("Unstubbed mapper: " + mapperType.getName());
                        }
                        return mapper;
                    }
                    throw new UnsupportedOperationException("Unexpected SqlSession call: " + method.getName());
                });
    }

    @FunctionalInterface
    private interface MapperHandler {
        Object invoke(java.lang.reflect.Method method, Object[] args);
    }

    @SuppressWarnings("unchecked")
    private static <M> M proxyMapper(Class<M> mapperType, MapperHandler handler) {
        return (M) Proxy.newProxyInstance(
                mapperType.getClassLoader(),
                new Class<?>[]{mapperType},
                (proxy, method, args) -> handler.invoke(method, args));
    }
}
