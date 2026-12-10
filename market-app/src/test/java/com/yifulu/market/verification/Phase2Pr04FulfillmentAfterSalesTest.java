package com.yifulu.market.verification;

import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.api.dto.aftersales.AfterSalesDisputeRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnInspectRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.CorrectTrackingRequestDTO;
import com.yifulu.market.api.dto.fulfillment.DispatchShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.PickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.WaybillIssueRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.cases.shared.Commands.*;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class Phase2Pr04FulfillmentAfterSalesTest {

    private static void assertBizError(String expectedCode, org.junit.jupiter.api.function.Executable executable) {
        BusinessException ex = assertThrows(BusinessException.class, executable);
        assertEquals(expectedCode, ex.code());
    }

    private static String issueToken(MarketTestWorld f, Actor actor) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(new Session(f.s.security.hash(token), 0, actor.userId(),
                    f.time.instant().plusSeconds(3600), false));
            return null;
        });
        return token;
    }

    @Test
    void activeAfterSalesBlocksExpressReceiptAndPostReceiptRefundOnlyPreservesUnshippedAndInTransitPools() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String buyerTok = issueToken(f, BUYER);

            var offer = f.offer(1, 1, 20);
            // 1. Express order with active REFUND_ONLY (held > 0) MUST reject shipment.receive!
            var ord1 = f.order(offer.id(), 4);
            f.paid(ord1);
            var sh1 = f.ship(ord1, 4);
            String line1 = ord1.lines().get(0).lineId();
            var asTransit = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ord1.id(), "REFUND_ONLY", Map.of(line1, 2), false, "途中少货2件",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            assertBizError("AFTERSALES_BLOCKS_RECEIPT",
                    () -> f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(sh1.id(), Map.of(line1, 4))));

            // Confirm the 2-unit in-transit refund -> receiving remaining 2 units marks Shipment as RECEIVED (not stuck PARTIALLY_RECEIVED)!
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asTransit.id(), true, "核实少2件"));
            var rfTransit = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asTransit.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rfTransit.id(), "RF-TR-04-1", rfTransit.amountCents()));
            var recSh1 = f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(sh1.id(), Map.of(line1, 2)));
            assertEquals("RECEIVED", recSh1.state());
            assertEquals("COMPLETED", f.get(TradeOrder.class, ord1.id()).state());

            // 2. Split dropship order (4 ordered, 2 shipped & received, 2 unshipped):
            //    Post-receipt REFUND_ONLY (refundPool="POST_RECEIPT") on received 2 units MUST NOT swallow 2 unshipped units!
            var sup = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "代发一厂", "张", "13900001111", ""));
            var supUser = f.identity.register("pr04_sup_1", "SafePass_123456!");
            f.suppliers.setMembers(SELLER, f.key(),
                    new SupplierMembersSetRequestDTO(sup.id(), Set.of(supUser.userId())));
            Actor supActor = new Actor(supUser.userId());
            var drop = f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-pr04-1", "sku-pr04-1", "代发易碎杯", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(f.proof(SELLER, "PRODUCT").id()), 20, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "SUP-1",
                    600L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(drop.id(), drop.version(), true, "ok"));

            var ord2 = f.order(drop.id(), 4);
            f.paid(ord2);
            String line2 = ord2.lines().get(0).lineId();
            var disp = (FulfillmentDispatch) f.query
                    .list(supActor, "dispatches", "supplier", null, null, null, "PENDING").items().get(0);
            var shB1 = f.fulfill.dispatchShip(supActor, f.key(),
                    new DispatchShipRequestDTO(disp.id(), Map.of(line2, 2), "顺丰", "SF", "SF-PR04-B1"));
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shB1.id(), Map.of(line2, 2)));

            // Omitting refundPool when both pre-receipt(2) and post-receipt(2) exist must fail closed!
            assertBizError("AFTERSALES_POOL_REQUIRED", () -> f.after.open(BUYER, f.key(),
                    new AfterSalesOpenRequestDTO(ord2.id(), "REFUND_ONLY", Map.of(line2, 2), false, "未指明池",
                            List.of(f.proof(BUYER, "AFTERSALES").id()))));

            var openPostRes = api.command("aftersales.open", buyerTok, f.key(),
                    Map.of(
                            "orderId", ord2.id(),
                            "type", "REFUND_ONLY",
                            "quantities", Map.of(line2, 2),
                            "includeFreight", false,
                            "reason", "首包2箱碎裂免寄回仅退款",
                            "evidenceIds", List.of(f.proof(BUYER, "AFTERSALES").id()),
                            "refundPool", "POST_RECEIPT"));
            assertEquals(200, openPostRes.status(), openPostRes.bodyText());
            String asPostId = (String) openPostRes.dataMap(f.json).get("id");

            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asPostId, true, "同意免寄回仅退首包"));
            var rfPost = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asPostId));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rfPost.id(), "RF-POST-04-2", rfPost.amountCents()));

            var midOrd2 = f.get(TradeOrder.class, ord2.id());
            assertEquals("ACTIVE", midOrd2.state());
            assertEquals(0, midOrd2.refundBudget().unshippedRefundedQty().getOrDefault(line2, 0));
            assertEquals("PARTIALLY_SHIPPED", f.get(FulfillmentDispatch.class, disp.id()).state());

            // Supplier can still ship the remaining 2 paid units and buyer can receive them to complete!
            var shB2 = f.fulfill.dispatchShip(supActor, f.key(),
                    new DispatchShipRequestDTO(disp.id(), Map.of(line2, 2), "顺丰", "SF", "SF-PR04-B2"));
            assertEquals("SHIPPED", f.get(FulfillmentDispatch.class, disp.id()).state());
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shB2.id(), Map.of(line2, 2)));
            assertEquals("COMPLETED", f.get(TradeOrder.class, ord2.id()).state());
        }
    }

    @Test
    void clearanceTakeAllPostReceiptRefundOnlyGrantsZeroRestockQuotaWhileReturnRefundAutoSuspendsListingOnRestock() {
        try (var f = new MarketTestWorld()) {
            // 1. TAKE_ALL lot: post-receipt REFUND_ONLY (goods kept by buyer) MUST grant 0 refundRestockQuota!
            var lot1 = f.lot("TAKE_ALL", 3);
            var ord1 = f.order(lot1.id(), 1);
            f.paid(ord1);
            var sh1 = f.ship(ord1, 1);
            String line1 = ord1.lines().get(0).lineId();
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(sh1.id(), Map.of(line1, 1)));

            var asKeep = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ord1.id(), "REFUND_ONLY", Map.of(line1, 1), false, "轻微磕碰协商留用仅退",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asKeep.id(), true, "同意不退货赔偿"));
            var rfKeep = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asKeep.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rfKeep.id(), "RF-LOT-KEEP", rfKeep.amountCents()));

            assertEquals(0, f.get(InventoryItem.class, lot1.id()).refundRestockQuota());
            assertBizError("CLEARANCE_CANNOT_REPLENISH", () -> f.inventory.stock(SELLER, f.key(),
                    new StockAdjustRequestDTO(lot1.id(), f.get(InventoryItem.class, lot1.id()).version(), 1,
                            "企图无货返架")));

            // 2. TAKE_ALL lot: RETURN_REFUND grants quota=1, and restocking PUBLISHED clearance lot auto-suspends Listing for re-inspection!
            var lot2 = f.lot("TAKE_ALL", 3);
            var ord2 = f.order(lot2.id(), 1);
            f.paid(ord2);
            var sh2 = f.ship(ord2, 1);
            String line2 = ord2.lines().get(0).lineId();
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(sh2.id(), Map.of(line2, 1)));

            var asRet = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ord2.id(), "RETURN_REFUND", Map.of(line2, 1), false, "退回整批设备",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asRet.id(), true, "同意退货"));
            f.after.returnGoods(BUYER, f.key(), new ReturnGoodsRequestDTO(asRet.id(), "德邦", "DB-LOT2-RET"));
            f.after.inspect(SELLER, f.key(), new ReturnInspectRequestDTO(asRet.id(), true, "收到退回设备"));
            var rfRet = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asRet.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rfRet.id(), "RF-LOT-RET", rfRet.amountCents()));

            var invBefore = f.get(InventoryItem.class, lot2.id());
            assertEquals(1, invBefore.refundRestockQuota());
            f.inventory.stock(SELLER, f.key(), new StockAdjustRequestDTO(lot2.id(), invBefore.version(), 1, "退货入库待复检"));
            assertEquals("SUSPENDED", f.get(Listing.class, lot2.id()).state());
        }
    }

    @Test
    void partialUnshippedRefundUpdatesSupplierDispatchAndWaybillIssueEnforcesActiveUnheldIdempotentGuard() {
        try (var f = new MarketTestWorld()) {
            var waybillCalls = new AtomicInteger();
            var cancelledWaybills = new ArrayList<String>();
            WaybillPort waybillPort = new WaybillPort() {
                @Override
                public String providerName() {
                    return "STUB";
                }

                @Override
                public boolean configured() {
                    return true;
                }

                @Override
                public WaybillResult create(WaybillRequest req) {
                    int n = waybillCalls.incrementAndGet();
                    return new WaybillResult("STUB", "wb_" + n, req.carrierCode(), "SF_WB_" + n, "PRINT_" + n);
                }

                @Override
                public void cancel(String waybillId, String reason) {
                    cancelledWaybills.add(waybillId);
                }
            };
            var logistics = new LogisticsQueryCases(f.s, null, waybillPort);
            var api = MockMvcApiDriver.builder(f).withLogistics(logistics).build();

            var sup = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "面单代发厂", "李", "13900002222", ""));
            var supUser = f.identity.register("pr04_sup_wb", "SafePass_123456!");
            f.suppliers.setMembers(SELLER, f.key(),
                    new SupplierMembersSetRequestDTO(sup.id(), Set.of(supUser.userId())));
            Actor supActor = new Actor(supUser.userId());
            String supTok = issueToken(f, supActor);
            String sellerTok = issueToken(f, SELLER);

            var drop = f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-wb-04", "sku-wb-04", "代发纸箱", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 500)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(f.proof(SELLER, "PRODUCT").id()), 30, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "WB-SKU",
                    300L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(drop.id(), drop.version(), true, "ok"));

            var ord = f.order(drop.id(), 10);
            f.paid(ord);
            String lineId = ord.lines().get(0).lineId();
            var disp = (FulfillmentDispatch) f.query
                    .list(supActor, "dispatches", "supplier", null, null, null, "PENDING").items().get(0);

            // Open aftersales (held > 0) -> supplier & merchant waybill issue MUST both be blocked!
            var asUnship = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ord.id(), "REFUND_ONLY", Map.of(lineId, 4), false, "未发先退4件",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            assertBizError("AFTERSALES_BLOCKS_NEW_SHIPMENT", () -> logistics.issueWaybill(
                    supActor, new WaybillIssueRequestDTO(null, null, sup.id(), disp.id(), "SF")));
            assertBizError("AFTERSALES_BLOCKS_NEW_SHIPMENT", () -> logistics.issueWaybill(
                    SELLER, new WaybillIssueRequestDTO(f.merchant.id(), ord.id(), null, null, "SF")));

            // Confirm 4-unit unshipped refund -> FulfillmentDispatch exposes refunded={lineId:4}!
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asUnship.id(), true, "同意退4件"));
            var rf = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asUnship.id()));
            f.after.confirmRefund(FINANCE, f.key(), new RefundConfirmRequestDTO(rf.id(), "RF-WB-04", rf.amountCents()));

            var dispRes = api.get("/api/resources/dispatches/" + disp.id(), supTok);
            assertEquals(200, dispRes.status());
            var dispJson = dispRes.dataMap(f.json);
            var refundedMap = (Map<?, ?>) dispJson.get("refunded");
            assertNotNull(refundedMap, "FulfillmentDispatch DTO must expose refunded map");
            assertEquals(4, ((Number) refundedMap.get(lineId)).intValue());

            // Idempotent waybill issue with Idempotency-Key invokes external provider only ONCE!
            String wbKey = f.key();
            String wbBody = f.json.encode(Map.of("supplierId", sup.id(), "dispatchId", disp.id(), "carrierCode", "SF"));
            var wb1 = api.post("/api/waybills/issue",
                    Map.of("authorization", "Bearer " + supTok, "idempotency-key", wbKey), wbBody);
            var wb2 = api.post("/api/waybills/issue",
                    Map.of("authorization", "Bearer " + supTok, "idempotency-key", wbKey), wbBody);
            assertEquals(200, wb1.status());
            assertEquals(200, wb2.status());
            assertEquals(1, waybillCalls.get());

            // Merchant order has ONLY dropship lines (0 COMPANY_WAREHOUSE unshipped) -> merchant waybill rejected!
            var merWb = api.post("/api/waybills/issue",
                    Map.of("authorization", "Bearer " + sellerTok, "idempotency-key", f.key()),
                    f.json.encode(Map.of("merchantId", f.merchant.id(), "orderId", ord.id(), "carrierCode", "SF")));
            assertEquals(422, merWb.status());
        }
    }

    @Test
    void wechatShippingSyncFinalizesAfterUnshippedRefundGuardsConcurrentTrackingCorrectionAndHandlesPickupProperly() {
        try (var f = new MarketTestWorld()) {
            var uploads = new ArrayList<WechatShippingPort.UploadCommand>();
            Runnable[] duringFirstUpload = {null};
            WechatShippingPort shipPort = new WechatShippingPort() {
                @Override
                public boolean configured() {
                    return true;
                }

                @Override
                public boolean simulator() {
                    return true;
                }

                @Override
                public UploadResult upload(UploadCommand command) {
                    uploads.add(command);
                    if (duringFirstUpload[0] != null) {
                        Runnable hook = duringFirstUpload[0];
                        duringFirstUpload[0] = null;
                        hook.run();
                    }
                    return new UploadResult(true, 0, "ok", "trace_" + uploads.size());
                }
            };
            var wxShip = new WechatShippingSyncCases(f.s, shipPort);
            var jobs = new ReliabilityJobs(f.s, f.pay);
            jobs.attachWechatShipping(wxShip);

            var payPort = new WechatPayPort() {
                PaymentFact fact;
                RefundFact rfFact;

                @Override
                public boolean configured(String m, String p) {
                    return true;
                }

                @Override
                public Prepay prepay(PayRequest r) {
                    return new Prepay("1", "n", "p", "RSA", "s");
                }

                @Override
                public PaymentFact query(String m, String p, String n) {
                    return fact;
                }

                @Override
                public void close(String m, String p, String n) {
                }

                @Override
                public RefundFact refund(RefundRequest r) {
                    return rfFact;
                }

                @Override
                public RefundFact queryRefund(String m, String p, String n) {
                    return rfFact;
                }

                @Override
                public Notification notification(String k, Map<String, String> h, String b) {
                    throw new BusinessException("UNUSED");
                }
            };
            var payCases = new PaymentCases(f.s, payPort, TransactionalPaymentReservationRepository::new);
            var wxPay = new WechatPaymentCases(f.s, payCases, f.after, payPort);

            f.db.transact(tx -> {
                var u = tx.get(UserAccount.class, BUYER.userId());
                tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), "wx_open_pr04",
                        u.platformRoles(), true), u.version());
                return null;
            });

            // 1. Partial ship 6 of 10 -> SYNCED(allDelivered=false) -> refund remaining 4 unshipped -> re-syncs allDelivered=true!
            var offer = f.offer(1, 1, 30);
            var ord = f.order(offer.id(), 10);
            String lineId = ord.lines().get(0).lineId();
            var pay = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(ord.id(), "WECHAT"));
            wxPay.prepare(BUYER, pay.id());
            payPort.fact = new WechatPayPort.PaymentFact(pay.merchantId(), pay.payeeRef(),
                    f.s.security.hash(pay.id()).substring(0, 32), "WX_TX_PR04_1", "wx_open_pr04",
                    pay.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wxPay.query(BUYER, pay.id());

            var sh1 = f.fulfill.ship(SELLER, f.key(),
                    new ShipRequestDTO(ord.id(), Map.of(lineId, 6), "顺丰", "SF-PR04-OLD", "", null, "SF"));
            jobs.dispatch();

            // Simulate concurrent correctTracking happening while sweep() HTTP upload is in flight:
            // sweep() MUST NOT overwrite the newly corrected tracking number back to SYNCED with old tracking!
            duringFirstUpload[0] = () -> f.fulfill.correctTracking(SELLER, f.key(),
                    new CorrectTrackingRequestDTO(sh1.id(), "顺丰", "SF", "SF-PR04-NEW", "揽收换单"));
            wxShip.sweep();
            assertEquals("PENDING",
                    f.get(WechatShippingSync.class, WechatShippingSync.idForShipment(sh1.id())).state());
            assertEquals("SF-PR04-NEW",
                    f.get(WechatShippingSync.class, WechatShippingSync.idForShipment(sh1.id())).trackingNo());

            uploads.clear();
            wxShip.sweep();
            assertEquals(1, uploads.size());
            assertFalse(uploads.get(0).allDelivered());
            assertEquals("SF-PR04-NEW", uploads.get(0).trackingNo());
            assertEquals("SYNCED", f.get(WechatShippingSync.class, WechatShippingSync.idForShipment(sh1.id())).state());

            // Now refund remaining 4 unshipped units -> dispatch + sweep must upload allDelivered=true!
            var asRem = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ord.id(), "REFUND_ONLY", Map.of(lineId, 4), false, "余4件缺货退款",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asRem.id(), true, "同意"));
            var rfRem = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asRem.id()));
            payPort.rfFact = new WechatPayPort.RefundFact(pay.merchantId(), pay.payeeRef(),
                    f.s.security.hash(pay.id()).substring(0, 32), f.s.security.hash(rfRem.id()).substring(0, 32),
                    "WX_TX_PR04_1", "WX_RF_PR04_1", pay.amountCents(), rfRem.amountCents(), "CNY", "SUCCESS");
            wxPay.executeRefund(FINANCE_CHECKER, rfRem.id());

            uploads.clear();
            jobs.dispatch();
            wxShip.sweep();
            assertEquals(1, uploads.size(), "Unshipped refund finishing order must trigger final WeChat shipping sync");
            assertTrue(uploads.get(0).allDelivered());
            assertTrue(uploads.get(0).splitDelivery(),
                    "Refund completion must preserve the accepted split delivery mode");

            // 2. Two sibling shipments queued together: first synced shipment MUST send allDelivered=false, second sends true!
            var ord2 = f.order(offer.id(), 4);
            String line2 = ord2.lines().get(0).lineId();
            var pay2 = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(ord2.id(), "WECHAT"));
            wxPay.prepare(BUYER, pay2.id());
            payPort.fact = new WechatPayPort.PaymentFact(pay2.merchantId(), pay2.payeeRef(),
                    f.s.security.hash(pay2.id()).substring(0, 32), "WX_TX_PR04_2", "wx_open_pr04",
                    pay2.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wxPay.query(BUYER, pay2.id());
            f.fulfill.ship(SELLER, f.key(),
                    new ShipRequestDTO(ord2.id(), Map.of(line2, 2), "顺丰", "SF-2A", "", null, "SF"));
            f.fulfill.ship(SELLER, f.key(),
                    new ShipRequestDTO(ord2.id(), Map.of(line2, 2), "顺丰", "SF-2B", "", null, "SF"));
            uploads.clear();
            jobs.dispatch();
            wxShip.sweep();
            assertEquals(2, uploads.size());
            assertFalse(uploads.get(0).allDelivered(),
                    "First of two unsynced shipments must NOT seal allDelivered=true");
            assertTrue(uploads.get(1).allDelivered());
        }
    }

    @Test
    void expiredPickupCanBeExtendedEarliestPickupCancelledFirstReturnRequiredExpiresAndApprovedCanWithdraw() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            var pickupOffer = f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-pk-04", "sku-pk-04", "自提周转箱", "GENERAL", "个", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 800)), "", Set.of(DeliveryMethod.PICKUP, DeliveryMethod.SHIP),
                    0, "说明", List.of(f.proof(SELLER, "PRODUCT").id()), 30));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(pickupOffer.id(), pickupOffer.version(), true, "ok"));

            var ord = f.checkout.place(BUYER, f.key(), PlaceOrder.fromQuote(f.previewPickup(pickupOffer.id(), 4)));
            f.paid(ord);
            String lineId = ord.lines().get(0).lineId();

            // Create two pickup shipments with different expiry times; refunding 2 units MUST cancel the EARLIEST-expiring one!
            Instant lateExp = f.time.instant().plus(Duration.ofDays(7));
            Instant earlyExp = f.time.instant().plus(Duration.ofDays(1));
            var pkLate = f.fulfill.ship(SELLER, f.key(),
                    new ShipRequestDTO(ord.id(), Map.of(lineId, 2), "", "", "一号仓", lateExp));
            var pkEarly = f.fulfill.ship(SELLER, f.key(),
                    new ShipRequestDTO(ord.id(), Map.of(lineId, 2), "", "", "一号仓", earlyExp));

            var asPk = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ord.id(), "REFUND_ONLY", Map.of(lineId, 2), false, "退2个待提",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asPk.id(), true, "同意"));
            var rfPk = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asPk.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rfPk.id(), "RF-PK-EARLIEST", rfPk.amountCents()));
            assertEquals("CANCELLED", f.get(Shipment.class, pkEarly.id()).state());
            assertEquals("READY", f.get(Shipment.class, pkLate.id()).state());

            // Advance past pkLate expiry -> extendPickup via HTTP unblocks handover to COMPLETED!
            String code = f.fulfill.pickupCode(BUYER, pkLate.id());
            f.time.value = lateExp.plusSeconds(60);
            assertBizError("PICKUP_CODE_EXPIRED",
                    () -> f.fulfill.pickup(SELLER, f.key(), new PickupRequestDTO(pkLate.id(), code)));

            Instant newExp = f.time.instant().plus(Duration.ofDays(3));
            String sellerTok = issueToken(f, SELLER);
            var extRes = api.command("shipment.extendPickup", sellerTok, f.key(),
                    Map.of("shipmentId", pkLate.id(), "pickupExpiresAt", newExp.toString(),
                            "reason", "客户顺延提货"));
            assertEquals(200, extRes.status(), extRes.bodyText());
            f.fulfill.pickup(SELLER, f.key(), new PickupRequestDTO(pkLate.id(), code));
            assertEquals("COMPLETED", f.get(TradeOrder.class, ord.id()).state());

            // Buyer can withdraw APPROVED after-sales before RefundOrder is created; expired RETURN_REQUIRED auto-closes!
            var ordShip = f.order(pickupOffer.id(), 4);
            f.paid(ordShip);
            var sh = f.ship(ordShip, 4);
            String sLine = ordShip.lines().get(0).lineId();
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(sh.id(), Map.of(sLine, 4)));

            var asApp = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ordShip.id(), "REFUND_ONLY", Map.of(sLine, 1), false, "协商撤回测试",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asApp.id(), true, "同意"));
            assertEquals("APPROVED", f.get(AfterSalesCase.class, asApp.id()).state());
            assertEquals("CLOSED", f.after.withdraw(BUYER, f.key(), new AfterSalesIdRequestDTO(asApp.id())).state());
            assertEquals(0L, f.get(TradeOrder.class, ordShip.id()).refundBudget().held());

            var asRetExp = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ordShip.id(), "RETURN_REFUND", Map.of(sLine, 1), false, "逾期未寄回测试",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asRetExp.id(), true, "请7日内寄回"));
            assertEquals("RETURN_REQUIRED", f.get(AfterSalesCase.class, asRetExp.id()).state());
            f.time.add(Duration.ofDays(8).toSeconds());
            f.jobs.expire();
            assertEquals("CLOSED", f.get(AfterSalesCase.class, asRetExp.id()).state());
            assertEquals(0L, f.get(TradeOrder.class, ordShip.id()).refundBudget().held());
        }
    }

    @Test
    void multiStepUnshippedRefundRecoversFreightZeroFreightToleratesIncludeFreightAndFulfillmentAndReturnTrackingConverge() {
        try (var f = new MarketTestWorld()) {
            var offerWithFreight = f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-fr-04", "sku-fr-04", "带运费大件", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP),
                    500, "说明", List.of(f.proof(SELLER, "PRODUCT").id()), 20));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offerWithFreight.id(), offerWithFreight.version(), true, "ok"));

            // 1. Multi-step unshipped refund (first 1 of 3 without freight, then remaining 2 of 3 WITH freight) refunds 100% + CLOSED!
            var ord = f.order(offerWithFreight.id(), 3);
            f.paid(ord);
            String lineId = ord.lines().get(0).lineId();
            var as1 = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ord.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "先退1件",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(as1.id(), true, "ok"));
            var rf1 = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(as1.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rf1.id(), "RF-STEP-1", rf1.amountCents()));

            var as2 = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ord.id(), "REFUND_ONLY", Map.of(lineId, 2), true, "缺货退剩余2件及运费",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(as2.id(), true, "ok"));
            var rf2 = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(as2.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rf2.id(), "RF-STEP-2", rf2.amountCents()));
            assertEquals("CLOSED", f.get(TradeOrder.class, ord.id()).state());
            assertEquals(ord.totalCents(), f.get(TradeOrder.class, ord.id()).refundBudget().refunded());

            // 2. 0-freight pickup order with includeFreight=true succeeds cleanly without FREIGHT_ALREADY_REFUNDED!
            var pkOrd = f.checkout.place(BUYER, f.key(),
                    PlaceOrder.fromQuote(f.previewPickup(offerWithFreight.id(), 2)));
            f.paid(pkOrd);
            String pkLine = pkOrd.lines().get(0).lineId();
            var asZeroFr = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    pkOrd.id(), "REFUND_ONLY", Map.of(pkLine, 2), true, "0运费自提全退",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            assertEquals(0L, asZeroFr.allocation().freightCents());

            // 3. TradeOrder.fulfillmentState() uses net target quantity, and rejected return inspection clears stale tracking on re-arbitration!
            var ord3 = f.order(offerWithFreight.id(), 5);
            f.paid(ord3);
            String l3 = ord3.lines().get(0).lineId();
            var as3 = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ord3.id(), "REFUND_ONLY", Map.of(l3, 2), false, "未发退2件",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(as3.id(), true, "ok"));
            var rf3 = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(as3.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rf3.id(), "RF-FS-3", rf3.amountCents()));

            var sh3 = f.ship(ord3, 3);
            assertEquals("SHIPPED", f.get(TradeOrder.class, ord3.id()).fulfillmentState());
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(sh3.id(), Map.of(l3, 3)));
            assertEquals("RECEIVED", f.get(TradeOrder.class, ord3.id()).fulfillmentState());

            var asRetBad = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ord3.id(), "RETURN_REFUND", Map.of(l3, 1), false, "退1件",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asRetBad.id(), true, "同意退货"));
            f.after.returnGoods(BUYER, f.key(), new ReturnGoodsRequestDTO(asRetBad.id(), "圆通", "WRONG-TRACK-001"));
            f.after.inspect(SELLER, f.key(), new ReturnInspectRequestDTO(asRetBad.id(), false, "空包假单号拒收"));
            f.after.dispute(BUYER, f.key(), new AfterSalesDisputeRequestDTO(asRetBad.id(), "填错单号申请重新寄回"));
            var reArb = f.after.review(SUPPORT, f.key(),
                    new AfterSalesReviewRequestDTO(asRetBad.id(), true, "支持买家重新填写真实退货单号", "REQUIRE_RESHIP"));
            assertEquals("RETURN_REQUIRED", reArb.state(),
                    "Re-arbitrating after rejected return inspection must require fresh return shipment, not jump to APPROVED");
        }
    }
}
