package com.yifulu.market.verification;

import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.PlatformMaintenanceCases;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.cases.SupplierCases;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.delivery;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 强类型路由与用例视图切片（B4a）特征测试：
 * 锁定 ReadPage 游标 null 键语义、/api/health 银行专户有无裁剪、
 * /api/suppliers/{id}/api-key、/api/admin/pii-encryption-status 派生字段及提货码查询行为。
 */
class TypedRouteAndCaseViewCharacterizationTest {

    @Test
    void readPageHttpProjectionPreservesNullAndNonNullNextCursorKeys() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            var response = api.get("/api/catalog");
            assertEquals(200, response.status());
            var body = (Map<?, ?>) f.json.parse(response.bodyText());
            var data = assertInstanceOf(Map.class, body.get("data"));
            assertEquals(Set.of("items", "nextCursor"), data.keySet());
            assertTrue(data.containsKey("nextCursor"));
            assertNull(data.get("nextCursor"));

            var sellerSession = f.identity.register("b4a_query_page_user", "StrongPass!12345");
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), sellerSession.userId(), Set.of("CATALOG")));
            var queryResp = api.get("/api/query",
                    Map.of("view", "listings", "scope", "merchant", "merchantId", f.merchant.id()),
                    sellerSession.token());
            assertEquals(200, queryResp.status());
            var queryBody = (Map<?, ?>) f.json.parse(queryResp.bodyText());
            var queryData = assertInstanceOf(Map.class, queryBody.get("data"));
            assertEquals(Set.of("items", "nextCursor"), queryData.keySet());
            assertTrue(queryData.containsKey("nextCursor"));
            assertNull(queryData.get("nextCursor"));
        }
    }

    @Test
    void healthBankPayeeDisclosureMatchesTypedRecordAndIsAbsentWhenDisabled() {
        var disabledSettings = new Settings(false, Settings.local().categories(), false, true, "", "",
                Duration.ofMinutes(30), Duration.ofMinutes(5), Duration.ofDays(7),
                Duration.ofHours(72), Duration.ofHours(24));
        assertNull(disabledSettings.bankPayeeDisclosure());
        try (var f = new MarketTestWorld(new MemoryUnitOfWork(), disabledSettings)) {
            var api = MockMvcApiDriver.of(f);
            var res = api.get("/api/health");
            assertEquals(200, res.status());
            var body = (Map<?, ?>) f.json.parse(res.bodyText());
            var data = assertInstanceOf(Map.class, body.get("data"));
            assertEquals(Boolean.FALSE, data.get("bankTransfer"));
            assertFalse(data.containsKey("bankPayee"), "bankPayee must be physically absent when disabled");
        }

        var liveSettings = new Settings(true, Settings.local().categories(), true, false, "FIN-B4A", "CAT-B4A",
                Duration.ofMinutes(30), Duration.ofMinutes(5), Duration.ofDays(7),
                Duration.ofHours(72), Duration.ofHours(24),
                Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE),
                Set.of(SellerType.SELF_OPERATED, SellerType.MERCHANT), false,
                "浙江易富路自营有限公司", "招行杭州萧山支行", "571988880099");
        Settings.BankPayeeDisclosure disclosure = liveSettings.bankPayeeDisclosure();
        assertNotNull(disclosure);
        assertEquals("浙江易富路自营有限公司", disclosure.accountName());
        assertEquals("招行杭州萧山支行", disclosure.bankBranch());
        assertEquals("571988880099", disclosure.accountNo());
        assertFalse(disclosure.simulated());

        try (var f = new MarketTestWorld(new MemoryUnitOfWork(), liveSettings)) {
            var api = MockMvcApiDriver.of(f);
            var res = api.get("/api/health");
            assertEquals(200, res.status());
            var body = (Map<?, ?>) f.json.parse(res.bodyText());
            var data = assertInstanceOf(Map.class, body.get("data"));
            assertEquals(Boolean.TRUE, data.get("bankTransfer"));
            var bankPayee = assertInstanceOf(Map.class, data.get("bankPayee"));
            assertEquals(Set.of("accountName", "bankBranch", "accountNo", "simulated"), bankPayee.keySet());
            assertEquals("浙江易富路自营有限公司", bankPayee.get("accountName"));
            assertEquals("招行杭州萧山支行", bankPayee.get("bankBranch"));
            assertEquals("571988880099", bankPayee.get("accountNo"));
            assertEquals(Boolean.FALSE, bankPayee.get("simulated"));
        }
    }

    @Test
    void supplierRotateApiKeyAndPiiStatusViewsPreserveExactJsonContracts() {
        var fullyEncrypted = PlatformMaintenanceCases.PiiEncryptionStatusView.from(
                new UnitOfWork.PiiEncryptionStatus(4, 0L, 0L, "k2", false));
        assertTrue(fullyEncrypted.fullyEncrypted());
        assertEquals(4, fullyEncrypted.sensitiveTypeCount());
        assertEquals("k2", fullyEncrypted.activeKeyId());

        var partiallyEncrypted = PlatformMaintenanceCases.PiiEncryptionStatusView.from(
                new UnitOfWork.PiiEncryptionStatus(4, 2L, 1L, "k2", true));
        assertFalse(partiallyEncrypted.fullyEncrypted());
        assertTrue(partiallyEncrypted.allowPlaintextRead());

        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            var ownerSession = f.identity.register("b4a_sup_owner", "StrongPass!12345");
            var staffRole = f.authorization.create(SELLER, f.key(),
                    new RoleCreateRequestDTO("MERCHANT", f.merchant.id(), "B4A_STAFF_MGR", "供应商密钥管理",
                            Set.of(PermissionCatalog.MERCHANT_STAFF_MANAGE)));
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChangeRequestDTO(ownerSession.userId(), staffRole.id(), "MERCHANT", f.merchant.id(),
                            true));
            var supplier = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "强类型代发厂", "王厂", "13900001111", ""));

            SupplierCases.SupplierApiKeyView direct = f.suppliers.rotateApiKey(SELLER, supplier.id());
            assertEquals(supplier.id(), direct.supplierId());
            assertTrue(direct.apiKey().startsWith("supk_"));
            assertTrue(direct.apiKey().startsWith(direct.apiKeyPrefix()));

            var httpRes = api.post("/api/suppliers/" + supplier.id() + "/api-key", ownerSession.token(), "");
            assertEquals(200, httpRes.status());
            var body = (Map<?, ?>) f.json.parse(httpRes.bodyText());
            var data = assertInstanceOf(Map.class, body.get("data"));
            assertEquals(Set.of("supplierId", "apiKeyPrefix", "apiKey"), data.keySet());
            assertEquals(supplier.id(), data.get("supplierId"));
            String apiKey = assertInstanceOf(String.class, data.get("apiKey"));
            String prefix = assertInstanceOf(String.class, data.get("apiKeyPrefix"));
            assertTrue(apiKey.startsWith("supk_"));
            assertTrue(apiKey.startsWith(prefix));
        }
    }

    @Test
    void pickupLookupPreservesResponseShapeInvalidCodeAndExpirySemantics() {
        try (var f = new MarketTestWorld()) {
            String offerId = f.offer(1, 1, 5).id();
            var quote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offerId, 2, "")), delivery("PICKUP")));
            var order = f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(quote));
            f.paid(order);
            var shipment = f.fulfill.ship(SELLER, f.key(), new ShipRequestDTO(order.id(), Map.of(offerId, 2),
                    "", "", "萧山自提仓", f.time.instant().plusSeconds(600)));
            String code = f.fulfill.pickupCode(BUYER, shipment.id());

            FulfillmentCases.PickupLookupView lookedUp = f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), code);
            assertEquals(shipment.id(), lookedUp.shipmentId());
            assertEquals(order.id(), lookedUp.orderId());
            assertEquals(f.merchant.id(), lookedUp.merchantId());
            assertEquals("萧山自提仓", lookedUp.pickupLocation());
            assertEquals(shipment.pickupExpiresAt(), lookedUp.pickupExpiresAt());
            assertEquals(true, lookedUp.willCompleteOrder());
            assertEquals(1, lookedUp.lines().size());
            var line = lookedUp.lines().get(0);
            assertEquals(offerId, line.lineId());
            assertEquals(2, line.shipmentQty());
            assertEquals(2, line.orderedQty());
            assertEquals(0, line.receivedQty());
            var wirePayload = assertInstanceOf(Map.class, f.json.parse(f.json.encode(lookedUp)));
            assertEquals(Set.of("shipmentId", "orderId", "merchantId", "receiver", "phone",
                    "pickupLocation", "pickupExpiresAt", "lines", "willCompleteOrder"), wirePayload.keySet());
            var wireLines = assertInstanceOf(List.class, wirePayload.get("lines"));
            var wireLine = assertInstanceOf(Map.class, wireLines.get(0));
            assertEquals(Set.of("lineId", "title", "shipmentQty", "orderedQty", "receivedQty"), wireLine.keySet());

            BusinessException badFormat = assertThrows(BusinessException.class,
                    () -> f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), "not-8-digits"));
            assertEquals("INVALID_PICKUP_CODE", badFormat.code());

            String wrongCode = code.equals("00000000") ? "11111111" : "00000000";
            BusinessException mismatch = assertThrows(BusinessException.class,
                    () -> f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), wrongCode));
            assertEquals("INVALID_PICKUP_CODE", mismatch.code());

            f.time.add(601);
            BusinessException expired = assertThrows(BusinessException.class,
                    () -> f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), code));
            assertEquals("PICKUP_CODE_EXPIRED", expired.code());
        }
    }
}
