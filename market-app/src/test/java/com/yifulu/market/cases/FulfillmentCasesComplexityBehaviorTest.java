package com.yifulu.market.cases;

import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Wave 3 W3-05 行为锁定特征测试：
 * 1) FulfillmentCases.createOrderShipment 禁止跨履约主体混装、快递编码推断、自提点名称拼接与超时校验；
 * 2) FulfillmentCases.attributeHistoricalRefund 严格按 TradeOrder -> Shipment -> AfterSalesCase 加锁、
 *    无争议自动定位单案与争议凭据认领落盘审计。
 */
class FulfillmentCasesComplexityBehaviorTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-10-15T08:00:00Z");
    private static final String TEST_SECRET = "0123456789abcdef0123456789abcdef";

    @Test
    void createOrderShipmentEnforcesUniformFulfillmentOwnerAndDeliveryFormatting() {
        var codec = new RecordJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);

        try (var memory = new MemoryUnitOfWork()) {
            var support = new CaseSupport(memory, codec, security, clock, Settings.local());
            var fulfill = new FulfillmentCases(support, TransactionalShipmentRecordingRepository::new);
            Actor seller = new Actor("seller-f1");
            String merchantId = "mch-f1";
            seedActorsAndRoles(memory, "buyer-f1", seller.userId(), "support-f1", merchantId);

            // 1) 同单含公司仓与供应商代发行 -> 混装同包裹必须拒 MIXED_FULFILLMENT_OWNER_IN_SHIPMENT
            OrderLine warehouseLine = new OrderLine("line-wh", "lst-wh", "stk-wh", 0L, "自营货", 2, 20000L,
                    "TIER_1", "{}", "", FulfillmentMode.COMPANY_WAREHOUSE, "", "", 0L);
            OrderLine dropshipLine = new OrderLine("line-ds", "lst-ds", "stk-ds", 0L, "代发货", 2, 20000L,
                    "TIER_1", "{}", "", FulfillmentMode.SUPPLIER_DROPSHIP, "sup-1", "SKU-1", 8000L);
            var mixedOrder = new TradeOrder("ord-mix", 0, "buyer-f1", merchantId, "WHOLESALE",
                    List.of(warehouseLine, dropshipLine), 40000L, 0L, 40000L,
                    new Delivery(DeliveryMethod.SHIP, "买家", "13800000001", "杭州市测试路1号", "", "", "", ""),
                    "payee-f1", "ACTIVE", "PAID", Map.of(), Map.of(), RefundBudget.empty(),
                    FIXED_NOW.minusSeconds(600), FIXED_NOW.plusSeconds(3600), SellerType.SELF_OPERATED.name());
            // 2) 自提单指定了自提点且传默认占位地址 "默认仓 · 自提区" -> 自动替换为 "自提点名 · 地址"
            var pickupOrder = new TradeOrder("ord-pick", 0, "buyer-f1", merchantId, "WHOLESALE",
                    List.of(warehouseLine), 20000L, 0L, 20000L,
                    new Delivery(DeliveryMethod.PICKUP, "买家", "13800000001", "拱墅区测试路10号",
                            "pp-1", "城北自提点", "0571-8888", "09:00-18:00"),
                    "payee-f1", "ACTIVE", "PAID", Map.of(), Map.of(), RefundBudget.empty(),
                    FIXED_NOW.minusSeconds(600), FIXED_NOW.plusSeconds(3600), SellerType.SELF_OPERATED.name());
            memory.transact(tx -> {
                tx.save(mixedOrder, -1);
                tx.save(pickupOrder, -1);
                return null;
            });

            BusinessException mixedRejected = assertThrows(BusinessException.class, () -> fulfill.ship(
                    seller, "key-mix-1",
                    new ScalarRequests.Ship("ord-mix", Map.of("line-wh", 1, "line-ds", 1),
                            "顺丰速运", "SF1001", "", null)));
            assertEquals("MIXED_FULFILLMENT_OWNER_IN_SHIPMENT", mixedRejected.code());

            // 快递发货自动推断承运商编码
            Shipment shipped = fulfill.ship(seller, "key-ship-wh",
                    new ScalarRequests.Ship("ord-mix", Map.of("line-wh", 1), "顺丰速运", "SF1002", "", null));
            assertEquals(ShipmentState.SHIPPED, shipped.stateEnum());
            assertEquals("SF", shipped.carrierCode());

            // 自提过期时间早于当前时刻 -> 拒绝 INVALID_PICKUP_EXPIRY
            BusinessException expiredPickup = assertThrows(BusinessException.class, () -> fulfill.ship(
                    seller, "key-pick-exp",
                    new ScalarRequests.Ship("ord-pick", Map.of("line-wh", 1), "", "", "默认仓 · 自提区",
                            FIXED_NOW.minusSeconds(1))));
            assertEquals("INVALID_PICKUP_EXPIRY", expiredPickup.code());

            // 自提占位地址自动拼接自提点名称并生成取货码哈希
            Shipment ready = fulfill.ship(seller, "key-pick-ok",
                    new ScalarRequests.Ship("ord-pick", Map.of("line-wh", 1), "", "", "默认仓 · 自提区",
                            FIXED_NOW.plusSeconds(3600)));
            assertEquals(ShipmentState.READY, ready.stateEnum());
            assertEquals("城北自提点 · 拱墅区测试路10号", ready.pickupLocation());
            assertFalse(ready.pickupHash().isBlank());
        }
    }

    @Test
    void attributeHistoricalRefundPreservesLockOrderAndClaimsSupportingEvidence() {
        var codec = new RecordJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);
        var lockOrder = new ArrayList<String>();

        try (var memory = new MemoryUnitOfWork()) {
            UnitOfWork instrumented = recordingLockUnitOfWork(memory, lockOrder);
            var support = new CaseSupport(instrumented, codec, security, clock, Settings.local());
            var fulfill = new FulfillmentCases(support, TransactionalShipmentRecordingRepository::new);
            Actor supportActor = new Actor("support-f1");
            String merchantId = "mch-f1";
            String buyerId = "buyer-f1";
            seedActorsAndRoles(memory, buyerId, "seller-f1", supportActor.userId(), merchantId);

            OrderLine line = new OrderLine("line-h1", "lst-h1", "stk-h1", 0L, "历史货", 2, 20000L,
                    "TIER_1", "{}", "", FulfillmentMode.COMPANY_WAREHOUSE, "", "", 0L);
            var budget = new RefundBudget(Map.of(), Map.of("line-h1", 1), Map.of(), Map.of("line-h1", 10000L),
                    0L, 0L, Map.of(), Map.of("line-h1", 1), Map.of());
            var order = new TradeOrder("ord-h1", 0, buyerId, merchantId, "WHOLESALE", List.of(line),
                    20000L, 0L, 20000L,
                    new Delivery(DeliveryMethod.SHIP, "买家", "13800000001", "杭州市测试路1号", "", "", "", ""),
                    "payee-f1", "ACTIVE", "PAID", Map.of("line-h1", 2), Map.of(), budget,
                    FIXED_NOW.minusSeconds(600), FIXED_NOW.plusSeconds(3600), SellerType.SELF_OPERATED.name());
            var shipment = new Shipment("shp-h1", 0, buyerId, merchantId, "ord-h1", DeliveryMethod.SHIP,
                    Map.of("line-h1", 2), Map.of(), "顺丰", "SF-H1", "", null, "", "SHIPPED",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL", "SF", "", 0, "", "",
                    Map.of(), Set.of());
            // unordered 包含 shp-h1 -> possible 含 shp-h1 但 proven 为空 -> 必须提交独立举证材料
            var fact = new AfterSalesCase.ParcelRefundFact(
                    FIXED_NOW, Map.of("line-h1", 1), Map.of("line-h1", Set.of("shp-h1")), Set.of("shp-h1"), Map.of());
            var afterCase = new AfterSalesCase("as-h1", 0, buyerId, merchantId, "ord-h1",
                    AfterSalesType.REFUND_ONLY.name(),
                    new RefundBudget.Allocation(Map.of("line-h1", 1), Map.of("line-h1", 10000L), 0L),
                    "在途退款", List.of("ev-0"), AfterSalesState.REFUNDED.name(), "已退", "", "",
                    FIXED_NOW.minusSeconds(300), FIXED_NOW.plusSeconds(3600), List.of(), null, false, fact,
                    Map.of(), Map.of());
            var refund = new RefundOrder("refund_as-h1", 0, buyerId, merchantId, "ord-h1", "pay_ord-h1",
                    "as-h1", 10000L, "SUCCEEDED", "ext-h1", FIXED_NOW, "req", "app",
                    FIXED_NOW, FIXED_NOW, "WECHAT", "SUCCESS");
            var evReceipt = new Evidence("ev-rcpt", 0, supportActor.userId(), "image/png", "a".repeat(64),
                    100L, "blob-rcpt", "AFTERSALES", FIXED_NOW);
            var evCarrier = new Evidence("ev-carr", 0, supportActor.userId(), "image/png", "b".repeat(64),
                    100L, "blob-carr", "AFTERSALES", FIXED_NOW);
            memory.transact(tx -> {
                tx.save(order, -1);
                tx.save(shipment, -1);
                tx.save(afterCase, -1);
                tx.save(refund, -1);
                tx.save(evReceipt, -1);
                tx.save(evCarrier, -1);
                return null;
            });

            // 缺少举证材料 -> 拒绝 HISTORICAL_REFUND_EVIDENCE_REQUIRED
            BusinessException missingEv = assertThrows(BusinessException.class,
                    () -> fulfill.attributeHistoricalRefund(supportActor, "key-h-no-ev",
                            new ScalarRequests.AttributeHistoricalRefund("shp-h1", "line-h1", 1, "补录",
                                    "as-h1", null, null)));
            assertEquals("HISTORICAL_REFUND_EVIDENCE_REQUIRED", missingEv.code());

            // 携带有效双证 -> 严格按 TradeOrder -> Shipment -> AfterSalesCase 顺序加锁并落盘审计
            lockOrder.clear();
            Shipment updated = fulfill.attributeHistoricalRefund(supportActor, "key-h-ok",
                    new ScalarRequests.AttributeHistoricalRefund("shp-h1", "line-h1", 1, "核对渠道回单与物流底单",
                            "as-h1", "ev-rcpt", "ev-carr"));
            assertEquals(Map.of("line-h1", 1), updated.inTransitRefunded());
            assertEquals(List.of("TradeOrder:ord-h1", "Shipment:shp-h1", "AfterSalesCase:as-h1"), lockOrder);
            List<ReviewRecord> reviews = memory.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all()));
            assertEquals(1, reviews.size());
            assertEquals("HISTORICAL_REFUND_ATTRIBUTED", reviews.get(0).decision());
            assertTrue(reviews.get(0).snapshotJson().contains("\"refundReceiptEvidenceId\":\"ev-rcpt\""));
            assertTrue(reviews.get(0).snapshotJson().contains("\"carrierEvidenceId\":\"ev-carr\""));
        }
    }

    private static void seedActorsAndRoles(
            MemoryUnitOfWork memory, String buyerId, String sellerId, String supportId, String merchantId) {
        memory.transact(tx -> {
            tx.save(new UserAccount(buyerId, 0, "buyer_f1", "h", "", Set.of(), true), -1);
            tx.save(new UserAccount(sellerId, 0, "seller_f1", "h", "", Set.of(), true), -1);
            tx.save(new UserAccount(supportId, 0, "support_f1", "h", "", Set.of(), true), -1);
            tx.save(new Merchant(merchantId, 0, sellerId, "履约测试商户", "QUAL-F1",
                    Set.of("GENERAL"), Map.of(), "ACTIVE", "", "payee-f1", true, SellerType.SELF_OPERATED), -1);
            tx.save(new RoleDefinition("role-mch-f", 0, "MERCHANT", merchantId, "MCH_SHIP", "商家发货",
                    Set.of(PermissionCatalog.MERCHANT_ORDER_SHIP), true), -1);
            tx.save(new RoleDefinition("role-plat-f", 0, "PLATFORM", "", "PLAT_AS", "平台售后",
                    Set.of(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE), true), -1);
            tx.save(new RoleBinding("rb-seller-f", 0, sellerId, "MERCHANT", merchantId, "role-mch-f", true), -1);
            tx.save(new RoleBinding("rb-sup-f", 0, supportId, "PLATFORM", "", "role-plat-f", true), -1);
            return null;
        });
    }

    private static UnitOfWork recordingLockUnitOfWork(UnitOfWork delegate, List<String> lockOrder) {
        return new UnitOfWork() {
            @Override
            public <T> T transact(Function<Repository, T> work) {
                return delegate.transact(tx -> work.apply(recordingLockRepository(tx, lockOrder)));
            }

            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return delegate.readOnly(work);
            }
        };
    }

    private static Repository recordingLockRepository(Repository delegate, List<String> lockOrder) {
        return (Repository) Proxy.newProxyInstance(
                Repository.class.getClassLoader(),
                new Class<?>[]{Repository.class},
                (proxy, method, args) -> {
                    String name = method.getName();
                    if (("getForUpdate".equals(name) || "findForUpdate".equals(name))
                            && args != null && args.length == 2 && args[0] instanceof Class<?> type) {
                        lockOrder.add(type.getSimpleName() + ":" + args[1]);
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }
}
