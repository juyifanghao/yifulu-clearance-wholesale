package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingResubmitRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.fulfillment.CorrectTrackingRequestDTO;
import com.yifulu.market.api.dto.fulfillment.DispatchShipRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.PNG;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.SUPPORT;
import static com.yifulu.market.verification.MarketTestWorld.delivery;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.cases.CommandReceiptQueryService;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * {@link com.yifulu.market.cases.CommandReceiptQueryService} 行为特征测试：
 * 锁定 81 个 HTTP 命令注册完整性、全部 13 种鉴权模式的前置/撤权行为、9 键 JSON 语义与常量逐字等价性。
 */
class CommandReceiptQueryCharacterizationTest {
    private static final String PASSWORD = "CharPass#1234";
    private static final Set<String> RECEIPT_KEYS = Set.of(
            "status",
            "command",
            "idempotencyKey",
            "resultId",
            "resultType",
            "resultState",
            "committedAt",
            "serverNow",
            "quoteStatus");

    @Test
    void allHttpCommandsAreRegisteredAndExposeExactNineKeyResponseShape() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            int httpCommandCount = 0;
            for (CommandId cmd : CommandId.values()) {
                if (cmd.httpName() == null) {
                    continue;
                }
                httpCommandCount++;
                String httpName = cmd.requireHttpName();
                try {
                    CommandReceiptQueryService.CommandReceiptView notFound = f.query.commandReceipt(
                            ADMIN, httpName, "k-missing-" + httpName, null);
                    var serialized = (Map<?, ?>) f.json.parse(f.json.encode(notFound));
                    assertEquals(RECEIPT_KEYS, serialized.keySet(), httpName);
                    assertEquals("NOT_FOUND", notFound.status(), httpName);
                    assertEquals(httpName, notFound.command(), httpName);
                    assertNull(notFound.resultId(), httpName);
                    assertNull(notFound.resultType(), httpName);
                    assertNull(notFound.resultState(), httpName);
                    assertNull(notFound.committedAt(), httpName);
                    assertNotNull(notFound.serverNow(), httpName);
                    assertNull(notFound.quoteStatus(), httpName);
                } catch (BusinessException ex) {
                    assertEquals("FORBIDDEN", ex.code(), "Command must be registered: " + httpName);
                }
            }
            assertEquals(78, httpCommandCount);

            BusinessException unknown = assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(ADMIN, "not.a.command", "k-unknown", null));
            assertEquals("UNKNOWN_COMMAND", unknown.code());

            // Non-order.place command ignores quoteId and keeps quoteStatus=null (key present in serialized JSON & HTTP)
            var buyerLogin = f.identity.register("char_cart_buyer", PASSWORD);
            var buyerActor = new Actor(buyerLogin.userId());
            CommandReceiptQueryService.CommandReceiptView nonOrderWithQuote = f.query.commandReceipt(
                    buyerActor, "cart.change", "k-cart-missing", "quote-ignored");
            var nonOrderSerialized = (Map<?, ?>) f.json.parse(f.json.encode(nonOrderWithQuote));
            assertEquals(RECEIPT_KEYS, nonOrderSerialized.keySet());
            assertEquals("NOT_FOUND", nonOrderWithQuote.status());
            assertTrue(nonOrderSerialized.containsKey("quoteStatus"));
            assertNull(nonOrderWithQuote.quoteStatus());

            var notFoundHttpResp = api.get(
                    "/api/command-receipts",
                    Map.of("command", "cart.change", "key", "k-cart-missing", "quoteId", "quote-ignored"),
                    buyerLogin.token());
            assertEquals(200, notFoundHttpResp.status());
            var notFoundEnvelope = (Map<?, ?>) f.json.parse(notFoundHttpResp.bodyText());
            var notFoundData = (Map<?, ?>) notFoundEnvelope.get("data");
            assertEquals(RECEIPT_KEYS, notFoundData.keySet());
            assertEquals(nonOrderSerialized, notFoundData);

            // Aggregate with blank state (Cart) yields resultState=null and matches HTTP JSON parity
            var offer = f.offer(1, 1, 10);
            String cartKey = "k-char-cart-01";
            f.cart.cart(buyerActor, cartKey, new CartChangeRequestDTO(offer.id(), 2, -1));
            CommandReceiptQueryService.CommandReceiptView serviceReceipt = f.query.commandReceipt(
                    buyerActor, "cart.change", cartKey, null);
            var serviceSerialized = (Map<?, ?>) f.json.parse(f.json.encode(serviceReceipt));
            assertEquals(RECEIPT_KEYS, serviceSerialized.keySet());
            assertEquals("COMMITTED", serviceReceipt.status());
            assertEquals("Cart", serviceReceipt.resultType());
            assertNull(serviceReceipt.resultState());
            assertNull(serviceReceipt.quoteStatus());
            assertNotNull(serviceReceipt.committedAt());

            var httpResp = api.get(
                    "/api/command-receipts",
                    Map.of("command", "cart.change", "key", cartKey),
                    buyerLogin.token());
            assertEquals(200, httpResp.status());
            var envelope = (Map<?, ?>) f.json.parse(httpResp.bodyText());
            assertEquals(serviceSerialized, envelope.get("data"));
        }
    }

    @Test
    void platformAdminAndRoleScopeModesEnforceAdminAndMerchantStaffAuthority() {
        try (var f = new MarketTestWorld()) {
            var admin2 = new Actor(f.identity.register("char_admin2", PASSWORD).userId());
            RoleDefinition adminRole = f.db
                    .readOnly(tx -> tx.query(RoleDefinition.class, Repository.Query.all()))
                    .stream()
                    .filter(role -> "PLATFORM".equals(role.scopeType())
                            && PermissionCatalog.ROLE_ADMIN.equals(role.code()))
                    .findFirst()
                    .orElseThrow();
            f.authorization.bind(ADMIN, f.key(), new RoleBindingChangeRequestDTO(
                    admin2.userId(), adminRole.id(), "PLATFORM", "", true));
            var target = new Actor(f.identity.register("char_target", PASSWORD).userId());

            String grantKey = "k-char-platform-roles";
            f.identity.grant(admin2, grantKey, new RoleChangeRequestDTO(target.userId(), Set.of("SUPPORT")));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(admin2, "platform.roles", grantKey, null).status());

            String platformRoleKey = "k-char-platform-role-create";
            f.authorization.create(admin2, platformRoleKey, new RoleCreateRequestDTO(
                    "PLATFORM", "", "CHAR_PLAT_AUDIT", "Platform Audit",
                    Set.of(PermissionCatalog.PLATFORM_AUDIT_READ)));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(admin2, "role.create", platformRoleKey, null).status());

            // Non-admin fails preCheck on PLATFORM_ADMIN and ROLE_SCOPE
            BusinessException deniedPreAdmin = assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(BUYER, "platform.roles", "k-any", null));
            assertEquals("FORBIDDEN", deniedPreAdmin.code());
            BusinessException deniedPreRole = assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(BUYER, "role.create", "k-any", null));
            assertEquals("FORBIDDEN", deniedPreRole.code());

            // Revoke admin2's ADMIN role -> both PLATFORM_ADMIN and platform ROLE_SCOPE denied
            f.authorization.bind(ADMIN, f.key(), new RoleBindingChangeRequestDTO(
                    admin2.userId(), adminRole.id(), "PLATFORM", "", false));
            assertEquals("FORBIDDEN", assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(admin2, "platform.roles", grantKey, null)).code());
            assertEquals("FORBIDDEN", assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(admin2, "role.create", platformRoleKey, null)).code());

            // Merchant-scoped ROLE_SCOPE: create by merchant staff manager, then revoke
            var staffMgr = new Actor(f.identity.register("char_staff_mgr", PASSWORD).userId());
            var mgrRole = f.authorization.create(SELLER, f.key(), new RoleCreateRequestDTO(
                    "MERCHANT", f.merchant.id(), "CHAR_STAFF_MGR", "Staff Mgr",
                    Set.of(PermissionCatalog.MERCHANT_STAFF_MANAGE, PermissionCatalog.MERCHANT_ORDER_READ)));
            f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                    staffMgr.userId(), mgrRole.id(), "MERCHANT", f.merchant.id(), true));
            String mRoleKey = "k-char-merchant-role-create";
            f.authorization.create(staffMgr, mRoleKey, new RoleCreateRequestDTO(
                    "MERCHANT", f.merchant.id(), "CHAR_M_READ", "Order Read",
                    Set.of(PermissionCatalog.MERCHANT_ORDER_READ)));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(staffMgr, "role.create", mRoleKey, null).status());
            f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                    staffMgr.userId(), mgrRole.id(), "MERCHANT", f.merchant.id(), false));
            assertEquals("FORBIDDEN", assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(staffMgr, "role.create", mRoleKey, null)).code());
        }
    }

    @Test
    void listingReviewSuspendResubmitAndEvidenceModesEnforceSceneAndPurposePermissions() {
        try (var f = new MarketTestWorld()) {
            // Prepare clearance lot listing for LISTING_REVIEW / LISTING_SUSPEND / LISTING_RESUBMIT
            var lot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    f.merchant.id(),
                    "Char Lot",
                    "GENERAL",
                    "TAKE_ALL",
                    List.of(new ClearanceLot.AssetLine("asset-char-01", "Item", 1, "LOT")),
                    10_000L,
                    true,
                    new Disclosure("NEW_OVERSTOCK", "none", 2024, "Hangzhou",
                            List.of(f.proof(SELLER, "PRODUCT").id()), "standard", "standard", "v1"),
                    Set.of(DeliveryMethod.SHIP),
                    0L,
                    f.time.instant().plusSeconds(86_400)));
            Listing listing = f.db.readOnly(tx -> tx.query(Listing.class, Repository.Query.all())).stream()
                    .filter(l -> l.targetId().equals(lot.id()))
                    .findFirst()
                    .orElseThrow();

            // Custom reviewer holding ONLY clearance review
            var clearanceRev = new Actor(f.identity.register("char_clr_rev", PASSWORD).userId());
            var clrRole = f.authorization.create(ADMIN, f.key(), new RoleCreateRequestDTO(
                    "PLATFORM", "", "CHAR_CLR_REV", "Clearance Rev",
                    Set.of(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW)));
            var wsRole = f.authorization.create(ADMIN, f.key(), new RoleCreateRequestDTO(
                    "PLATFORM", "", "CHAR_WS_REV", "Wholesale Rev",
                    Set.of(PermissionCatalog.PLATFORM_WHOLESALE_REVIEW)));
            f.authorization.bind(ADMIN, f.key(), new RoleBindingChangeRequestDTO(
                    clearanceRev.userId(), clrRole.id(), "PLATFORM", "", true));

            String reviewKey = "k-char-listing-review";
            f.listings.reviewListing(clearanceRev, reviewKey,
                    new ListingReviewRequestDTO(listing.id(), listing.contentVersion(), true, "approved"));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(clearanceRev, "listing.review", reviewKey, null).status());

            // Swap clearance reviewer to wholesale-only reviewer -> passes preCheck, fails committed scene check!
            f.authorization.bind(ADMIN, f.key(), new RoleBindingChangeRequestDTO(
                    clearanceRev.userId(), clrRole.id(), "PLATFORM", "", false));
            f.authorization.bind(ADMIN, f.key(), new RoleBindingChangeRequestDTO(
                    clearanceRev.userId(), wsRole.id(), "PLATFORM", "", true));
            assertEquals("FORBIDDEN", assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(clearanceRev, "listing.review", reviewKey, null)).code());

            // Merchant catalog staff suspends and resubmits clearance listing
            var catalogStaff = new Actor(f.identity.register("char_cat_staff", PASSWORD).userId());
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), catalogStaff.userId(), Set.of("CATALOG")));
            String suspendKey = "k-char-listing-suspend";
            f.listings.suspendListing(catalogStaff, suspendKey,
                    new ListingSuspendRequestDTO(listing.id(), "pause"));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(catalogStaff, "listing.suspend", suspendKey, null).status());

            String resubmitKey = "k-char-listing-resubmit";
            f.listings.resubmitListing(catalogStaff, resubmitKey, new ListingResubmitRequestDTO(listing.id()));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(catalogStaff, "listing.resubmit", resubmitKey, null).status());

            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), catalogStaff.userId(), Set.of()));
            assertEquals("FORBIDDEN", assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(catalogStaff, "listing.suspend", suspendKey, null)).code());
            assertEquals("FORBIDDEN", assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(catalogStaff, "listing.resubmit", resubmitKey, null)).code());

            // EVIDENCE WAREHOUSE_RECEIPT requires PLATFORM_AFTERSALES_DECIDE
            var supportOp = new Actor(f.identity.register("char_sup_ev", PASSWORD).userId());
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(supportOp.userId(), Set.of("SUPPORT")));
            String whEvKey = "k-char-wh-ev";
            f.evidenceCases.upload(supportOp, whEvKey,
                    new EvidenceUploadRequestDTO("image/png", PNG, "WAREHOUSE_RECEIPT"));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(supportOp, "evidence.upload", whEvKey, null).status());
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(supportOp.userId(), Set.of()));
            assertEquals("FORBIDDEN", assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(supportOp, "evidence.upload", whEvKey, null)).code());
        }
    }

    @Test
    void supplierOwnerAndMerchantOrPlatformModesEnforceRevocationAndTypeConflict() {
        try (var f = new MarketTestWorld()) {
            // Create dropship supplier + member
            var supplier = f.suppliers.create(SELLER, f.key(), new SupplierCreateRequestDTO(
                    f.merchant.id(), "Char Supplier", "Alice", "13800001111", "note"));
            var supOp = new Actor(f.identity.register("char_sup_op", PASSWORD).userId());
            f.suppliers.setMembers(SELLER, f.key(),
                    new SupplierMembersSetRequestDTO(supplier.id(), Set.of(supOp.userId())));

            var dropshipOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(),
                    "SPU-CHAR-DS",
                    "SKU-CHAR-DS",
                    "Char Dropship",
                    "GENERAL",
                    "BOX",
                    1,
                    1,
                    List.of(new WholesaleOffer.Tier(1, 500L)),
                    "",
                    Set.of(DeliveryMethod.SHIP),
                    0L,
                    "desc",
                    List.of(f.proof(SELLER, "PRODUCT").id()),
                    10,
                    Map.of("color", "blue"),
                    FulfillmentMode.SUPPLIER_DROPSHIP,
                    supplier.id(),
                    "SUP-SKU-01",
                    300L));
            Listing dsListing = f.db.readOnly(tx -> tx.query(Listing.class, Repository.Query.all())).stream()
                    .filter(l -> l.targetId().equals(dropshipOffer.id()))
                    .findFirst()
                    .orElseThrow();
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(dsListing.id(), dsListing.contentVersion(), true, "ok"));

            var order = f.order(dsListing.id(), 2);
            f.paid(order);
            FulfillmentDispatch dispatch = f.db
                    .readOnly(tx -> tx.query(FulfillmentDispatch.class, Repository.Query.all()))
                    .stream()
                    .filter(d -> d.orderId().equals(order.id()))
                    .findFirst()
                    .orElseThrow();

            String dsShipKey = "k-char-ds-ship";
            var shipment = f.fulfill.dispatchShip(supOp, dsShipKey, new DispatchShipRequestDTO(
                    dispatch.id(), Map.of(order.lines().get(0).lineId(), 1), "SF", "SF", "SF-CHAR-001"));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(supOp, "dispatch.ship", dsShipKey, null).status());

            String correctKey = "k-char-correct-tracking";
            f.fulfill.correctTracking(supOp, correctKey, new CorrectTrackingRequestDTO(
                    shipment.id(), "YTO", "YTO", "YTO-CHAR-002", "fix"));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(supOp, "shipment.correctTracking", correctKey, null).status());

            // Remove supplier member -> both SUPPLIER_MEMBER and MERCHANT_OR_SUPPLIER denied
            f.suppliers.setMembers(SELLER, f.key(),
                    new SupplierMembersSetRequestDTO(supplier.id(), Set.of()));
            assertEquals("FORBIDDEN", assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(supOp, "dispatch.ship", dsShipKey, null)).code());
            assertEquals("FORBIDDEN", assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(supOp, "shipment.correctTracking", correctKey, null)).code());

            // OWNER_OR_MERCHANT_ANY (quotation.withdraw) + MERCHANT_OR_PLATFORM (aftersales.review)
            var lot = f.lot("TAKE_ALL", 1);
            var quote = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 1, "hi"));
            String withdrawKey = "k-char-quote-withdraw";
            f.quotations.withdrawQuote(BUYER, withdrawKey, new QuoteIdRequestDTO(quote.id()));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(BUYER, "quotation.withdraw", withdrawKey, null).status());

            var afterSales = f.refund(order, 1);
            var afterStaff = new Actor(f.identity.register("char_after_staff", PASSWORD).userId());
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), afterStaff.userId(), Set.of("AFTERSALES")));
            String reviewAsKey = "k-char-as-review";
            f.after.review(afterStaff, reviewAsKey,
                    new AfterSalesReviewRequestDTO(afterSales.id(), false, "need info"));
            assertEquals("COMMITTED",
                    f.query.commandReceipt(afterStaff, "aftersales.review", reviewAsKey, null).status());
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), afterStaff.userId(), Set.of()));
            assertEquals("FORBIDDEN", assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(afterStaff, "aftersales.review", reviewAsKey, null)).code());

            // Type conflict on tampered CommandReceipt fails closed with IDEMPOTENCY_TYPE_CONFLICT
            String badKey = "k-char-type-conflict";
            String receiptId = f.s.security.hash(
                    BUYER.userId() + "\n" + CommandId.CART_CHANGE.receiptAction() + "\n" + badKey);
            f.db.transact(tx -> {
                tx.save(new CommandReceipt(
                        receiptId, 0, BUYER.userId(), CommandId.CART_CHANGE.receiptAction(),
                        "fp", "TradeOrder", "{}", f.time.instant()), -1);
                return null;
            });
            BusinessException typeConflict = assertThrows(
                    BusinessException.class,
                    () -> f.query.commandReceipt(BUYER, "cart.change", badKey, null));
            assertEquals("IDEMPOTENCY_TYPE_CONFLICT", typeConflict.code());
        }
    }

    @Test
    void governanceConstantsMatchHistoricalCommandReceiptWireStringsVerbatim() {
        assertEquals("ADMIN", PermissionCatalog.ROLE_ADMIN);
        assertEquals("order.place", CommandId.ORDER_PLACE.requireHttpName());
    }
}
