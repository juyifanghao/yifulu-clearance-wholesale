package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.identity.UserStatusChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.api.dto.trade.OrderExtendDeadlineRequestDTO;
import com.yifulu.market.api.dto.trade.OrderUpdateAddressRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.trigger.HttpStatusMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/** First-principles regression suite for P1 admin bugs #759, #760, and #769. */
class P1AdminIssues759To770Test {

    @Test
    @SuppressWarnings("unchecked")
    void issue759PureFinanceMasksDeliveryPiiInEnrichedAfterSalesMatchingOrdersView() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            var offer = f.offer(1, 1, 20);
            var order = f.order(offer.id(), 2);
            f.paid(order);
            var opened = f.refund(order, 1);
            assertNotNull(opened.id());

            var financeLogin = f.identity.register("pure_fin_759", "FinPass#2026");
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(financeLogin.userId(), Set.of("FINANCE")));

            var ordersResp = router.get("/api/query?view=orders&scope=platform", financeLogin.token());
            assertEquals(200, ordersResp.status());
            var orderItems = (List<Map<String, Object>>) ordersResp.dataMap(f.json).get("items");
            assertFalse(orderItems.isEmpty());
            var orderDelivery = (Map<String, Object>) orderItems.get(0).get("delivery");
            assertEquals("***", orderDelivery.get("receiver"));
            assertEquals("***", orderDelivery.get("address"));
            assertTrue(String.valueOf(orderDelivery.get("phone")).contains("****"));

            // Pure FINANCE reading enriched platform aftersales MUST mask _order.delivery identically
            var asResp = router.get("/api/query?view=aftersales&scope=platform&enrich=true", financeLogin.token());
            assertEquals(200, asResp.status());
            var asItems = (List<Map<String, Object>>) asResp.dataMap(f.json).get("items");
            assertFalse(asItems.isEmpty());
            var embeddedOrder = (Map<String, Object>) asItems.get(0).get("_order");
            assertNotNull(embeddedOrder);
            var embeddedDelivery = (Map<String, Object>) embeddedOrder.get("delivery");
            assertEquals("***", embeddedDelivery.get("receiver"));
            assertEquals("***", embeddedDelivery.get("address"));
            assertTrue(String.valueOf(embeddedDelivery.get("phone")).contains("****"));

            // SUPPORT (holds platform.aftersales.decide) retains receiver & address while still masking phone
            var supportLogin = f.identity.register("pure_sup_759", "SupPass#2026");
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(supportLogin.userId(), Set.of("SUPPORT")));
            var supportAsResp = router.get("/api/query?view=aftersales&scope=platform&enrich=true",
                    supportLogin.token());
            assertEquals(200, supportAsResp.status());
            var supportItems = (List<Map<String, Object>>) supportAsResp.dataMap(f.json).get("items");
            var supportDelivery = (Map<String, Object>) ((Map<String, Object>) supportItems.get(0).get("_order"))
                    .get("delivery");
            assertNotEquals("***", supportDelivery.get("receiver"));
            assertNotEquals("***", supportDelivery.get("address"));
            assertTrue(String.valueOf(supportDelivery.get("phone")).contains("****"));
        }
    }

    @Test
    void issue760UpdateShippingAddressPreservesEncryptedPhoneWhenOmittedOrBlankAndRejectsMaskedPhone() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var supplier = f.suppliers.create(
                    SELLER,
                    f.key(),
                    new SupplierCreateRequestDTO(
                            f.merchant.id(), "华东代发仓760", "王调度", "13900139000", "仓库对接"));
            var img = f.proof(SELLER, "PRODUCT");
            var offer = f.listings.wholesale(
                    SELLER,
                    f.key(),
                    new Commands.WholesaleCreate(
                            f.merchant.id(),
                            "spu-760",
                            "sku-760",
                            "代发测试商品760",
                            "GENERAL",
                            "件",
                            1,
                            1,
                            List.of(new WholesaleOffer.Tier(1, 3000)),
                            "",
                            Set.of(DeliveryMethod.SHIP),
                            0,
                            "代发说明",
                            List.of(img.id()),
                            20,
                            Map.of("规格", "标准"),
                            FulfillmentMode.SUPPLIER_DROPSHIP,
                            supplier.id(),
                            "SUP-760",
                            1800L));
            f.listings.reviewListing(
                    REVIEWER, f.key(), new ListingReviewRequestDTO(offer.id(), offer.version(), true, "通过"));

            Delivery shipDelivery = new Delivery(DeliveryMethod.SHIP, "张采购", "13612345678", "上海市浦东新区旧地址1号");
            var quote = f.checkout.preview(
                    BUYER, new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")), shipDelivery));
            var order = f.checkout.place(
                    BUYER,
                    f.key(),
                    new Commands.PlaceOrder(
                            List.of(new Commands.Selection(offer.id(), 2, "")),
                            shipDelivery,
                            null,
                            false,
                            quote.totalCents(),
                            quote.id(),
                            null,
                            null,
                            true));
            f.paid(order);

            // 1) Omitting phone (null) keeps stored 13612345678 intact across order and pending dispatch
            var updatedNullPhone = f.checkout.updateShippingAddress(
                    ADMIN,
                    f.key(),
                    new OrderUpdateAddressRequestDTO(
                            order.id(), "张采购(更正)", null, "上海市浦东新区张江路88号", "修正街道门牌"));
            assertEquals("13612345678", updatedNullPhone.delivery().phone());
            assertEquals("张采购(更正)", updatedNullPhone.delivery().receiver());
            assertEquals("上海市浦东新区张江路88号", updatedNullPhone.delivery().address());

            var dispatches = f.db.readOnly(tx -> tx.query(
                    FulfillmentDispatch.class,
                    new Repository.Query(null, f.merchant.id(), null, null, 50))
                    .stream()
                    .filter(d -> d.orderId().equals(order.id()))
                    .toList());
            assertEquals(1, dispatches.size());
            assertEquals("13612345678", dispatches.get(0).phone());
            assertEquals("上海市浦东新区张江路88号", dispatches.get(0).address());

            // 2) Blank phone also preserves stored phone
            var updatedBlankPhone = f.checkout.updateShippingAddress(
                    ADMIN,
                    f.key(),
                    new OrderUpdateAddressRequestDTO(order.id(), "李收货", "   ", "上海市静安区新仓库2号", null));
            assertEquals("13612345678", updatedBlankPhone.delivery().phone());
            assertEquals("李收货", updatedBlankPhone.delivery().receiver());

            // 3) Explicitly submitting masked phone string containing '*' MUST be rejected with INVALID_PHONE
            var maskedEx = assertThrows(
                    BusinessException.class,
                    () -> f.checkout.updateShippingAddress(
                            ADMIN,
                            f.key(),
                            new OrderUpdateAddressRequestDTO(
                                    order.id(), "李收货", "136****5678", "上海市静安区新仓库3号", null)));
            assertEquals(CommonErrorCode.INVALID_PHONE.code(), maskedEx.code());

            // 4) Explicitly providing a valid new 11-digit phone updates both order and dispatch
            var updatedNewPhone = f.checkout.updateShippingAddress(
                    ADMIN,
                    f.key(),
                    new OrderUpdateAddressRequestDTO(
                            order.id(), "李收货", "13899990000", "上海市静安区新仓库4号", "更新手机号"));
            assertEquals("13899990000", updatedNewPhone.delivery().phone());
            TradeOrder persisted = f.db.readOnly(tx -> tx.get(TradeOrder.class, order.id()));
            assertEquals("13899990000", persisted.delivery().phone());
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void issue769TargetAccountDisabledReturns422Not403AndMerchantsEnrichOwnerMeta() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            assertEquals(422, HttpStatusMapper.httpStatus(IdentityErrorCode.TARGET_ACCOUNT_DISABLED.code()));
            assertEquals(403, HttpStatusMapper.httpStatus(CommonErrorCode.ACCOUNT_DISABLED.code()));

            var adminLogin = f.identity.register("admin_769", "AdminPass#2026");
            f.authorization.bind(
                    ADMIN,
                    f.key(),
                    new RoleBindingChangeRequestDTO(adminLogin.userId(), Role.ADMIN.code(), "PLATFORM", "", true));

            var sellerLogin = f.identity.register("seller_769", "SellerPass#2026");
            var sellerActor = new Actor(sellerLogin.userId());
            var sellerMerchant = f.merchantCases.apply(
                    sellerActor,
                    f.key(),
                    new MerchantApplyRequestDTO(
                            "七六九自营商行", f.proof(sellerActor, "QUALIFICATION").id(), Set.of("GENERAL")));
            sellerMerchant = f.merchantCases.reviewMerchant(
                    REVIEWER,
                    f.key(),
                    new Commands.MerchantReview(sellerMerchant.id(), true, "通过", "payee-769", "SELF_OPERATED"));

            var targetLogin = f.identity.register("target_disabled_769", "TargetPass#2026");
            var deletedLogin = f.identity.register("target_deleted_769", "DeletedPass#2026");

            // Disable target and self-delete deletedLogin
            f.identity.changeStatus(
                    ADMIN, f.key(), new UserStatusChangeRequestDTO(targetLogin.userId(), false, "违规停用"));
            f.identity.deleteAccount(
                    new Actor(deletedLogin.userId()), f.key(), new AccountDeleteRequestDTO("DELETE"));

            // 1) POST /api/auth/admin/reset-password on disabled target -> 422 TARGET_ACCOUNT_DISABLED
            var resetResp = router.post(
                    "/api/auth/admin/reset-password",
                    adminLogin.token(),
                    f.json.encode(Map.of(
                            "userId", targetLogin.userId(),
                            "newPassword", "NewStrongPass#2026",
                            "reason", "核查重置")));
            assertEquals(422, resetResp.status());
            assertEquals(IdentityErrorCode.TARGET_ACCOUNT_DISABLED.code(), resetResp.code(f.json));

            // 2) POST /api/commands/platform.roles on disabled target -> 422 TARGET_ACCOUNT_DISABLED
            var grantResp = router.command(
                    "platform.roles",
                    adminLogin.token(),
                    f.key(),
                    new RoleChangeRequestDTO(targetLogin.userId(), Set.of("SUPPORT")));
            assertEquals(422, grantResp.status());
            assertEquals(IdentityErrorCode.TARGET_ACCOUNT_DISABLED.code(), grantResp.code(f.json));

            // 3) POST /api/commands/platform.userStatus on deleted target -> 422 TARGET_ACCOUNT_DISABLED
            var statusDeletedResp = router.command(
                    "platform.userStatus",
                    adminLogin.token(),
                    f.key(),
                    new UserStatusChangeRequestDTO(deletedLogin.userId(), true, "尝试启用已注销账号"));
            assertEquals(422, statusDeletedResp.status());
            assertEquals(IdentityErrorCode.TARGET_ACCOUNT_DISABLED.code(), statusDeletedResp.code(f.json));

            // 4) POST /api/commands/role.binding on disabled target -> 422 TARGET_ACCOUNT_DISABLED
            var bindResp = router.command(
                    "role.binding",
                    adminLogin.token(),
                    f.key(),
                    new RoleBindingChangeRequestDTO(targetLogin.userId(), Role.SUPPORT.code(), "PLATFORM", "", true));
            assertEquals(422, bindResp.status());
            assertEquals(IdentityErrorCode.TARGET_ACCOUNT_DISABLED.code(), bindResp.code(f.json));

            // 5) POST /api/commands/merchant.member on disabled target -> 422 TARGET_ACCOUNT_DISABLED
            var memberResp = router.command(
                    "merchant.member",
                    sellerLogin.token(),
                    f.key(),
                    new MemberChangeRequestDTO(sellerMerchant.id(), targetLogin.userId(), Set.of("CATALOG")));
            assertEquals(422, memberResp.status());
            assertEquals(IdentityErrorCode.TARGET_ACCOUNT_DISABLED.code(), memberResp.code(f.json));

            // 6) POST /api/commands/supplier.setMembers on disabled target -> 422 TARGET_ACCOUNT_DISABLED
            var supplier = f.suppliers.create(
                    sellerActor,
                    f.key(),
                    new SupplierCreateRequestDTO(
                            sellerMerchant.id(), "合作厂769", "周厂长", "13900139001", "代发"));
            var supplierResp = router.command(
                    "supplier.setMembers",
                    sellerLogin.token(),
                    f.key(),
                    new SupplierMembersSetRequestDTO(supplier.id(), Set.of(targetLogin.userId())));
            assertEquals(422, supplierResp.status());
            assertEquals(IdentityErrorCode.TARGET_ACCOUNT_DISABLED.code(), supplierResp.code(f.json));

            // 7) Enriched merchants returns _ownerLogin & _ownerStatus, reflecting DISABLED after disable
            String merchantId = sellerMerchant.id();
            var merchantsBefore = router.get("/api/query?view=merchants&scope=platform&enrich=true",
                    adminLogin.token());
            assertEquals(200, merchantsBefore.status());
            var beforeItems = (List<Map<String, Object>>) merchantsBefore.dataMap(f.json).get("items");
            var sellerMerchantRow = beforeItems.stream()
                    .filter(m -> merchantId.equals(m.get("id")))
                    .findFirst()
                    .orElseThrow();
            assertEquals("seller_769", sellerMerchantRow.get("_ownerLogin"));
            assertEquals("ACTIVE", sellerMerchantRow.get("_ownerStatus"));

            f.identity.changeStatus(
                    ADMIN, f.key(), new UserStatusChangeRequestDTO(sellerLogin.userId(), false, "停用店主测试"));
            var merchantsAfter = router.get("/api/query?view=merchants&scope=platform&enrich=true", adminLogin.token());
            assertEquals(200, merchantsAfter.status());
            var afterItems = (List<Map<String, Object>>) merchantsAfter.dataMap(f.json).get("items");
            var disabledMerchantRow = afterItems.stream()
                    .filter(m -> merchantId.equals(m.get("id")))
                    .findFirst()
                    .orElseThrow();
            assertEquals("seller_769", disabledMerchantRow.get("_ownerLogin"));
            assertEquals("DISABLED", disabledMerchantRow.get("_ownerStatus"));

            // Control: disabled actor itself still gets 403 ACCOUNT_DISABLED
            var selfDisabledResp = router.get(
                    "/api/query?view=orders&scope=merchant&merchantId=" + merchantId, sellerLogin.token());
            assertEquals(403, selfDisabledResp.status());
            assertEquals(CommonErrorCode.ACCOUNT_DISABLED.code(), selfDisabledResp.code(f.json));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void orderUpdateShippingAddressAndExtendDeadlineMaskPhoneForPlatformStaff() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);

            var adminLogin = f.identity.register("admin_mask_p1", "AdminPass#2026");
            f.authorization.bind(
                    ADMIN,
                    f.key(),
                    new RoleBindingChangeRequestDTO(adminLogin.userId(), Role.ADMIN.code(), "PLATFORM", "", true));

            var financeLogin = f.identity.register("fin_mask_p1", "FinPass#2026");
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(financeLogin.userId(), Set.of("FINANCE")));

            var sellerLogin = f.identity.register("seller_mask_p1", "SellerPass#2026");
            var sellerActor = new Actor(sellerLogin.userId());
            var merchant = f.merchantCases.apply(
                    sellerActor,
                    f.key(),
                    new MerchantApplyRequestDTO(
                            "脱敏验证商行", f.proof(sellerActor, "QUALIFICATION").id(), Set.of("GENERAL")));
            merchant = f.merchantCases.reviewMerchant(
                    REVIEWER, f.key(),
                    new Commands.MerchantReview(merchant.id(), true, "通过", "payee-mask-p1", "SELF_OPERATED"));

            var offer = f.listings.wholesale(
                    sellerActor,
                    f.key(),
                    new Commands.WholesaleCreate(
                            merchant.id(),
                            "spu-mask-p1",
                            "sku-mask-p1",
                            "收货手机脱敏测试品",
                            "GENERAL",
                            "件",
                            1,
                            1,
                            List.of(new WholesaleOffer.Tier(1, 2000)),
                            "",
                            Set.of(DeliveryMethod.SHIP),
                            0,
                            "测试说明",
                            List.of(f.proof(sellerActor, "PRODUCT").id()),
                            20,
                            Map.of("规格", "标准"),
                            FulfillmentMode.COMPANY_WAREHOUSE,
                            null,
                            null,
                            null));
            f.listings.reviewListing(
                    REVIEWER, f.key(), new ListingReviewRequestDTO(offer.id(), offer.version(), true, "通过"));

            var buyerLogin = f.identity.register("buyer_mask_p1", "BuyerPass#2026");
            var buyerActor = new Actor(buyerLogin.userId());
            Delivery shipDelivery = new Delivery(DeliveryMethod.SHIP, "张采购", "13800138801", "上海市浦东新区旧地址1号");
            var quote = f.checkout.preview(
                    buyerActor, new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")), shipDelivery));
            var order = f.checkout.place(
                    buyerActor,
                    f.key(),
                    new Commands.PlaceOrder(
                            List.of(new Commands.Selection(offer.id(), 2, "")),
                            shipDelivery,
                            null,
                            false,
                            quote.totalCents(),
                            quote.id(),
                            null,
                            null,
                            true));

            // 1) Buyer (owner, unpaid) receives own unmasked phone from order.updateShippingAddress
            var buyerUpdateResp = router.command(
                    "order.updateShippingAddress",
                    buyerLogin.token(),
                    f.key(),
                    new OrderUpdateAddressRequestDTO(
                            order.id(), "张采购", "13811112222", "上海市浦东新区买家改址2号", "买家自助修改"));
            assertEquals(200, buyerUpdateResp.status(), buyerUpdateResp::bodyText);
            var buyerDelivery = (Map<String, Object>) buyerUpdateResp.dataMap(f.json).get("delivery");
            assertEquals("13811112222", buyerDelivery.get("phone"));

            // 2) Platform ADMIN gets masked phone from order.extendPaymentDeadline
            var adminExtendResp = router.command(
                    "order.extendPaymentDeadline",
                    adminLogin.token(),
                    f.key(),
                    new OrderExtendDeadlineRequestDTO(order.id(), 12, "等待审批"));
            assertEquals(200, adminExtendResp.status(), adminExtendResp::bodyText);
            var extendDelivery = (Map<String, Object>) adminExtendResp.dataMap(f.json).get("delivery");
            assertEquals("138****2222", extendDelivery.get("phone"));
            assertFalse(adminExtendResp.bodyText().contains("13811112222"));

            // 3) Platform ADMIN gets masked phone (keeps receiver/address) from order.updateShippingAddress
            var adminUpdateResp = router.command(
                    "order.updateShippingAddress",
                    adminLogin.token(),
                    f.key(),
                    new OrderUpdateAddressRequestDTO(
                            order.id(), "李收货", "13899990000", "上海市静安区运营改址3号", "客服代改"));
            assertEquals(200, adminUpdateResp.status(), adminUpdateResp::bodyText);
            var adminDelivery = (Map<String, Object>) adminUpdateResp.dataMap(f.json).get("delivery");
            assertEquals("138****0000", adminDelivery.get("phone"));
            assertEquals("李收货", adminDelivery.get("receiver"));
            assertEquals("上海市静安区运营改址3号", adminDelivery.get("address"));
            assertFalse(adminUpdateResp.bodyText().contains("13899990000"));
            TradeOrder persisted = f.db.readOnly(tx -> tx.get(TradeOrder.class, order.id()));
            assertEquals("13899990000", persisted.delivery().phone());

            // 4) Platform FINANCE (payment verify only, no order.read) masks receiver/phone/address
            var financeUpdateResp = router.command(
                    "order.updateShippingAddress",
                    financeLogin.token(),
                    f.key(),
                    new OrderUpdateAddressRequestDTO(
                            order.id(), "李收货", null, "上海市静安区财务改址4号", "财务核对"));
            assertEquals(200, financeUpdateResp.status(), financeUpdateResp::bodyText);
            var financeDelivery = (Map<String, Object>) financeUpdateResp.dataMap(f.json).get("delivery");
            assertEquals("138****0000", financeDelivery.get("phone"));
            assertEquals("***", financeDelivery.get("receiver"));
            assertEquals("***", financeDelivery.get("address"));
            assertFalse(financeUpdateResp.bodyText().contains("13899990000"));

            // 5) Merchant owner (has order read/ship) still receives unmasked phone
            var merchantUpdateResp = router.command(
                    "order.updateShippingAddress",
                    sellerLogin.token(),
                    f.key(),
                    new OrderUpdateAddressRequestDTO(
                            order.id(), "李收货", null, "上海市静安区商家改址5号", "商家发货前核实"));
            assertEquals(200, merchantUpdateResp.status(), merchantUpdateResp::bodyText);
            var merchantDelivery = (Map<String, Object>) merchantUpdateResp.dataMap(f.json).get("delivery");
            assertEquals("13899990000", merchantDelivery.get("phone"));
        }
    }
}
