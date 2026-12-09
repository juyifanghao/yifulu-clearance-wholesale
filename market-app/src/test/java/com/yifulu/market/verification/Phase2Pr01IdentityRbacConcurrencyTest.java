package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.*;
import com.yifulu.market.cases.Commands.*;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class Phase2Pr01IdentityRbacConcurrencyTest {

    private static void assertBizError(String expectedCode, org.junit.jupiter.api.function.Executable executable) {
        BusinessException ex = assertThrows(BusinessException.class, executable);
        assertEquals(expectedCode, ex.code());
    }

    @Test
    void quotationIssueBlocksSelfApproval() {
        try (var f = new MarketTestWorld()) {
            var staffReg = f.identity.register("pr01_quote_staff", "SafePass_123456!");
            Actor staff = new Actor(staffReg.userId());
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChange(f.merchant.id(), staff.userId(), Set.of("CATALOG")));

            var lot = f.lot("PIECE", 5);
            var quote = f.quotations.requestQuote(staff, f.key(),
                    new QuoteRequest(lot.id(), 2, "staff buying clearance"));

            assertBizError("SELF_APPROVAL_FORBIDDEN", () -> f.quotations.issueQuote(
                    staff, f.key(), new QuoteIssue(quote.id(), 100L, f.time.instant().plusSeconds(3600))));
        }
    }

    @Test
    void receiptReplayRevalidatesMakerCheckerSubsetGrantAndModeA() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 20);

            // 1. testConfirm enforces Maker-Checker on first execution and replay
            var ordTest = f.order(offer.id(), 1);
            var payTest = f.pay.create(BUYER, f.key(), new PaymentCreate(ordTest.id(), "TEST"));
            f.identity.grant(ADMIN, f.key(), new RoleChange(SELLER.userId(), Set.of("FINANCE")));
            assertBizError("MAKER_CHECKER_REQUIRED", () -> f.pay.testConfirm(
                    SELLER, f.key(),
                    new TestPayment(payTest.id(), payTest.amountCents(), payTest.payeeRef(), "t-self")));
            f.identity.grant(ADMIN, f.key(), new RoleChange(SELLER.userId(), Set.of()));

            String testConfirmKey = f.key();
            var confirmedTest = f.pay.testConfirm(
                    FINANCE, testConfirmKey,
                    new TestPayment(payTest.id(), payTest.amountCents(), payTest.payeeRef(), "t-ok-1"));
            assertEquals("SUCCEEDED", confirmedTest.state());

            // 2. verifyBank + invoice.issue + refund.confirm receipts recorded by independent FINANCE
            f.makeSelfOperated();
            var ordBank = f.order(offer.id(), 2);
            var payBank = f.pay.create(BUYER, f.key(), new PaymentCreate(ordBank.id(), "BANK"));
            var voucherEv = List.of(f.proof(BUYER, "PAYMENT").id());
            var voucher = f.pay.voucher(BUYER, f.key(), new VoucherSubmit(payBank.id(), voucherEv, "bank slip"));
            String verifyBankKey = f.key();
            var verifyCmd = new BankVerify(voucher.id(), true, "BANK-PR01-1", ordBank.totalCents(), ordBank.payeeRef(),
                    f.time.instant());
            f.pay.verifyBank(FINANCE, verifyBankKey, verifyCmd);

            var invReq = f.invoices.request(BUYER, f.key(),
                    new InvoiceRequestCreate(ordBank.id(), null, "NORMAL", "PERSONAL", "Buyer", "", "", "", "", "",
                            ""));
            var invPdf = f.invoicePdf(FINANCE);
            String issueInvKey = f.key();
            var issueInvCmd = new InvoiceIssue(invReq.id(), "INV-PR01-BLUE", invPdf.id());
            f.invoices.issue(FINANCE, issueInvKey, issueInvCmd);

            String lineId = ordBank.lines().get(0).lineId();
            var after = f.after.open(BUYER, f.key(),
                    new AfterSalesOpen(ordBank.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "cancel 1",
                            List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "ok"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
            String confirmRefKey = f.key();
            var confirmRefCmd = new RefundConfirm(refund.id(), "REF-PR01-1", refund.amountCents());
            f.after.confirmRefund(FINANCE, confirmRefKey, confirmRefCmd);

            // Now FINANCE joins target merchant -> replaying prior finance receipts MUST fail Maker-Checker!
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChange(f.merchant.id(), FINANCE.userId(), Set.of("CATALOG")));
            assertBizError("MAKER_CHECKER_REQUIRED", () -> f.pay.testConfirm(
                    FINANCE, testConfirmKey,
                    new TestPayment(payTest.id(), payTest.amountCents(), payTest.payeeRef(), "t-ok-1")));
            assertBizError("MAKER_CHECKER_REQUIRED", () -> f.pay.verifyBank(FINANCE, verifyBankKey, verifyCmd));
            assertBizError("MAKER_CHECKER_REQUIRED", () -> f.invoices.issue(FINANCE, issueInvKey, issueInvCmd));
            assertBizError("MAKER_CHECKER_REQUIRED",
                    () -> f.after.confirmRefund(FINANCE, confirmRefKey, confirmRefCmd));
            f.merchantCases.member(SELLER, f.key(), new MemberChange(f.merchant.id(), FINANCE.userId(), Set.of()));

            // 3. Delegated merchant staff manager narrowed -> subset grant re-checked on receipt replay
            var mgrReg = f.identity.register("pr01_sub_mgr", "SafePass_123456!");
            var subTargetReg = f.identity.register("pr01_sub_target", "SafePass_123456!");
            Actor mgr = new Actor(mgrReg.userId());
            RoleDefinition fullMgrRole = f.authorization.create(SELLER, f.key(),
                    new RoleCreate("MERCHANT", f.merchant.id(), "HR_SHIP", "HR + Ship",
                            Set.of("merchant.staff.manage", "merchant.inventory.read", "merchant.order.read",
                                    "merchant.order.ship", "merchant.pickup.verify")));
            RoleDefinition narrowMgrRole = f.authorization.create(SELLER, f.key(),
                    new RoleCreate("MERCHANT", f.merchant.id(), "HR_ONLY", "HR Only",
                            Set.of("merchant.staff.manage")));
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChange(mgr.userId(), fullMgrRole.id(), "MERCHANT", f.merchant.id(), true));

            String roleCreateKey = f.key();
            var roleCreateCmd = new RoleCreate("MERCHANT", f.merchant.id(), "SUB_SHIP", "Ship subrole",
                    Set.of("merchant.order.ship"));
            RoleDefinition subRole = f.authorization.create(mgr, roleCreateKey, roleCreateCmd);

            String roleBindKey = f.key();
            var roleBindCmd = new RoleBindingChange(subTargetReg.userId(), subRole.id(), "MERCHANT", f.merchant.id(),
                    true);
            f.authorization.bind(mgr, roleBindKey, roleBindCmd);

            String memberGrantKey = f.key();
            var memberGrantCmd = new MemberChange(f.merchant.id(), subTargetReg.userId(), Set.of("FULFILLMENT"));
            f.merchantCases.member(mgr, memberGrantKey, memberGrantCmd);

            // Narrow mgr to HR_ONLY (retains merchant.staff.manage, loses merchant.order.ship / FULFILLMENT)
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChange(mgr.userId(), fullMgrRole.id(), "MERCHANT", f.merchant.id(), false));
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChange(mgr.userId(), narrowMgrRole.id(), "MERCHANT", f.merchant.id(), true));

            assertBizError("PRIVILEGE_ESCALATION_FORBIDDEN",
                    () -> f.authorization.create(mgr, roleCreateKey, roleCreateCmd));
            assertBizError("PRIVILEGE_ESCALATION_FORBIDDEN",
                    () -> f.authorization.bind(mgr, roleBindKey, roleBindCmd));
            assertBizError("PRIVILEGE_ESCALATION_FORBIDDEN",
                    () -> f.merchantCases.member(mgr, memberGrantKey, memberGrantCmd));

            // Also verify role.update replay when role was narrowed by mgr, mgr lost permission, and owner restored role!
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChange(mgr.userId(), fullMgrRole.id(), "MERCHANT", f.merchant.id(), true));
            String roleUpdateKey = f.key();
            var roleUpdateCmd = new RoleUpdate(subRole.id(), "Narrowed subrole", Set.of("merchant.staff.manage"), true);
            f.authorization.update(mgr, roleUpdateKey, roleUpdateCmd);
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChange(mgr.userId(), fullMgrRole.id(), "MERCHANT", f.merchant.id(), false));
            f.authorization.update(SELLER, f.key(),
                    new RoleUpdate(subRole.id(), "Restored ship subrole", Set.of("merchant.order.ship"), true));
            assertBizError("PRIVILEGE_ESCALATION_FORBIDDEN",
                    () -> f.authorization.update(mgr, roleUpdateKey, roleUpdateCmd));

            // 4. Mode-A scene/sellerType disabled -> clearance create, listing review & merchant review replays fail closed
            String createLotKey = f.key();
            var template = f.lot("PIECE", 2);
            var createLotCmd = new ClearanceCreate(f.merchant.id(), "Replay Lot", "EQUIPMENT", "PIECE",
                    List.of(new ClearanceLot.AssetLine("asset-replay-1", "Pump", 2, "unit")),
                    2000, true, template.disclosure(), Set.of(DeliveryMethod.SHIP), 0, template.expiresAt());
            var replayLot = f.listings.clearance(SELLER, createLotKey, createLotCmd);
            String reviewLotKey = f.key();
            var reviewLotCmd = new ListingReview(replayLot.id(), replayLot.version(), true, "approved");
            f.listings.reviewListing(REVIEWER, reviewLotKey, reviewLotCmd);

            var wholesaleOnly = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72),
                    Set.of(MarketScene.WHOLESALE), Set.of(SellerType.SELF_OPERATED), false);
            var modeAFixture = new MarketTestWorld(f.db, wholesaleOnly);
            assertBizError("SCENE_NOT_ENABLED",
                    () -> modeAFixture.listings.clearance(SELLER, createLotKey, createLotCmd));
            assertBizError("SCENE_NOT_ENABLED",
                    () -> modeAFixture.listings.reviewListing(REVIEWER, reviewLotKey, reviewLotCmd));

            // 5. PC_STOREFRONT_ENABLED=false blocks anonymous /api/auth/register while allowing ADMIN provisioning
            var modeARouter = new com.yifulu.market.trigger.ApiRouter(
                    modeAFixture.s, modeAFixture.identity, modeAFixture.fulfill, modeAFixture.suppliers,
                    modeAFixture.evidenceCases, modeAFixture.query, modeAFixture.jobs, modeAFixture.commands);
            var anonRegRes = modeARouter.handle(new com.yifulu.market.api.Transport.Request(
                    "POST", "/api/auth/register", Map.of(), Map.of(),
                    "{\"login\":\"anon_modea_buyer\",\"password\":\"SafePass_123456!\"}", "127.0.0.1"));
            assertEquals(403, anonRegRes.status());
            assertTrue(new String(anonRegRes.body(), java.nio.charset.StandardCharsets.UTF_8)
                    .contains("PC_STOREFRONT_DISABLED"));

            String adminToken = modeAFixture.s.security.token();
            modeAFixture.db.transact(tx -> {
                modeAFixture.s.userSessionStore().insert(new com.yifulu.market.domain.identity.model.aggregate.Session(
                        modeAFixture.s.security.hash(adminToken), 0, ADMIN.userId(),
                        modeAFixture.time.instant().plusSeconds(3600), false));
                return null;
            });
            var adminRegRes = modeARouter.handle(new com.yifulu.market.api.Transport.Request(
                    "POST", "/api/auth/register", Map.of(),
                    Map.of("authorization", "Bearer " + adminToken),
                    "{\"login\":\"staff_provisioned_modea\",\"password\":\"SafePass_123456!\"}", "127.0.0.1"));
            assertEquals(200, adminRegRes.status());
        }
    }

    @Test
    void checkoutEnforcesCategoryActiveSupplierBindingAndStorefrontPickupAuthority() {
        try (var f = new MarketTestWorld()) {
            // 1. Category disabled between preview and place
            var offer = f.offer(1, 1, 20);
            var catQuote = f.checkout.preview(BUYER, f.key(),
                    new Preview(List.of(new Selection(offer.id(), 2, "")), delivery("SHIP")));
            f.merchantCases.saveCategory(REVIEWER, f.key(),
                    new CategorySave("GENERAL", "General", "", Set.of(MarketScene.WHOLESALE), 1, false));
            assertBizError("CATEGORY_NOT_ALLOWED",
                    () -> f.checkout.place(BUYER, f.key(), new PlaceOrder(catQuote.id())));
            f.merchantCases.saveCategory(REVIEWER, f.key(),
                    new CategorySave("GENERAL", "General", "", Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE), 1,
                            true));

            // 2. Supplier mutated between preview and place triggers re-preview via boundVersions
            Supplier sup = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreate(f.merchant.id(), "Factory A", "Contact", "13800000000", ""));
            var img = f.proof(SELLER, "PRODUCT");
            var dropOffer = f.listings.wholesale(SELLER, f.key(),
                    new WholesaleCreate(f.merchant.id(), "spu-drop-b10", "sku-drop-b10", "Dropship Box", "GENERAL",
                            "box", 1, 1, List.of(new WholesaleOffer.Tier(1, 500)), "", Set.of(DeliveryMethod.SHIP), 0,
                            "desc", List.of(img.id()), 15, Map.of(), FulfillmentMode.SUPPLIER_DROPSHIP.name(),
                            sup.id(), "sup-sku-1", 300L));
            f.listings.reviewListing(REVIEWER, f.key(), new ListingReview(dropOffer.id(), 0, true, "ok"));

            var dropQuote = f.checkout.preview(BUYER, f.key(),
                    new Preview(List.of(new Selection(dropOffer.id(), 1, "")), delivery("SHIP")));
            f.suppliers.update(SELLER, f.key(),
                    new SupplierUpdate(sup.id(), "Factory A Renamed", "Contact", "13800000001", "changed"));
            assertBizError("CHECKOUT_CHANGED_REPREVIEW",
                    () -> f.checkout.place(BUYER, f.key(), new PlaceOrder(dropQuote.id())));

            // 3. Initial empty Storefront pickupAddress -> saveStorefront invalidates stale quote, and non-empty
            // Storefront pickupAddress cannot be overridden by client address
            var pickupOffer = f.listings.wholesale(SELLER, f.key(),
                    new WholesaleCreate(f.merchant.id(), "spu-pk", "sku-pk", "Pickup Goods", "GENERAL", "box", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 600)), "",
                            Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 100, "desc", List.of(img.id()), 10));
            f.listings.reviewListing(REVIEWER, f.key(), new ListingReview(pickupOffer.id(), 0, true, "ok"));

            var preStorefrontQuote = f.checkout.preview(BUYER, f.key(),
                    new Preview(List.of(new Selection(pickupOffer.id(), 1, "")),
                            new Delivery(DeliveryMethod.PICKUP, "Buyer Zhang", "13912345678", "买家早期临时地址")));
            f.merchantCases.saveStorefront(SELLER, f.key(),
                    new StorefrontSave(f.merchant.id(), "Official Shop", "", "intro", "400-800",
                            "杭州市萧山区官方仓库1号自提门"));
            assertBizError("CHECKOUT_CHANGED_REPREVIEW",
                    () -> f.checkout.place(BUYER, f.key(), new PlaceOrder(preStorefrontQuote.id())));

            var forgedDelivery = new Delivery(DeliveryMethod.PICKUP, "Buyer Zhang", "13912345678", "买家伪造任意地址");
            var pkQuote = f.checkout.preview(BUYER, f.key(),
                    new Preview(List.of(new Selection(pickupOffer.id(), 1, "")), forgedDelivery));
            assertEquals("杭州市萧山区官方仓库1号自提门", pkQuote.delivery().address());

            // Merchant adds an active PickupPoint before buyer places order -> old no-point quote must be rejected
            f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new PickupPointCreate(f.merchant.id(), "萧山自提点", "萧山路88号", "13900002222", "9:00-18:00"));
            assertBizError("PICKUP_POINT_REQUIRED",
                    () -> f.checkout.place(BUYER, f.key(), new PlaceOrder(pkQuote.id())));
        }
    }

    @Test
    void suspendedMerchantAllowsStaffAndSupplierUnbindThenDeleteAndBlocksStockOrAcceptingAppointments() {
        try (var f = new MarketTestWorld()) {
            var staffReg = f.identity.register("pr01_susp_staff", "SafePass_123456!");
            var supMemberReg = f.identity.register("pr01_sup_member", "SafePass_123456!");
            Actor staffActor = new Actor(staffReg.userId());
            Actor supMemberActor = new Actor(supMemberReg.userId());

            f.merchantCases.member(SELLER, f.key(),
                    new MemberChange(f.merchant.id(), staffActor.userId(), Set.of("CATALOG")));
            Supplier sup = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreate(f.merchant.id(), "Sub Factory", "Li", "13700001111", ""));
            f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSet(sup.id(), Set.of(supMemberActor.userId())));

            var offer = f.offer(1, 1, 10);
            var lot = f.lot("PIECE", 3);
            var apt = f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreate(lot.id(), f.time.instant().plusSeconds(600), "view before suspend"));

            // Suspend merchant & disable supplier
            f.suppliers.setState(SELLER, f.key(), new SupplierStateChange(sup.id(), "DISABLED", "pause supplier"));
            f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new MerchantStatusReason(f.merchant.id(), "compliance check"));

            // Suspended merchant cannot adjust stock or accept appointments
            assertBizError("MERCHANT_NOT_ACTIVE",
                    () -> f.inventory.stock(SELLER, f.key(), new StockAdjust(offer.id(), 0, 5, "add while suspended")));
            assertBizError("MERCHANT_NOT_ACTIVE",
                    () -> f.appointments.appointmentReply(SELLER, f.key(),
                            new AppointmentReply(apt.id(), "accept while suspended", true)));
            // Declining an appointment while suspended remains allowed
            assertEquals("DECLINED", f.appointments.appointmentReply(SELLER, f.key(),
                    new AppointmentReply(apt.id(), "cannot host while suspended", false)).state());

            // Adding a new staff member while suspended is still blocked
            var extraReg = f.identity.register("pr01_extra_staff", "SafePass_123456!");
            assertBizError("MERCHANT_NOT_ACTIVE",
                    () -> f.merchantCases.member(SELLER, f.key(),
                            new MemberChange(f.merchant.id(), extraReg.userId(), Set.of("CATALOG"))));
            assertBizError("MERCHANT_NOT_ACTIVE",
                    () -> f.suppliers.setMembers(SELLER, f.key(),
                            new SupplierMembersSet(sup.id(), Set.of(supMemberActor.userId(), extraReg.userId()))));

            // Removing existing staff / supplier member while merchant is SUSPENDED succeeds and unblocks self-delete!
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChange(f.merchant.id(), staffActor.userId(), Set.of()));
            f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSet(sup.id(), Set.of()));

            assertFalse(f.identity.deleteAccount(staffActor, f.key(), new AccountDelete("DELETE")).enabled());
            assertFalse(f.identity.deleteAccount(supMemberActor, f.key(), new AccountDelete("DELETE")).enabled());
        }
    }

    @Test
    void wechatConcurrentFirstLoginRecoversFromUniqueClaimConflict() {
        try (var f = new MarketTestWorld()) {
            var firstCalled = new java.util.concurrent.atomic.AtomicBoolean(false);
            var raceUow = new com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork.DelegatingUnitOfWork(f.db) {
                @Override
                public <T> T transact(java.util.function.Function<com.yifulu.market.domain.shared.Repository, T> work) {
                    return f.db.transact(tx -> work.apply(new com.yifulu.market.domain.shared.Repository() {
                        @Override
                        public <A extends com.yifulu.market.domain.shared.Aggregate> Optional<A> find(Class<A> type,
                                String id) {
                            return tx.find(type, id);
                        }
                        @Override
                        public <A extends com.yifulu.market.domain.shared.Aggregate> List<A> query(Class<A> type,
                                Query query) {
                            return tx.query(type, query);
                        }
                        @Override
                        public Optional<String> claimOwner(String namespace, String key) {
                            return tx.claimOwner(namespace, key);
                        }
                        @Override
                        public <A extends com.yifulu.market.domain.shared.Aggregate> Optional<A> findForUpdate(
                                Class<A> type, String id) {
                            return tx.findForUpdate(type, id);
                        }
                        @Override
                        public void save(com.yifulu.market.domain.shared.Aggregate aggregate, long expectedVersion) {
                            tx.save(aggregate, expectedVersion);
                        }
                        @Override
                        public void claim(String namespace, String key, String ownerId) {
                            if ("wechatOpenId".equals(namespace) && firstCalled.compareAndSet(false, true)) {
                                f.db.transact(innerTx -> {
                                    var winner = new UserAccount("usr_wx_winner", 0,
                                            "wx_" + key.substring(0, 32), "", "openid_race_001", Set.of(), true);
                                    innerTx.claim("wechatOpenId", key, winner.id());
                                    innerTx.save(winner, -1);
                                    return null;
                                });
                                throw new BusinessException("UNIQUE_CLAIM_CONFLICT");
                            }
                            tx.claim(namespace, key, ownerId);
                        }
                        @Override
                        public void releaseClaim(String namespace, String key, String ownerId) {
                            tx.releaseClaim(namespace, key, ownerId);
                        }
                    }));
                }

                @Override
                public <T> T readOnly(
                        java.util.function.Function<com.yifulu.market.domain.shared.ReadRepository, T> work) {
                    return f.db.readOnly(work);
                }
            };
            var raceSupport = new CaseSupport(raceUow, f.json, f.s.security, f.time, Settings.local());
            var raceAuth = new AuthorizationCases(raceSupport);
            var wxIdentity = new IdentityCases(raceSupport,
                    new com.yifulu.market.domain.shared.adapter.port.WechatIdentityPort() {
                        @Override
                        public boolean configured() {
                            return true;
                        }
                        @Override
                        public String exchangeCode(String code) {
                            return "openid_race_001";
                        }
                    }, raceAuth);

            var res = wxIdentity.wechat("wx_code_second_arriver");
            assertEquals("usr_wx_winner", res.userId());
            assertNotNull(res.token());
        }
    }
}
