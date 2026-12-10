package com.yifulu.market.cases;

import com.yifulu.market.cases.fulfillment.FulfillmentCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.Settings;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.fulfillment.PickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * P0-4 专项回归测试：
 * 验证自提核销码由 SecureRandom 随机生成并持久化密文 + SHA-256 哈希，彻底与 PICKUP_SECRET 解耦：
 * 1) 修改（轮换）或清空 PICKUP_SECRET 后，既有已备货自提单的买家查看取件码、门店按码 O(1) 点查与最终核销全部成功；
 * 2) 跨商家按码查询严格拒绝（INVALID_PICKUP_CODE），核销完成后取件码自动失效不可重复核销。
 */
class P04PickupSecretIndependenceTest {
    private static final Instant NOW = Instant.parse("2026-12-10T08:00:00Z");

    @Test
    void pickupCodeLookupAndHandoverSucceedAfterPickupSecretRotationOrClearing() {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(NOW, ZoneOffset.UTC);

        try (var uow = new MemoryUnitOfWork()) {
            String merchantA = "mch-p04-a";
            String merchantB = "mch-p04-b";
            Actor buyer = new Actor("buyer-p04");
            Actor sellerA = new Actor("seller-p04-a");
            Actor sellerB = new Actor("seller-p04-b");
            Actor operatorA = new Actor("op-p04-a");

            uow.transact(tx -> {
                for (Actor actor : List.of(buyer, sellerA, sellerB, operatorA)) {
                    tx.save(new UserAccount(actor.userId(), 0, actor.userId(), "hash", "", Set.of(), true), -1);
                }
                tx.save(new Merchant(merchantA, 0, sellerA.userId(), "自提商户A", "QUAL-A",
                        Set.of("GENERAL"), Map.of(), "ACTIVE", "", "payee-a", true, SellerType.MERCHANT), -1);
                tx.save(new Merchant(merchantB, 0, sellerB.userId(), "自提商户B", "QUAL-B",
                        Set.of("GENERAL"), Map.of(), "ACTIVE", "", "payee-b", true, SellerType.MERCHANT), -1);
                uow.userRoleStore().grant(operatorA.userId(), RoleScopeType.MERCHANT, merchantA,
                        Role.FULFILLMENT.code());
                tx.save(new InventoryItem("stk-p04", 0, merchantA, 20, 0, 2, true, 0), -1);
                var line = new OrderLine("line-1", "lst-p04", "stk-p04", 0, "清仓T恤", 2, 10_000L, "TEST", "{}",
                        "", FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
                var delivery = new Delivery(DeliveryMethod.PICKUP, "张买家", "13800138000", "义乌一区仓库",
                        "pp-p04", "一区自提点", "", "");
                tx.save(new TradeOrder("ord-p04", 0, buyer.userId(), merchantA, "WHOLESALE", List.of(line),
                        10_000L, 0L, 10_000L, delivery, "payee-a", "ACTIVE", "PAID",
                        Map.of(), Map.of(), RefundBudget.empty(),
                        NOW.minusSeconds(600), NOW.plusSeconds(3600), SellerType.MERCHANT.name()), -1);
                return null;
            });

            // 1) 使用旧 PICKUP_SECRET 实例备货生成自提包裹与随机 8 位取件码
            var oldSecurity = new SecurityAdapter("old-pickup-secret-before-rotation-0123456789abcdef");
            var oldSupport = new CaseSupport(uow, codec, oldSecurity, clock, Settings.local());
            var oldFulfillment = new FulfillmentCases(oldSupport, TransactionalShipmentRecordingRepository::new);

            Shipment prepared = oldFulfillment.ship(
                    operatorA,
                    "idem-p04-prepare",
                    new ShipRequestDTO("ord-p04", Map.of("line-1", 2), null, null,
                            "一区自提点 · 义乌一区仓库", NOW.plusSeconds(7200)));
            assertEquals(ShipmentState.READY.name(), prepared.state());
            assertTrue(prepared.pickupCode().matches("\\d{8}"));
            assertEquals(oldSecurity.hash(prepared.pickupCode()), prepared.pickupHash());
            String issuedCode = oldFulfillment.pickupCode(buyer, prepared.id());
            assertEquals(prepared.pickupCode(), issuedCode);

            // 2) 轮换为全新 PICKUP_SECRET 后，买家取件码与门店按码点查完全不受影响
            var rotatedSecurity = new SecurityAdapter("rotated-completely-different-secret-fedcba9876543210");
            var rotatedSupport = new CaseSupport(uow, codec, rotatedSecurity, clock, Settings.local());
            var rotatedFulfillment = new FulfillmentCases(rotatedSupport,
                    TransactionalShipmentRecordingRepository::new);

            assertEquals(issuedCode, rotatedFulfillment.pickupCode(buyer, prepared.id()));
            FulfillmentCases.PickupLookupView lookupAfterRotation = rotatedFulfillment.lookupPickupByCode(operatorA,
                    merchantA, issuedCode);
            assertEquals(prepared.id(), lookupAfterRotation.shipmentId());
            assertTrue(lookupAfterRotation.willCompleteOrder());

            // 跨商家使用相同合法取件码必须被拒绝（按 merchant_id + state + pickup_code_hash 隔离）
            BusinessException crossMerchant = assertThrows(
                    BusinessException.class,
                    () -> rotatedFulfillment.lookupPickupByCode(sellerB, merchantB, issuedCode));
            assertEquals("INVALID_PICKUP_CODE", crossMerchant.code());

            // 3) 彻底清空 PICKUP_SECRET（无参默认构造器 / 空字符串）后，依然可正常查看取件码并完成门店核销
            var clearedSecurity = new SecurityAdapter();
            var clearedSupport = new CaseSupport(uow, codec, clearedSecurity, clock, Settings.local());
            var clearedFulfillment = new FulfillmentCases(clearedSupport,
                    TransactionalShipmentRecordingRepository::new);

            assertEquals(issuedCode, clearedFulfillment.pickupCode(buyer, prepared.id()));
            assertEquals(prepared.id(),
                    clearedFulfillment.lookupPickupByCode(operatorA, merchantA, issuedCode).shipmentId());

            Shipment handedOver = clearedFulfillment.pickup(
                    operatorA, "idem-p04-handover", new PickupRequestDTO(prepared.id(), issuedCode));
            assertEquals(ShipmentState.RECEIVED.name(), handedOver.state());

            // 核销完成后取件码失效（state != READY），再次按码查询必须拒绝
            BusinessException reused = assertThrows(
                    BusinessException.class,
                    () -> clearedFulfillment.lookupPickupByCode(operatorA, merchantA, issuedCode));
            assertEquals("INVALID_PICKUP_CODE", reused.code());
            assertNotEquals(ShipmentState.READY.name(), handedOver.state());
        }
    }
}
