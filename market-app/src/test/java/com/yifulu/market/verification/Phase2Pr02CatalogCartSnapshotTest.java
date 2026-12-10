package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.cart.CartBatchChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartItemMutationRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierStateChangeRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.*;
import com.yifulu.market.cases.Commands.*;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.Money;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.time.Duration;
import java.util.*;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class Phase2Pr02CatalogCartSnapshotTest {

    private static void assertBizError(String expectedCode, org.junit.jupiter.api.function.Executable executable) {
        BusinessException ex = assertThrows(BusinessException.class, executable);
        assertEquals(expectedCode, ex.code());
    }

    @Test
    void quotationIssueRejectsSubCentUnitPrice() {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 10);
            var quoteReq = f.quotations.requestQuote(BUYER, f.key(),
                    new QuoteRequestDTO(lot.id(), 10, "bulk clearance negotiation"));
            assertBizError("QUOTE_BELOW_MIN_UNIT_PRICE", () -> f.quotations.issueQuote(
                    SELLER, f.key(), new QuoteIssueRequestDTO(quoteReq.id(), 5L, f.time.instant().plusSeconds(3600))));
            var issued = f.quotations.issueQuote(
                    SELLER, f.key(), new QuoteIssueRequestDTO(quoteReq.id(), 10L, f.time.instant().plusSeconds(3600)));
            assertEquals("ISSUED", issued.state());
            assertEquals(10L, issued.goodsTotalCents());
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void mixedBatchCartAllowsSingleSkuMoqExposesWaivedFlagAndCapsCheckoutAtFifty() {
        try (var f = new MarketTestWorld()) {
            var mix = f.listings.mixed(SELLER, f.key(),
                    new MixedCreateRequestDTO(f.merchant.id(), "QUANTITY", 6, true, "件"));
            var skuOdd = f.offer(5, 2, 100, mix.id(), "件");
            var skuEven = f.offer(6, 2, 100, mix.id(), "件");

            // Odd single-SKU MOQ (qty=5, step=2) must be addable to cart even when policy.waiveSkuMinimum=true
            var c1 = f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(skuOdd.id(), 5, -1, true));
            assertEquals(1, c1.items().size());
            var c2 = f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(skuOdd.id(), 7, c1.version(), true));

            // Only 1 SKU selected with qty=7 >= mix.minimum(6): satisfied=true, waiveSkuMinimum=true, skuMinimumWaived=false
            var g1 = f.query.cartView(BUYER).merchantGroups().get(0);
            var prog1 = g1.mixedProgress().get(0);
            assertTrue(prog1.satisfied());
            assertTrue(prog1.waiveSkuMinimum());
            assertFalse(prog1.skuMinimumWaived());
            assertTrue(g1.canCheckout());

            // Selecting 2nd SKU (skuOdd=6, skuEven=2) sets skuMinimumWaived=true
            var c3 = f.cart.batchCart(BUYER, f.key(), new CartBatchChangeRequestDTO(List.of(
                    new CartItemMutationRequestDTO(skuOdd.id(), 6, null, true),
                    new CartItemMutationRequestDTO(skuEven.id(), 2, null, true)), c2.version()));
            var g2 = f.query.cartView(BUYER).merchantGroups().get(0);
            var prog2 = g2.mixedProgress().get(0);
            assertTrue(prog2.skuMinimumWaived());

            // Decoupled asymmetric offer.id != offer.stockId in cartView
            String imgId = f.proof(SELLER, "PRODUCT").id();
            var asymStock = new InventoryItem("stk_asym_target", 0, f.merchant.id(), 20, 0, 0, true);
            var asymOffer = new WholesaleOffer("off_asym_target", 0, f.merchant.id(), "spu-asym", "sku-asym",
                    "非对称ID批发品", "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 500)), "",
                    Set.of(DeliveryMethod.SHIP), 0, "说明", List.of(imgId), Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                    "PUBLISHED", "approved", f.time.instant(), asymStock.id());
            f.db.transact(tx -> {
                tx.save(asymStock, -1);
                tx.save(asymOffer, -1);
                return null;
            });
            var c4 = f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(asymOffer.id(), 2, c3.version(), true));
            var gAsym = f.query.cartView(BUYER).merchantGroups().get(0);
            var asymLine = gAsym.lines().stream()
                    .filter(row -> asymOffer.id().equals(row.listingId()))
                    .findFirst().orElseThrow();
            assertEquals("非对称ID批发品", asymLine.title());
            assertEquals("OK", asymLine.statusCode());

            // Selecting 51 SKUs in cartView must set canCheckout=false
            var mutations = new ArrayList<CartItemMutationRequestDTO>();
            for (int idx = 0; idx < 49; idx++) {
                var extra = f.offer(1, 1, 10);
                mutations.add(new CartItemMutationRequestDTO(extra.id(), 1, null, true));
            }
            f.cart.batchCart(BUYER, f.key(), new CartBatchChangeRequestDTO(mutations, c4.version()));
            var g52 = f.query.cartView(BUYER).merchantGroups().get(0);
            assertEquals(52, g52.selectedCount());
            assertFalse(g52.canCheckout());
        }
    }

    @Test
    void warehouseModeClearsDropshipResidualsAndHistoricalNullCostOrderIsIsolated() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var sup = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "华东代发厂", "李厂长", "13811112222", ""));
            String imgId = f.proof(SELLER, "PRODUCT").id();

            // 1. Historical null-cost order is NOT polluted by later offer supplierCostCents revision
            var nullCostOffer = f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-nc", "sku-nc", "初始未录底价代发品", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(imgId), 20, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "NC-01", null));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(nullCostOffer.id(), nullCostOffer.version(), true, "通过"));

            var historicalOrder = f.order(nullCostOffer.id(), 2);
            assertNull(historicalOrder.lines().get(0).supplierCostCents());

            // Revise offer to set supplierCostCents = 1350L BEFORE buyer pays historicalOrder
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(nullCostOffer.id(), "补录底价"));
            var suspendedNullCost = f.get(WholesaleOffer.class, nullCostOffer.id());
            var withCostOffer = f.listings.reviseWholesale(SELLER, f.key(), new WholesaleRevise(
                    nullCostOffer.id(), suspendedNullCost.version(), "补录底价后代发品", "说明", List.of(imgId),
                    Set.of(DeliveryMethod.SHIP), 0, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "NC-01", 1350L));
            assertEquals(1350L, withCostOffer.supplierCostCents());

            var pay = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(historicalOrder.id(), "TEST"));
            f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(pay.id(), pay.amountCents(), pay.payeeRef(), "tx-null-cost"));

            var dispatches = f.db.readOnly(tx -> tx.query(FulfillmentDispatch.class, Repository.Query.all()));
            var disp = dispatches.stream().filter(d -> d.orderId().equals(historicalOrder.id())).findFirst()
                    .orElseThrow();
            assertNull(disp.lines().get(0).supplierCostCents());

            // 2. Switching SUPPLIER_DROPSHIP -> COMPANY_WAREHOUSE clears supplierId, supplierSkuCode & supplierCostCents
            var switchedOffer = f.listings.reviseWholesale(SELLER, f.key(), new WholesaleRevise(
                    withCostOffer.id(), withCostOffer.version(), "转自营仓品", "说明", List.of(imgId),
                    Set.of(DeliveryMethod.SHIP), 0, Map.of(), "COMPANY_WAREHOUSE", null, null, null));
            assertEquals("", switchedOffer.supplierId());
            assertEquals("", switchedOffer.supplierSkuCode());
            assertNull(switchedOffer.supplierCostCents());

            assertBizError("WAREHOUSE_SUPPLIER_NOT_ALLOWED", () -> f.listings.wholesale(SELLER, f.key(),
                    new WholesaleCreate(f.merchant.id(), "spu-bad", "sku-bad", "自营误带底价", "GENERAL", "件", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                            List.of(imgId), 10, Map.of(), "COMPANY_WAREHOUSE", null, "RESIDUAL", 500L)));
        }
    }

    @Test
    void tradeOrderSnapshotsSellerTypeForInvoiceIsolationAndUpcastsLegacySnapshots() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 20);

            // 1. Placed under MERCHANT (3P), paid, then merchant converted to SELF_OPERATED -> still 3P for invoice!
            var ord3p = f.order(offer.id(), 1);
            assertEquals("MERCHANT", ord3p.sellerType());
            var pay3p = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ord3p.id(), "TEST"));
            f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(pay3p.id(), pay3p.amountCents(), pay3p.payeeRef(), "t1"));

            f.makeSelfOperated();
            assertBizError("INVOICE_SELF_OPERATED_ONLY", () -> f.invoices.request(BUYER, f.key(),
                    new InvoiceRequestCreateRequestDTO(ord3p.id(), null, "NORMAL", "ENTERPRISE", "杭州采购方有限公司",
                            "91330100MA27XXXXXX", "tax@example.com", "", "", "", "")));

            // 2. Placed under SELF_OPERATED, paid, then merchant converted back to MERCHANT -> still SELF_OPERATED for invoice!
            var ordSelf = f.order(offer.id(), 2);
            var paySelf = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ordSelf.id(), "TEST"));
            f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(paySelf.id(), paySelf.amountCents(), paySelf.payeeRef(), "t2"));

            f.merchantCases.changeSellerType(REVIEWER, f.key(),
                    new MerchantSellerTypeChange(f.merchant.id(), "MERCHANT", "切换回第三方"));
            var inv = f.invoices.request(BUYER, f.key(),
                    new InvoiceRequestCreateRequestDTO(ordSelf.id(), null, "NORMAL", "ENTERPRISE", "杭州采购方有限公司",
                            "91330100MA27XXXXXX", "tax@example.com", "", "", "", ""));
            assertEquals("REQUESTED", inv.state());

            // 3. Legacy JSON without sellerType decodes cleanly and preserves TradeOrderResponseDTO sellerType
            var codec = new StrictJacksonJsonCodec();
            @SuppressWarnings("unchecked")
            var rawMap = new LinkedHashMap<>((Map<String, Object>) codec.parse(codec.encode(ordSelf)));
            assertEquals("SELF_OPERATED", rawMap.get("sellerType"));
            rawMap.remove("sellerType");
            var decodedLegacy = codec.decodeSnapshot(codec.encode(rawMap), TradeOrder.class);
            @SuppressWarnings("unchecked")
            var decodedMap = (Map<String, Object>) codec.parse(codec.encode(decodedLegacy));
            assertEquals("", decodedMap.get("sellerType"));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void disabledCategoryCycleAndDisabledSupplierEnforcedAcrossFullLifecycle() {
        try (var f = new MarketTestWorld()) {
            // 1. Category cycle detection and disabling child of disabled parent
            f.merchantCases.saveCategory(ADMIN, f.key(),
                    new CategorySave("CAT_ROOT", "根类目", "", Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 10,
                            true));
            f.merchantCases.saveCategory(ADMIN, f.key(),
                    new CategorySave("CAT_CHILD", "子类目", "CAT_ROOT",
                            Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 20, true));
            assertBizError("CATEGORY_CYCLE_DETECTED", () -> f.merchantCases.saveCategory(ADMIN, f.key(),
                    new CategorySave("CAT_ROOT", "根类目环路", "CAT_CHILD",
                            Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 10, true)));

            // Disabling parent propagates to child in categoryAllowed, and child can still be saved with enabled=false
            f.merchantCases.saveCategory(ADMIN, f.key(),
                    new CategorySave("CAT_ROOT", "根类目停用", "", Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 10,
                            false));
            boolean childAllowed = f.db.readOnly(tx -> f.s.categoryAllowed(tx, "CAT_CHILD", "WHOLESALE"));
            assertFalse(childAllowed);
            var disabledChild = f.merchantCases.saveCategory(ADMIN, f.key(),
                    new CategorySave("CAT_CHILD", "子类目停用", "CAT_ROOT",
                            Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 20, false));
            assertFalse(disabledChild.enabled());

            // 2. Disabling GENERAL blocks public view, media, cart, cartView, review, reprice, quote, appointment
            var sup = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "直发厂", "赵总", "13900001111", ""));
            String imgId = f.proof(SELLER, "PRODUCT").id();
            var dropOffer = f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-ds", "sku-ds", "代发批发品", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1500)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(imgId), 30, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "DS-01", 900L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(dropOffer.id(), dropOffer.version(), true, "通过"));

            var negLot = f.lot("PIECE", 5);
            var cInit = f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(dropOffer.id(), 2, -1, true));

            // Disable Supplier -> hidden in catalog/detail/media, blocked in cart, flagged in cartView
            f.suppliers.setState(SELLER, f.key(), new SupplierStateChangeRequestDTO(sup.id(), "DISABLED", "暂停合作"));
            assertBizError("NOT_FOUND", () -> f.query.detail(dropOffer.id()));
            assertBizError("NOT_FOUND", () -> f.evidenceCases.publicProductEvidence(dropOffer.id(), imgId));
            assertBizError("SUPPLIER_DISABLED",
                    () -> f.cart.cart(BUYER, f.key(),
                            new CartChangeRequestDTO(dropOffer.id(), 3, cInit.version(), true)));
            var gSupDisabled = f.query.cartView(BUYER).merchantGroups().get(0);
            var lineSupDisabled = gSupDisabled.lines().get(0);
            assertEquals("SUPPLIER_DISABLED", lineSupDisabled.statusCode());
            assertFalse(gSupDisabled.canCheckout());
            f.suppliers.setState(SELLER, f.key(), new SupplierStateChangeRequestDTO(sup.id(), "ACTIVE", "恢复合作"));

            // Disable Category EQUIPMENT (used by Fixture.lot) & GENERAL (used by dropOffer)
            var preQuoteReq = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(negLot.id(), 2, "询价"));
            var preQuoteIssued = f.quotations.issueQuote(SELLER, f.key(),
                    new QuoteIssueRequestDTO(preQuoteReq.id(), 1000L, f.time.instant().plusSeconds(3600)));

            f.merchantCases.saveCategory(ADMIN, f.key(),
                    new CategorySave("EQUIPMENT", "商用设备", "", Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 20,
                            false));
            assertBizError("CATEGORY_NOT_ALLOWED",
                    () -> f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(negLot.id(), 1, "停用类目询价")));
            assertBizError("CATEGORY_NOT_ALLOWED",
                    () -> f.quotations.acceptQuote(BUYER, f.key(), new QuoteIdRequestDTO(preQuoteIssued.id())));
            assertBizError("CATEGORY_NOT_ALLOWED", () -> f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreateRequestDTO(negLot.id(), f.time.instant().plus(Duration.ofHours(2)),
                            "停用类目约看")));

            f.merchantCases.saveCategory(ADMIN, f.key(),
                    new CategorySave("GENERAL", "日用百货", "", Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 10,
                            false));
            assertBizError("NOT_FOUND", () -> f.query.detail(dropOffer.id()));
            assertBizError("CATEGORY_NOT_ALLOWED",
                    () -> f.cart.cart(BUYER, f.key(),
                            new CartChangeRequestDTO(dropOffer.id(), 3, cInit.version(), true)));
            assertBizError("CATEGORY_NOT_ALLOWED", () -> f.listings.reprice(SELLER, f.key(),
                    new Reprice(dropOffer.id(), dropOffer.version(), 1, 1, List.of(new WholesaleOffer.Tier(1, 1600)))));
        }
    }

    @Test
    void assetAndSkuCaseInsensitiveUniquenessTakeAllNegativeStockAndNumericGuards() {
        try (var f = new MarketTestWorld()) {
            // 1. Intra-lot AssetLine case/whitespace duplicate rejected
            var template = f.lot("PIECE", 2);
            assertBizError("DUPLICATE_ASSET", () -> f.listings.clearance(SELLER, f.key(),
                    new ClearanceCreate(f.merchant.id(), "同批重复资产", "EQUIPMENT", "TAKE_ALL",
                            List.of(
                                    new ClearanceLot.AssetLine("ast-dup-1", "冰柜A", 1, "台"),
                                    new ClearanceLot.AssetLine(" AST-DUP-1 ", "冰柜B", 1, "台")),
                            5000L, false, template.disclosure(), Set.of(DeliveryMethod.SHIP), 0,
                            template.expiresAt())));

            // 2. Merchant SKU case/whitespace duplicate rejected
            String imgId = f.proof(SELLER, "PRODUCT").id();
            f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-case", "sku-case-01", "品A", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 500)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(imgId), 10, Map.of(), "COMPANY_WAREHOUSE", null, null, null));
            assertBizError("UNIQUE_CLAIM_CONFLICT", () -> f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-case", " SKU-CASE-01 ", "品B", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 500)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(imgId), 10, Map.of(), "COMPANY_WAREHOUSE", null, null, null)));

            // 3. TAKE_ALL negative stock adjustment rejected so physical assets are never bricked
            var takeAll = f.lot("TAKE_ALL", 3);
            var stock = f.get(InventoryItem.class, takeAll.id());
            assertBizError("TAKE_ALL_CANNOT_REDUCE_STOCK", () -> f.inventory.stock(SELLER, f.key(),
                    new StockAdjustRequestDTO(takeAll.id(), stock.version(), -1, "误盘亏整批清仓")));

            // 4. Boxed null Checks.qty & Money/CheckoutQuote overflow bounds throw 422 BusinessException, not 500 NPE/ArithmeticException
            assertBizError("INVALID_QUANTITY", () -> Checks.qty((Integer) null));
            var paidOffer = f.offer(1, 1, 10);
            var paidOrd = f.order(paidOffer.id(), 1);
            var paidPay = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(paidOrd.id(), "TEST"));
            f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(paidPay.id(), paidPay.amountCents(), paidPay.payeeRef(), "tx-null-qty"));
            String evId = f.proof(BUYER, "AFTERSALES").id();
            Map<String, Integer> nullQtyMap = Collections.singletonMap(paidOrd.lines().get(0).lineId(), null);
            assertBizError("INVALID_QUANTITY", () -> f.after.open(BUYER, f.key(),
                    new AfterSalesOpenRequestDTO(paidOrd.id(), "REFUND_ONLY", nullQtyMap, false, "null qty test",
                            List.of(evId))));
            assertBizError("INVALID_AMOUNT", () -> new Money(9_000_000_000_000L).multiply(2));
            assertBizError("INVALID_AMOUNT", () -> new CheckoutQuote(
                    "cq_ovf", 0, BUYER.userId(), f.merchant.id(), "WHOLESALE", List.of(), List.of(),
                    delivery("SHIP"), 9_000_000_000_001L, 0L, 9_000_000_000_001L, Map.of(), "payee",
                    f.time.instant().plusSeconds(300), false));
        }
    }
}
