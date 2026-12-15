package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE_CHECKER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.delivery;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.catalog.ListingArchiveRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.merchant.FreightPolicyRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontFreightPolicySaveRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.api.dto.payment.BankClaimRequestDTO;
import com.yifulu.market.api.dto.payment.BankVerifyRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.payment.VoucherSubmitRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.OrderExtendDeadlineRequestDTO;
import com.yifulu.market.api.dto.trade.OrderUpdateAddressRequestDTO;
import com.yifulu.market.cases.catalog.CatalogItemView;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.FreightSettlement;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * 商业化第二轮止血 Top 1–10 后端核心不变量与端到端回归测试。
 */
class CommercialRound2Top10VerificationTest {

    @Test
    void top1MixedFreightConservesOnlineTotalAndCatalogHydratesFreightPolicy() {
        try (var f = new MarketTestWorld()) {
            WholesaleOffer prepaidOffer = f.offer(1, 1, 50);
            WholesaleOffer collectOffer = f.offer(1, 1, 50);

            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(),
                    new FreightPolicyRequestDTO("FIXED", 1200L, null, null, null, null, null, null, null, null, null,
                            null, "普通快递 12 元", null),
                    Map.of(collectOffer.id(), new FreightPolicyRequestDTO("FREIGHT_COLLECT", null, null, null, null,
                            null, null, null, null, null, 8000L, 12000L, "专线物流到付", null)),
                    null, null, null));

            CheckoutQuote mixed = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(
                            new Commands.Selection(prepaidOffer.id(), 2, ""),
                            new Commands.Selection(collectOffer.id(), 2, "")),
                    delivery("SHIP")));
            assertEquals("MIXED", mixed.freightMode());
            assertEquals(FreightSettlement.MIXED.name(), mixed.freightSettlement());
            assertEquals(1200L, mixed.freightCents());
            assertEquals(mixed.goodsCents() + mixed.freightCents(), mixed.totalCents());
            assertEquals(8000L, mixed.estimatedFreightMinCents());
            assertEquals(12000L, mixed.estimatedFreightMaxCents());

            CatalogItemView collectDetail = f.query.detail(collectOffer.id());
            assertNotNull(collectDetail.freightPolicy());
            assertEquals("FREIGHT_COLLECT", collectDetail.freightPolicy().mode().name());
            assertEquals(0L, collectDetail.deliveryFeeCents());

            CatalogItemView prepaidDetail = f.query.detail(prepaidOffer.id());
            assertNotNull(prepaidDetail.freightPolicy());
            assertEquals("FIXED", prepaidDetail.freightPolicy().mode().name());
            assertEquals(1200L, prepaidDetail.deliveryFeeCents());
        }
    }

    @Test
    void top3B2bMultiTokenAndSynonymSearchFindsPackagingAndCups() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var prodImg = f.proof(SELLER, "PRODUCT");
            WholesaleOffer cup = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu_cup", "SKU-CUP-01", "食品级 PP 注塑奶茶杯 500ml", "PACKAGING", "箱",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 5000)), "", Set.of(DeliveryMethod.SHIP), 1000,
                    "加厚透明奶茶杯", List.of(prodImg.id()), 100, Map.of("容量", "500ml"),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "个", 500, null, null, true));
            WholesaleOffer tape = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu_tape", "SKU-TAPE-01", "高粘封箱胶带 60mm", "PACKAGING", "箱",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 3200)), "", Set.of(DeliveryMethod.SHIP), 800,
                    "打包封装专用透明胶带", List.of(prodImg.id()), 100, Map.of("宽度", "60mm"),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "卷", 72, null, null, true));

            assertEquals(ListingState.PUBLISHED.name(), cup.state());
            assertEquals(ListingState.PUBLISHED.name(), tape.state());

            var zhusu = f.query.catalog("WHOLESALE", "注塑杯", null, null);
            assertTrue(zhusu.items().stream().anyMatch(i -> ((CatalogItemView) i).id().equals(cup.id())));

            var suliao = f.query.catalog("WHOLESALE", "塑料杯", null, null);
            assertTrue(suliao.items().stream().anyMatch(i -> ((CatalogItemView) i).id().equals(cup.id())));

            var multi = f.query.catalog("WHOLESALE", "封箱胶带 纸杯", null, null);
            assertTrue(multi.items().stream().anyMatch(i -> ((CatalogItemView) i).id().equals(tape.id())));
        }
    }

    @Test
    void top4SelfOperatedRepriceStaysPublishedAndTriggersPriceChanged() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            WholesaleOffer offer = f.offer(1, 1, 20);
            CheckoutQuote staleQuote = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 2, "")), delivery("SHIP")));

            WholesaleOffer repriced = f.listings.reprice(SELLER, f.key(), new Commands.Reprice(
                    offer.id(), offer.version(), 1, 1, List.of(new WholesaleOffer.Tier(1, 1200))));
            assertEquals(ListingState.PUBLISHED.name(), repriced.state());
            assertEquals(offer.version() + 1, repriced.version());

            BusinessException ex = assertThrows(BusinessException.class, () -> f.checkout.place(BUYER, f.key(),
                    new Commands.PlaceOrder(
                            List.of(new Commands.Selection(offer.id(), 2, "")),
                            delivery("SHIP"),
                            null,
                            false,
                            staleQuote.totalCents(),
                            staleQuote.id(),
                            null,
                            null,
                            null)));
            assertEquals(TradeErrorCode.PRICE_CHANGED.code(), ex.code());
        }
    }

    @Test
    void top5ReviewerCanReadProductImageAndPreviewIdPreventsDuplicatePendingOrder() {
        try (var f = new MarketTestWorld()) {
            var productImg = f.proof(SELLER, "PRODUCT");
            var authorized = f.evidenceCases.authorizedEvidence(REVIEWER, productImg.id());
            assertEquals(productImg.id(), authorized.id());
            assertTrue(f.evidenceCases.readBlob(authorized).length > 0);

            WholesaleOffer offer = f.offer(1, 1, 10);
            CheckoutQuote quote = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 2, "")), delivery("SHIP")));

            TradeOrder first = f.checkout.place(BUYER, f.key(), new Commands.PlaceOrder(
                    List.of(new Commands.Selection(offer.id(), 2, "")),
                    delivery("SHIP"), null, false, quote.totalCents(), quote.id(), null, null, null));
            assertEquals(quote.id(), first.previewId());

            BusinessException dup = assertThrows(BusinessException.class, () -> f.checkout.place(BUYER, f.key(),
                    new Commands.PlaceOrder(
                            List.of(new Commands.Selection(offer.id(), 2, "")),
                            delivery("SHIP"), null, false, quote.totalCents(), quote.id(), null, null, null)));
            assertEquals(TradeErrorCode.DUPLICATE_PENDING_ORDER.code(), dup.code());

            InventoryItem afterDup = f.db.readOnly(tx -> tx.get(InventoryItem.class, offer.stockId()));
            assertEquals(2, afterDup.reserved());

            // Explicit confirmDuplicate=true succeeds
            TradeOrder second = f.checkout.place(BUYER, f.key(), new Commands.PlaceOrder(
                    List.of(new Commands.Selection(offer.id(), 2, "")),
                    delivery("SHIP"), null, false, quote.totalCents(), quote.id(), null, null, true));
            assertNotEquals(first.id(), second.id());
        }
    }

    @Test
    void top6HeavyClearanceBlocksOfficePickupPoint() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            PickupPoint officePoint = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new PickupPointCreateRequestDTO(
                            f.merchant.id(), "写字楼门店自提点", "滨江区江南大道100号A座", "13800138001", "09:00-18:00", false));
            PickupPoint warehousePoint = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new PickupPointCreateRequestDTO(
                            f.merchant.id(), "重型工业园仓库", "萧山区工业园区8号仓", "13800138002", "08:00-17:00", true));
            var lotImg = f.proof(SELLER, "PRODUCT");

            ClearanceLot lot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    f.merchant.id(), "整批二手注塑机3台", "EQUIPMENT", "TAKE_ALL",
                    List.of(new ClearanceLot.AssetLine("INJ-01", "海天注塑机", 3, "台")),
                    600_000L, true,
                    new Disclosure("USED_EQUIPMENT", "外观磨损", 2022, "杭州萧山", List.of(lotImg.id()),
                            "自备吊装", "局部货损可折价", "v2026.1", "产权清晰"),
                    Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 0L,
                    f.time.instant().plusSeconds(86400 * 10),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "", 1, true, null));

            CatalogItemView detail = f.query.detail(lot.id());
            assertEquals(1, detail.pickupPoints().size());
            assertEquals(warehousePoint.id(), detail.pickupPoints().get(0).id());

            Delivery officeDelivery = new Delivery(DeliveryMethod.PICKUP, "采购员", "13800138000",
                    officePoint.address(), officePoint.id(), "", "", "");
            BusinessException rejected = assertThrows(BusinessException.class, () -> f.checkout.preview(BUYER,
                    new Commands.Preview(List.of(new Commands.Selection(lot.id(), 1, "")), officeDelivery,
                            officePoint.id(), false)));
            assertEquals(FulfillmentErrorCode.PICKUP_POINT_DISABLED.code(), rejected.code());

            Delivery warehouseDelivery = new Delivery(DeliveryMethod.PICKUP, "采购员", "13800138000",
                    warehousePoint.address(), warehousePoint.id(), "", "", "");
            CheckoutQuote ok = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(new Commands.Selection(lot.id(), 1, "")), warehouseDelivery, warehousePoint.id(), false));
            assertEquals(warehousePoint.id(), ok.delivery().pickupPointId());
        }
    }

    @Test
    void top7LargeBankDualCheckAndOrderFirefightingAndPhoneSearch() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var bigImg = f.proof(SELLER, "PRODUCT");
            WholesaleOffer bigOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu_big", "SKU-BIG-01", "大额原料托盘", "GENERAL", "托",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 600_000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                    "整托供货", List.of(bigImg.id()), 10, Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "托", 1, null, null, true));

            Delivery shipDelivery = new Delivery(DeliveryMethod.SHIP, "张采购", "13912345678", "杭州市余杭区1号仓");
            CheckoutQuote q = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(new Commands.Selection(bigOffer.id(), 1, "")), shipDelivery));
            TradeOrder order = f.checkout.place(BUYER, f.key(), new Commands.PlaceOrder(
                    List.of(new Commands.Selection(bigOffer.id(), 1, "")), shipDelivery, null, false, q.totalCents(),
                    q.id(), null, null, null));

            // 1. Server-side phone search locates exact order
            var phonePage = f.query.listForResponse(ADMIN, "orders", "platform", null, null, null, null, null, null,
                    "13912345678", false);
            assertEquals(1, phonePage.items().size());
            assertEquals(order.id(), ((TradeOrder) phonePage.items().get(0)).id());

            // 2. Extend payment deadline +24h updates order & stock reservation
            Instant oldDeadline = order.expiresAt();
            TradeOrder extended = f.checkout.extendPaymentDeadline(ADMIN, f.key(),
                    new OrderExtendDeadlineRequestDTO(order.id(), 24, "客户等待财务审批"));
            assertTrue(extended.expiresAt().isAfter(oldDeadline));
            StockReservation hold = f.db.readOnly(tx -> tx.get(StockReservation.class, order.id()));
            assertEquals(extended.expiresAt(), hold.expiresAt());

            // 3. Buyer can update shipping address while unpaid
            TradeOrder readdressed = f.checkout.updateShippingAddress(BUYER, f.key(),
                    new OrderUpdateAddressRequestDTO(order.id(), "李仓管", "13987654321", "杭州市滨江区新仓库2号", "更换收货人"));
            assertEquals("李仓管", readdressed.delivery().receiver());
            assertEquals("13987654321", readdressed.delivery().phone());

            // 4. Large-amount (>= 500,000 cents) bank voucher dual-check
            PaymentOrder payment = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(order.id(), "BANK"));
            var slip = f.proof(BUYER, "PAYMENT");
            PaymentVoucher voucher = f.pay.voucher(BUYER, f.key(),
                    new VoucherSubmitRequestDTO(payment.id(), List.of(slip.id()), "对公汇款6000元"));

            // Step 1: FINANCE pre-verifies -> PRE_VERIFIED, order still UNPAID
            PaymentVoucher pre = f.pay.verifyBank(FINANCE, f.key(), new BankVerifyRequestDTO(
                    voucher.id(), true, "BNK-LARGE-001", order.totalCents(), order.payeeRef(), f.time.instant(),
                    "初核通过"));
            assertEquals(PaymentVoucherState.PRE_VERIFIED.name(), pre.state());
            assertEquals(FINANCE.userId(), pre.preVerifiedBy());
            assertEquals(OrderPaymentState.UNPAID.name(),
                    f.db.readOnly(tx -> tx.get(TradeOrder.class, order.id())).paymentState());

            // Step 2a: Same FINANCE blocked with MAKER_CHECKER_REQUIRED
            BusinessException sameFin = assertThrows(BusinessException.class, () -> f.pay.verifyBank(FINANCE, f.key(),
                    new BankVerifyRequestDTO(voucher.id(), true, "BNK-LARGE-001", order.totalCents(), order.payeeRef(),
                            f.time.instant(), "同人复核")));
            assertEquals(CommonErrorCode.MAKER_CHECKER_REQUIRED.code(), sameFin.code());

            // Step 2b: Second FINANCE_CHECKER with wrong amount blocked with PAYMENT_FACT_MISMATCH
            BusinessException wrongAmt = assertThrows(BusinessException.class,
                    () -> f.pay.verifyBank(FINANCE_CHECKER, f.key(), new BankVerifyRequestDTO(
                            voucher.id(), true, "BNK-LARGE-001", order.totalCents() - 100, order.payeeRef(),
                            f.time.instant(), "输错金额")));
            assertEquals(PaymentErrorCode.PAYMENT_FACT_MISMATCH.code(), wrongAmt.code());

            // Step 2c: Second FINANCE_CHECKER matches -> VERIFIED & order PAID
            PaymentVoucher verified = f.pay.verifyBank(FINANCE_CHECKER, f.key(), new BankVerifyRequestDTO(
                    voucher.id(), true, "BNK-LARGE-001", order.totalCents(), order.payeeRef(), f.time.instant(),
                    "终核确认"));
            assertEquals(PaymentVoucherState.VERIFIED.name(), verified.state());
            TradeOrder paidOrder = f.db.readOnly(tx -> tx.get(TradeOrder.class, order.id()));
            assertEquals(TradeOrderState.ACTIVE.name(), paidOrder.state());
            assertEquals(OrderPaymentState.PAID.name(), paidOrder.paymentState());

            // 5. Large-amount claimBank also requires 2-step Maker-Checker
            CheckoutQuote q2 = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(new Commands.Selection(bigOffer.id(), 1, "")), shipDelivery));
            TradeOrder order2 = f.checkout.place(BUYER, f.key(), new Commands.PlaceOrder(
                    List.of(new Commands.Selection(bigOffer.id(), 1, "")), shipDelivery, null, false, q2.totalCents(),
                    q2.id(), null, null, null));
            PaymentOrder preClaim = f.pay.claimBank(FINANCE, f.key(), new BankClaimRequestDTO(
                    order2.id(), "BNK-CLAIM-002", order2.totalCents(), order2.payeeRef(), f.time.instant(), "初审认领"));
            assertEquals(FINANCE.userId(), preClaim.claimMakerBy());
            assertFalse(preClaim.isPaid());
            BusinessException sameClaimer = assertThrows(BusinessException.class,
                    () -> f.pay.claimBank(FINANCE, f.key(), new BankClaimRequestDTO(
                            order2.id(), "BNK-CLAIM-002", order2.totalCents(), order2.payeeRef(), f.time.instant(),
                            "同人确认")));
            assertEquals(CommonErrorCode.MAKER_CHECKER_REQUIRED.code(), sameClaimer.code());
            PaymentOrder paidClaim = f.pay.claimBank(FINANCE_CHECKER, f.key(), new BankClaimRequestDTO(
                    order2.id(), "BNK-CLAIM-002", order2.totalCents(), order2.payeeRef(), f.time.instant(), "双人复核确认"));
            assertTrue(paidClaim.isPaid());
        }
    }

    @Test
    void top9Buyer8CharPasswordAndAppointmentContactPhone() {
        try (var f = new MarketTestWorld()) {
            // 8-char mixed password accepted for buyer registration
            var registered = f.identity.register("buyer_8char_test", "Abcd1234");
            assertNotNull(registered.token());

            // 7-char rejected; 8-char all-digits rejected; admin bootstrap <12 rejected
            BusinessException shortPwd = assertThrows(BusinessException.class,
                    () -> f.identity.register("buyer_7char_test", "Abc1234"));
            assertEquals(GatewayErrorCode.PASSWORD_TOO_SHORT.code(), shortPwd.code());
            BusinessException weakPwd = assertThrows(BusinessException.class,
                    () -> f.identity.register("buyer_weak_test", "13572468"));
            assertEquals(GatewayErrorCode.PASSWORD_TOO_WEAK.code(), weakPwd.code());
            BusinessException adminShort = assertThrows(BusinessException.class,
                    () -> f.identity.bootstrap("admin_short_test", "Abcd1234"));
            assertEquals(GatewayErrorCode.PASSWORD_TOO_SHORT.code(), adminShort.code());

            // Appointment contactPhone validation & persistence
            ClearanceLot lot = f.lot("PIECE", 5);
            Instant visitTime = f.time.instant().plusSeconds(7200);
            BusinessException badPhone = assertThrows(BusinessException.class, () -> f.appointments.appointment(
                    BUYER, f.key(), new AppointmentCreateRequestDTO(lot.id(), visitTime, "预约验机", "12345")));
            assertEquals(CommonErrorCode.INVALID_PHONE.code(), badPhone.code());

            Appointment apt = f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreateRequestDTO(lot.id(), visitTime, "预约验机", "13811112222"));
            assertEquals("13811112222", apt.contactPhone());
        }
    }

    @Test
    void top10SupplierReconciliationSelfAccessAndListingArchiveReleasesSkuAndSyncsDispatchAddress() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var supA = f.suppliers.create(SELLER, f.key(), new SupplierCreateRequestDTO(
                    f.merchant.id(), "华东代发厂A", "王厂长", "13800001111", "主力代发"));
            var supB = f.suppliers.create(SELLER, f.key(), new SupplierCreateRequestDTO(
                    f.merchant.id(), "华南代发厂B", "赵厂长", "13800002222", "备用代发"));
            var supUserALogin = f.identity.register("sup_user_a_top10", "SupPass#1234");
            var supUserA = new Actor(supUserALogin.userId());
            f.suppliers.setMembers(SELLER, f.key(),
                    new SupplierMembersSetRequestDTO(supA.id(), Set.of(supUserA.userId())));

            var dsImg = f.proof(SELLER, "PRODUCT");
            WholesaleOffer dropshipOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu_ds", "SKU-DS-001", "厂家直发纸箱", "PACKAGING", "捆",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 8000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                    "直发纸箱", List.of(dsImg.id()), 50, Map.of(),
                    FulfillmentMode.SUPPLIER_DROPSHIP, supA.id(), "FAC-BOX-01", 5500L, "个", 50, null, null, true));

            CheckoutQuote q = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(new Commands.Selection(dropshipOffer.id(), 2, "")), delivery("SHIP")));
            TradeOrder order = f.checkout.place(BUYER, f.key(), new Commands.PlaceOrder(
                    List.of(new Commands.Selection(dropshipOffer.id(), 2, "")), delivery("SHIP"), null, false,
                    q.totalCents(), q.id(), null, null, null));
            PaymentOrder pay = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(order.id(), "TEST"));
            f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(pay.id(), pay.amountCents(), pay.payeeRef(), "TX-DS-1"));

            // Update shipping address after payment before ship -> syncs PENDING dispatch
            f.checkout.updateShippingAddress(ADMIN, f.key(), new OrderUpdateAddressRequestDTO(
                    order.id(), "王收货", "13700009999", "宁波市北仑区3号仓", "客户电话要求改址"));
            List<FulfillmentDispatch> dispatches = f.db.readOnly(tx -> tx.query(
                    FulfillmentDispatch.class, new Repository.Query(supA.id(), null, null, null, 20)));
            assertEquals(1, dispatches.size());
            assertEquals("王收货", dispatches.get(0).receiver());
            assertEquals("宁波市北仑区3号仓", dispatches.get(0).address());

            // Supplier member can query own reconciliation (JSON & CSV), cross-supplier denied
            var report = f.query.supplierReconciliation(supUserA, null, null, null, null);
            assertEquals(supA.id(), report.supplierId());
            assertEquals(1, report.rows().size());
            assertEquals(5500L, report.rows().get(0).unitCostCents());
            String csv = f.query.supplierReconciliationCsv(supUserA, null, supA.id(), null, null);
            assertTrue(csv.contains("unitCostCents"));
            assertTrue(csv.contains("5500"));

            BusinessException crossSup = assertThrows(BusinessException.class,
                    () -> f.query.supplierReconciliation(supUserA, null, supB.id(), null, null));
            assertEquals(CommonErrorCode.FORBIDDEN.code(), crossSup.code());

            // listing.archive rejects listing with historical order
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(dropshipOffer.id(), "暂停"));
            BusinessException orderedArchive = assertThrows(BusinessException.class,
                    () -> f.listings.archiveListing(SELLER, f.key(),
                            new ListingArchiveRequestDTO(dropshipOffer.id(), "尝试归档有单商品")));
            assertEquals(CatalogErrorCode.RESERVED_LOT_CANNOT_CHANGE.code(), orderedArchive.code());

            // listing.archive succeeds on 0-order suspended listing and releases skuCode for reuse
            WholesaleOffer junkOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu_junk", "SKU-REUSE-99", "错录测试商品", "PACKAGING", "箱",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 1000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                    "测试", List.of(dsImg.id()), 5, Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "箱", 1, null, null, true));
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(junkOffer.id(), "录错下架"));
            var archived = f.listings.archiveListing(SELLER, f.key(),
                    new ListingArchiveRequestDTO(junkOffer.id(), "归档释放编码"));
            assertEquals(ListingState.ARCHIVED.name(), archived.state());

            WholesaleOffer reused = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu_new", "SKU-REUSE-99", "正式重建商品", "PACKAGING", "箱",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 2000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                    "正式商品", List.of(dsImg.id()), 20, Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "箱", 1, null, null, true));
            assertEquals("SKU-REUSE-99", reused.skuCode());
        }
    }
}
