package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleCreateRequestDTO;
import com.yifulu.market.api.dto.identity.RoleUpdateRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceIssueRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceMarkRedFlushedRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRejectRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.StatementRowRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.OTHER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.delivery;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.ReconciliationCases;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Collection;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * 核心主链路边缘场景契约测试：覆盖清仓/混批生命周期、匿名与跨商家 RBAC 鉴权边界、
 * 账号注销阻塞与放行以及账期对账与发票红冲校验（沉淀自原 CoreVerification）。
 */
class CoreTradeLifecycleEdgeCasesTest {

    private static void assertBizError(String expectedCode, Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals(expectedCode, ex.code());
    }

    @Test
    void clearanceAndMixedBatchCheckoutLifecycleEdgeCases() {
        try (var f = new MarketTestWorld()) {
            // 1) Expired clearance lot & quotation ownership/expiry/qty/one-time consumption guards
            var expiringLot = f.lot("PIECE", 3);
            var quoteLot = f.lot("PIECE", 5);
            var q = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(quoteLot.id(), 2, "询价"));
            q = f.quotations.issueQuote(SELLER, f.key(),
                    new QuoteIssueRequestDTO(q.id(), 15000, f.time.instant().plusSeconds(60)));
            q = f.quotations.acceptQuote(BUYER, f.key(), new QuoteIdRequestDTO(q.id()));
            assertEquals(0, f.get(InventoryItem.class, quoteLot.id()).reserved());

            String qId = q.id();
            assertBizError("QUOTE_NOT_OWNED", () -> f.checkout.preview(OTHER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(quoteLot.id(), 2, qId)), delivery("SHIP"))));
            assertBizError("QUOTE_SCOPE_MISMATCH", () -> f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(quoteLot.id(), 1, qId)), delivery("SHIP"))));

            var preview = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(quoteLot.id(), 2, qId)), delivery("SHIP")));
            f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(preview));
            assertEquals("CONSUMED", f.get(Quotation.class, qId).state());
            assertBizError("QUOTE_EXPIRED_OR_UNAVAILABLE",
                    () -> f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(preview)));

            // Viewing appointment never locks stock; expired clearance lot not purchasable
            var takeAll = f.lot("TAKE_ALL", 5);
            f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreateRequestDTO(takeAll.id(), f.time.instant().plusSeconds(60), "看货"));
            assertEquals(0, f.get(InventoryItem.class, takeAll.id()).reserved());
            f.time.add(86401);
            assertBizError("LISTING_EXPIRED", () -> f.preview(BUYER, expiringLot.id(), 1));

            // 2) Wholesale step/tier boundary, mixed waiver, amount threshold excluding freight, cross-scene guard
            var stepped = f.offer(20, 10, 100);
            assertBizError("INVALID_PURCHASE_STEP", () -> f.preview(BUYER, stepped.id(), 25));
            assertEquals(30000L, f.preview(BUYER, stepped.id(), 30).goodsCents());

            var tiered = f.offer(1, 1, 200);
            assertEquals(49000L, f.preview(BUYER, tiered.id(), 49).goodsCents());
            assertEquals(47500L, f.preview(BUYER, tiered.id(), 50).goodsCents());

            var mixQty = f.listings.mixed(SELLER, f.key(),
                    new MixedCreateRequestDTO(f.merchant.id(), "QUANTITY", 20, true, "件"));
            var x = f.offer(20, 10, 100, mixQty.id(), "件");
            var y = f.offer(20, 10, 100, mixQty.id(), "件");
            assertEquals(20000L, f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(new Commands.Selection(x.id(), 10, ""), new Commands.Selection(y.id(), 10, "")),
                    delivery("SHIP"))).goodsCents());
            assertBizError("MIXED_UNIT_MISMATCH", () -> f.offer(1, 1, 100, mixQty.id(), "箱"));

            var mixAmt = f.listings.mixed(SELLER, f.key(),
                    new MixedCreateRequestDTO(f.merchant.id(), "AMOUNT", 1100, true, ""));
            var amtOffer = f.offer(1, 1, 100, mixAmt.id(), "件");
            assertBizError("MIXED_THRESHOLD_NOT_MET", () -> f.preview(BUYER, amtOffer.id(), 1));

            var freshLot = f.lot("PIECE", 5);
            assertBizError("ONE_SCENE_PER_ORDER", () -> f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(new Commands.Selection(freshLot.id(), 1, ""), new Commands.Selection(tiered.id(), 1, "")),
                    delivery("SHIP"))));

            // Suspension rejects checkout place with LISTING_NOT_PUBLISHED
            var qSuspend = f.preview(BUYER, tiered.id(), 1);
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(tiered.id(), "下架调整"));
            assertBizError("LISTING_NOT_PUBLISHED",
                    () -> f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(qSuspend)));
        }
    }

    @Test
    void dynamicRbacCrossMerchantIsolationAndSelfApprovalGuards() {
        try (var f = new MarketTestWorld()) {
            var x = f.offer(1, 1, 5);
            var order = f.order(x.id(), 1);
            f.paid(order);

            // Least-privilege merchant role: inventory adjust allowed, reprice/ship/orders/cross-merchant denied
            var invRole = f.authorization.create(SELLER, f.key(), new RoleCreateRequestDTO(
                    "MERCHANT", f.merchant.id(), "ONLY_STOCK_ADJUST", "仅库存调整", Set.of("merchant.inventory.adjust")));
            f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                    OTHER.userId(), invRole.id(), "MERCHANT", f.merchant.id(), true));
            var inv = (InventoryItem) f.query.resource(OTHER, "inventory", x.id());
            f.inventory.stock(OTHER, f.key(), new StockAdjustRequestDTO(x.id(), inv.version(), 2, "授权调库存"));
            assertBizError("FORBIDDEN", () -> f.listings.reprice(OTHER, f.key(),
                    new Commands.Reprice(x.id(), x.version(), 1, 1, List.of(new WholesaleOffer.Tier(1, 1200)))));
            assertBizError("FORBIDDEN", () -> f.query.list(OTHER, "orders", "merchant", f.merchant.id(), null, null));
            assertBizError("NOT_FOUND", () -> f.query.resource(OTHER, "orders", order.id()));

            var m2 = f.merchantCases.apply(BUYER, f.key(), new MerchantApplyRequestDTO(
                    "第二家独立商家", f.proof(BUYER, "QUALIFICATION").id(), Set.of("GENERAL")));
            m2 = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m2.id(), true, "通过", "payee-2"));
            var y = f.listings.wholesale(BUYER, f.key(), new Commands.WholesaleCreate(
                    m2.id(), "spu-b", "sku-b", "他店商品", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 800)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(f.proof(BUYER, "PRODUCT").id()), 5));
            String m2Id = m2.id();
            assertBizError("FORBIDDEN",
                    () -> f.inventory.stock(OTHER, f.key(), new StockAdjustRequestDTO(y.id(), 0, 1, "跨店越权")));
            assertBizError("FORBIDDEN", () -> f.query.list(OTHER, "inventory", "merchant", m2Id, null, null));
            assertBizError("NOT_FOUND", () -> f.query.resource(OTHER, "inventory", y.id()));

            // Unbind OTHER from merchant role before testing independent platform scene-isolated role
            f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                    OTHER.userId(), invRole.id(), "MERCHANT", f.merchant.id(), false));
            var clearanceRole = f.authorization.create(ADMIN, f.key(), new RoleCreateRequestDTO(
                    "PLATFORM", "", "CLEARANCE_REVIEW_ONLY", "清仓专项审核", Set.of("platform.clearance.review")));
            f.authorization.bind(ADMIN, f.key(), new RoleBindingChangeRequestDTO(
                    OTHER.userId(), clearanceRole.id(), "PLATFORM", "", true));
            var img = f.proof(SELLER, "PRODUCT");
            var disc = new Disclosure("USED_EQUIPMENT", "划痕", 2021, "测试城市", List.of(img.id()), "交付条款", "售后条款",
                    "v2.1");
            var lot1 = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    f.merchant.id(), "待审清仓1", "EQUIPMENT", "PIECE",
                    List.of(new ClearanceLot.AssetLine(f.key(), "货架", 2, "件")), 5000, false, disc,
                    Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plusSeconds(86400)));
            var off1 = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-p", "sku-p", "待审批发1", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 500)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(img.id()), 10));
            assertEquals("PUBLISHED", f.listings.reviewListing(OTHER, f.key(),
                    new ListingReviewRequestDTO(lot1.id(), lot1.version(), true, "通过")).state());
            assertBizError("FORBIDDEN", () -> f.listings.reviewListing(OTHER, f.key(),
                    new ListingReviewRequestDTO(off1.id(), off1.version(), true, "越权审批发")));
            f.authorization.update(ADMIN, f.key(), new RoleUpdateRequestDTO(
                    clearanceRole.id(), "清仓专项审核(停用)", Set.of("platform.clearance.review"), false));
            var lot2 = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    f.merchant.id(), "待审清仓2", "EQUIPMENT", "PIECE",
                    List.of(new ClearanceLot.AssetLine(f.key(), "推车", 2, "件")), 5000, false, disc,
                    Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plusSeconds(86400)));
            assertBizError("FORBIDDEN", () -> f.listings.reviewListing(OTHER, f.key(),
                    new ListingReviewRequestDTO(lot2.id(), lot2.version(), true, "停用后审核")));

            // Dynamic merchant member cannot self-approve own merchant listing; last admin cannot self-delete
            var viewerRole = f.authorization.create(SELLER, f.key(), new RoleCreateRequestDTO(
                    "MERCHANT", f.merchant.id(), "M_ORDER_VIEWER", "订单查看", Set.of("merchant.order.read")));
            f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                    REVIEWER.userId(), viewerRole.id(), "MERCHANT", f.merchant.id(), true));
            assertBizError("SELF_APPROVAL_FORBIDDEN", () -> f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(off1.id(), off1.version(), true, "自审拦截")));
            assertBizError("LAST_ADMIN_CANNOT_BE_REMOVED",
                    () -> f.identity.deleteAccount(ADMIN, f.key(), new AccountDeleteRequestDTO("DELETE")));
        }
    }

    @Test
    void accountDeletionObligationBlockingReleaseAndModeAUnblockLifecycle() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var api = MockMvcApiDriver.of(f);

            // Merchant owner/staff & supplier member (even when suspended/disabled) cannot self-delete
            assertBizError("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                    () -> f.identity.deleteAccount(SELLER, f.key(), new AccountDeleteRequestDTO("DELETE")));
            var suspOwner = f.identity.register("susp_owner_edge", "SafePass_123456!");
            var suspOwnerActor = new Actor(suspOwner.userId());
            var suspMer = f.merchantCases.apply(suspOwnerActor, f.key(), new MerchantApplyRequestDTO(
                    "待暂停商行", f.proof(suspOwnerActor, "QUALIFICATION").id(), Set.of("GENERAL")));
            assertBizError("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                    () -> f.identity.deleteAccount(suspOwnerActor, f.key(),
                            new AccountDeleteRequestDTO("DELETE")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(suspMer.id(), true, "通过", "payee-susp-edge", SellerType.MERCHANT));
            f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new MerchantStatusReasonRequestDTO(suspMer.id(), "调查暂停"));
            assertBizError("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                    () -> f.identity.deleteAccount(suspOwnerActor, f.key(),
                            new AccountDeleteRequestDTO("DELETE")));

            // Buyer obligations: quote, appointment, pending/active order, requested invoice, aftersales, refund, red-flush
            var stdOffer = f.offer(2, 2, 50);
            var lot = f.lot("PIECE", 5);
            var delReg = f.identity.register("buyer_del_edge", "SafePass_123456!");
            var delActor = new Actor(delReg.userId());
            assertBizError("INVALID_CONFIRMATION",
                    () -> f.identity.deleteAccount(delActor, f.key(), new AccountDeleteRequestDTO("delete")));

            var qReq = f.quotations.requestQuote(delActor, f.key(), new QuoteRequestDTO(lot.id(), 1, "询价"));
            assertBizError("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new AccountDeleteRequestDTO("DELETE")));
            f.quotations.withdrawQuote(delActor, f.key(), new QuoteIdRequestDTO(qReq.id()));

            var apt = f.appointments.appointment(delActor, f.key(),
                    new AppointmentCreateRequestDTO(lot.id(), f.time.instant().plus(Duration.ofHours(2)), "看货"));
            assertBizError("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new AccountDeleteRequestDTO("DELETE")));
            f.appointments.cancelAppointment(delActor, f.key(), new AppointmentIdRequestDTO(apt.id()));

            f.cart.cart(delActor, f.key(), new CartChangeRequestDTO(stdOffer.id(), 4, -1));
            var delOrder = f.checkout.place(delActor, f.key(),
                    Commands.PlaceOrder.fromQuote(f.preview(delActor, stdOffer.id(), 4)));
            var pendingDelRes = api.command("identity.deleteAccount", delReg.token(), f.key(),
                    Map.of("confirmation", "DELETE"));
            assertEquals(409, pendingDelRes.status());
            assertEquals("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", pendingDelRes.code(f.json));

            f.paid(delOrder);
            String lineId = delOrder.lines().get(0).lineId();
            var shp = f.fulfill.ship(SELLER, f.key(),
                    new ShipRequestDTO(delOrder.id(), Map.of(lineId, 4), "顺丰", "SF-DEL-1", null, null));
            f.fulfill.receive(delActor, f.key(), new ReceiveRequestDTO(shp.id(), Map.of(lineId, 4)));

            var invProf = f.invoices.saveProfile(delActor, f.key(), new InvoiceProfileSaveRequestDTO(
                    null, "NORMAL", "ENTERPRISE", "注销校验商行", "91330100MA27X99999", "tax@example.com", "", "", "", ""));
            var invReq = f.invoices.request(delActor, f.key(),
                    InvoiceRequestCreateRequestDTO.fromProfile(delOrder.id(), invProf.id()));
            assertBizError("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new AccountDeleteRequestDTO("DELETE")));
            f.invoices.issue(FINANCE, f.key(),
                    new InvoiceIssueRequestDTO(invReq.id(), "INV-DEL-001", f.invoicePdf(FINANCE).id()));

            var afCase = f.after.open(delActor, f.key(), new AfterSalesOpenRequestDTO(
                    delOrder.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "退1件",
                    List.of(f.proof(delActor, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(afCase.id(), true, "同意"));
            var refOrd = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(afCase.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(refOrd.id(), "REF-DEL-1", refOrd.amountCents()));
            assertEquals("RED_FLUSH_REQUIRED", f.get(InvoiceRequest.class, invReq.id()).state());
            assertBizError("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new AccountDeleteRequestDTO("DELETE")));
            f.invoices.markRedFlushed(FINANCE, f.key(), new InvoiceMarkRedFlushedRequestDTO(
                    invReq.id(), "RED-DEL-001", f.invoicePdf(FINANCE).id(), invReq.amountCents()));

            // All obligations terminal -> deletion succeeds, revokes token, clears cart, soft-deletes profile
            var okDelRes = api.command("identity.deleteAccount", delReg.token(), f.key(),
                    Map.of("confirmation", "DELETE"));
            assertEquals(200, okDelRes.status(), okDelRes.bodyText());
            var tombstoned = f.get(UserAccount.class, delReg.userId());
            assertFalse(tombstoned.enabled());
            assertEquals("deleted_" + delReg.userId(), tombstoned.login());
            assertEquals("DELETED", f.get(InvoiceProfile.class, invProf.id()).state());
            int remainingCartItems = f.db
                    .readOnly(tx -> tx.find(Cart.class, delReg.userId()).orElseThrow().items().size());
            assertEquals(0, remainingCartItems);
            assertEquals(401, api.get("/api/me", delReg.token()).status());
            assertBizError("INVALID_CREDENTIALS", () -> f.identity.login("buyer_del_edge", "SafePass_123456!"));

            var freshReg = f.identity.register("buyer_del_edge", "NewSafePass_123456!");
            assertNotEquals(delReg.userId(), freshReg.userId());
            assertEquals(0, f.query.list(new Actor(freshReg.userId()), "orders", "buyer", null, null, null)
                    .items().size());

            // Disabling CLEARANCE scene auto-cleans lingering buyer quotation & appointment to unblock deletion
            var b2Reg = f.identity.register("buyer_del_mode_a", "SafePass_123456!");
            Actor b2 = new Actor(b2Reg.userId());
            var q2 = f.quotations.requestQuote(b2, f.key(), new QuoteRequestDTO(lot.id(), 1, "切模式前"));
            var a2 = f.appointments.appointment(b2, f.key(),
                    new AppointmentCreateRequestDTO(lot.id(), f.time.instant().plus(Duration.ofHours(3)), "看货"));
            var wholesaleOnly = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72), Set.of(MarketScene.WHOLESALE),
                    EnumSet.allOf(SellerType.class), true);
            var modeAWorld = new MarketTestWorld(f.db, wholesaleOnly);
            modeAWorld.time.value = f.time.instant();
            assertFalse(modeAWorld.identity.deleteAccount(b2, modeAWorld.key(),
                    new AccountDeleteRequestDTO("DELETE")).enabled());
            assertEquals("WITHDRAWN", f.get(Quotation.class, q2.id()).state());
            assertEquals("CANCELLED", f.get(Appointment.class, a2.id()).state());
        }
    }

    @Test
    void windowedCrossDayReconciliationReadOnlyZeroWriteScanAndInvoiceRedFlushLifecycle() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            // 1) Probed ReconciliationCases verifies readOnly scanning + zero write-tx scans + cross-day matching
            int[] metrics = new int[6]; // [roPay, roRef, roFindAll, rwPay, rwRef, rwTrade]
            UnitOfWork instrumentedUow = new MemoryUnitOfWork.DelegatingUnitOfWork(f.db) {
                @Override
                public <T> T transact(Function<Repository, T> work) {
                    return f.db.transact(tx -> work.apply(new Repository() {
                        @Override
                        public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                            if (type == TradeOrder.class) {
                                metrics[5]++;
                            }
                            return tx.find(type, id);
                        }

                        @Override
                        public <A extends Aggregate> Optional<A> findForUpdate(Class<A> type, String id) {
                            if (type == TradeOrder.class) {
                                metrics[5]++;
                            }
                            return tx.findForUpdate(type, id);
                        }

                        @Override
                        public <A extends Aggregate> Map<String, A> findAll(Class<A> type, Collection<String> ids) {
                            if (type == TradeOrder.class) {
                                metrics[5]++;
                            }
                            return tx.findAll(type, ids);
                        }

                        @Override
                        public <A extends Aggregate> List<A> query(Class<A> type, Query q) {
                            if (type == PaymentOrder.class) {
                                metrics[3]++;
                            }
                            if (type == RefundOrder.class) {
                                metrics[4]++;
                            }
                            return tx.query(type, q);
                        }

                        @Override
                        public void save(Aggregate aggregate, long expectedVersion) {
                            tx.save(aggregate, expectedVersion);
                        }

                        @Override
                        public Optional<String> claimOwner(String namespace, String key) {
                            return tx.claimOwner(namespace, key);
                        }

                        @Override
                        public void claim(String namespace, String key, String ownerId) {
                            tx.claim(namespace, key, ownerId);
                        }
                    }));
                }

                @Override
                public <T> T readOnly(Function<ReadRepository, T> work) {
                    return f.db.readOnly(tx -> work.apply(new ReadRepository() {
                        @Override
                        public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                            return tx.find(type, id);
                        }

                        @Override
                        public <A extends Aggregate> Map<String, A> findAll(Class<A> type, Collection<String> ids) {
                            if (type == TradeOrder.class) {
                                metrics[2]++;
                            }
                            return tx.findAll(type, ids);
                        }

                        @Override
                        public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query q) {
                            if (type == PaymentOrder.class) {
                                metrics[0]++;
                            }
                            if (type == RefundOrder.class) {
                                metrics[1]++;
                            }
                            return tx.query(type, q);
                        }

                        @Override
                        public Optional<String> claimOwner(String namespace, String key) {
                            return tx.claimOwner(namespace, key);
                        }
                    }));
                }
            };
            var probedRecon = new ReconciliationCases(
                    new CaseSupport(instrumentedUow, f.json, f.s.security, f.time, f.s.settings));

            f.time.value = Instant.parse("2026-11-26T10:30:00Z");
            var offer = f.offer(1, 1, 20);
            var ord = f.order(offer.id(), 3);
            var payPending = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ord.id(), "TEST"));
            var pNov26 = f.pay.testConfirm(FINANCE, f.key(), new TestPaymentRequestDTO(
                    payPending.id(), payPending.amountCents(), payPending.payeeRef(), "TX_NOV26_EDGE"));

            // Invoice reject -> partial refund -> resubmit net amount -> issue -> second partial refund -> red-flush -> reissue
            var inv1 = f.invoices.request(BUYER, f.key(), new InvoiceRequestCreateRequestDTO(
                    ord.id(), null, "NORMAL", "ENTERPRISE", "旧抬头", "91330100MA27X22222", "", "", "", "", ""));
            f.invoices.reject(FINANCE, f.key(), new InvoiceRejectRequestDTO(inv1.id(), "税号不符"));

            f.time.value = Instant.parse("2026-11-27T15:20:00Z");
            var as1 = f.refund(ord, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(as1.id(), true, "退1件"));
            var rfPending = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(as1.id()));
            var rfNov27 = f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rfPending.id(), "RF_NOV27_EDGE", rfPending.amountCents()));

            var inv2 = f.invoices.request(BUYER, f.key(), new InvoiceRequestCreateRequestDTO(
                    ord.id(), null, "NORMAL", "ENTERPRISE", "正确抬头", "91330100MA27X33333", "ok@b.com", "", "", "", ""));
            assertEquals(ord.totalCents() - rfNov27.amountCents(), inv2.amountCents());
            f.invoices.issue(FINANCE, f.key(),
                    new InvoiceIssueRequestDTO(inv2.id(), "BLUE-EDGE-001", f.invoicePdf(FINANCE).id()));

            var as2 = f.refund(ord, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(as2.id(), true, "再退1件"));
            var rf2 = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(as2.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rf2.id(), "RF_NOV27_EDGE_2", rf2.amountCents()));
            assertEquals("RED_FLUSH_REQUIRED", f.get(InvoiceRequest.class, inv2.id()).state());

            var redPdf = f.invoicePdf(FINANCE);
            assertBizError("RED_FLUSH_INVOICE_NO_DUPLICATE", () -> f.invoices.markRedFlushed(FINANCE, f.key(),
                    new InvoiceMarkRedFlushedRequestDTO(inv2.id(), "BLUE-EDGE-001", redPdf.id())));
            var flushed = f.invoices.markRedFlushed(FINANCE, f.key(),
                    new InvoiceMarkRedFlushedRequestDTO(inv2.id(), "RED-EDGE-001", redPdf.id(),
                            inv2.amountCents()));
            assertEquals("RED_FLUSHED", flushed.state());
            assertEquals(redPdf.id(), f.evidenceCases.authorizedEvidence(BUYER, redPdf.id()).id());
            assertBizError("NOT_FOUND", () -> f.evidenceCases.authorizedEvidence(OTHER, redPdf.id()));

            var inv3 = f.invoices.request(BUYER, f.key(), new InvoiceRequestCreateRequestDTO(
                    ord.id(), null, "NORMAL", "ENTERPRISE", "重开净额抬头", "91330100MA27X44444", "new@b.com", "", "", "",
                    ""));
            assertEquals(ord.totalCents() - rfNov27.amountCents() - rf2.amountCents(), inv3.amountCents());
            assertEquals("RED-EDGE-001", inv3.redFlushInvoiceNo());

            // Cross-day reconciliation windows: Nov 26 payment & Nov 27 refunds + SUMMARY + mismatch detection
            Instant nov26Start = Instant.parse("2026-11-26T00:00:00Z");
            Instant nov27Start = Instant.parse("2026-11-27T00:00:00Z");
            Instant nov28Start = Instant.parse("2026-11-28T00:00:00Z");

            Arrays.fill(metrics, 0);
            String idemNov26 = f.key();
            var reconNov26 = probedRecon.reconcile(FINANCE, idemNov26, new ReconcileRequestDTO(
                    f.merchant.id(), "T+1-2026-11-26",
                    List.of(new StatementRowRequestDTO("TX_NOV26_EDGE", pNov26.amountCents(), 0, "PAYMENT",
                            "TEST", pNov26.payeeRef(), null, Instant.parse("2026-11-26T10:30:00Z"))),
                    nov26Start, nov27Start, "TEST", pNov26.payeeRef()));
            assertEquals("MATCHED", reconNov26.status());
            assertTrue(metrics[0] >= 1 && metrics[1] >= 1 && metrics[2] == 1);
            assertEquals(0, metrics[3]);
            assertEquals(0, metrics[4]);
            assertEquals(0, metrics[5]);

            Arrays.fill(metrics, 0);
            assertEquals(reconNov26.id(), probedRecon.reconcile(FINANCE, idemNov26, new ReconcileRequestDTO(
                    f.merchant.id(), "T+1-2026-11-26",
                    List.of(new StatementRowRequestDTO("TX_NOV26_EDGE", pNov26.amountCents(), 0, "PAYMENT",
                            "TEST", pNov26.payeeRef(), null, Instant.parse("2026-11-26T10:30:00Z"))),
                    nov26Start, nov27Start, "TEST", pNov26.payeeRef())).id());
            assertEquals(0, metrics[0]);

            var reconNov27 = probedRecon.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    f.merchant.id(), "T+1-2026-11-27",
                    List.of(
                            new StatementRowRequestDTO(null, 0, rfNov27.amountCents(), "REFUND", "TEST",
                                    pNov26.payeeRef(), "RF_NOV27_EDGE", Instant.parse("2026-11-27T15:20:00Z")),
                            new StatementRowRequestDTO(null, 0, rf2.amountCents(), "REFUND", "TEST",
                                    pNov26.payeeRef(), "RF_NOV27_EDGE_2", Instant.parse("2026-11-27T15:20:00Z"))),
                    nov27Start, nov28Start, "TEST", null));
            assertEquals("MATCHED", reconNov27.status());
            assertEquals(2, reconNov27.comparedRefunds());

            var badRefund = probedRecon.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    f.merchant.id(), "T+1-2026-11-27-BAD",
                    List.of(
                            new StatementRowRequestDTO("RF_NOV27_EDGE", 0, rfNov27.amountCents() - 1, "REFUND",
                                    null, null, null, null),
                            new StatementRowRequestDTO("RF_GHOST_999", 0, 100, "REFUND", null, null, null, null)),
                    nov27Start, nov28Start, "TEST", null));
            assertEquals("MISMATCH_DETECTED", badRefund.status());
            assertTrue(badRefund.mismatches().contains("REFUND_AMOUNT_MISMATCH:" + rfNov27.id()));
            assertTrue(badRefund.mismatches().contains("EXTERNAL_REFUND_MISSING:" + rf2.id()));
            assertTrue(badRefund.mismatches().contains("UNKNOWN_EXTERNAL_REFUND:RF_GHOST_999"));
        }
    }
}
