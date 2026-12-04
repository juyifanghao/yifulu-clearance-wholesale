package com.yifulu.market.verification;

import static com.yifulu.market.verification.CoreVerification.BUYER;
import static com.yifulu.market.verification.CoreVerification.REVIEWER;
import static com.yifulu.market.verification.CoreVerification.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * {@link com.yifulu.market.cases.SupplierReconciliationQueryService} 行为特征测试：
 * 锁定 JSON 顶层 5 键 / summary 13 键 / row 26 键、缺失成本字段（nullable Long）保留为 null 键、
 * CSV UTF-8 BOM/CRLF/公式注入防转义，以及 HTTP 路由序列化与服务返回值逐字段等价。
 */
public class SupplierReconciliationCharacterizationTest {
    private static final Set<String> TOP_KEYS = Set.of("merchantId", "supplierId", "generatedAt", "summary", "rows");
    private static final Set<String> SUMMARY_KEYS = Set.of(
            "rowCount",
            "orderedQty",
            "shippedQty",
            "receivedQty",
            "refundedQty",
            "pendingAttributionQty",
            "pendingUnshippedQty",
            "shippableQty",
            "netShippedQty",
            "netReceivedQty",
            "estimatedShippedCostCents",
            "estimatedReceivedCostCents",
            "refundedOrderCount");
    private static final Set<String> ROW_KEYS = Set.of(
            "dispatchId",
            "merchantId",
            "supplierId",
            "supplierName",
            "orderId",
            "scene",
            "lineId",
            "title",
            "supplierSkuCode",
            "orderedQty",
            "shippedQty",
            "receivedQty",
            "refundedQty",
            "pendingAttributionQty",
            "pendingUnshippedQty",
            "shippableQty",
            "netShippedQty",
            "netReceivedQty",
            "unitCostCents",
            "shippedCostCents",
            "receivedCostCents",
            "dispatchState",
            "orderState",
            "paymentState",
            "trackingSummary",
            "createdAt");

    private record NonPublicSample(String id) {}

    public static Object nonPublicRecordSample() {
        return new NonPublicSample("secret");
    }

    @Test
    void missingSupplierCostPreservesNullableKeysAsNullAcrossServiceHttpJsonAndCsv() {
        try (var f = new CoreVerification.Fixture()) {
            var router = new ApiRouter(
                    f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs, f.commands);
            var staff = f.identity.register("rec_char_staff", "SafePass#1234");
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), staff.userId(), Set.of("FULFILLMENT")));

            var supplier = f.suppliers.create(SELLER, f.key(), new ScalarRequests.SupplierCreate(
                    f.merchant.id(), "NoCost Supplier", "Bob", "13900001111", "note"));
            var offer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(),
                    "SPU-REC-NULLCOST",
                    "SKU-REC-NULLCOST",
                    "=NullCostDropship",
                    "GENERAL",
                    "BOX",
                    1,
                    1,
                    List.of(new WholesaleOffer.Tier(1, 900L)),
                    "",
                    Set.of(DeliveryMethod.SHIP),
                    0L,
                    "desc",
                    List.of(f.proof(SELLER, "PRODUCT").id()),
                    10,
                    Map.of("grade", "A"),
                    FulfillmentMode.SUPPLIER_DROPSHIP,
                    supplier.id(),
                    "+SUP-SKU",
                    null));
            Listing listing = f.db.readOnly(tx -> tx.query(Listing.class, Repository.Query.all())).stream()
                    .filter(item -> item.targetId().equals(offer.id()))
                    .findFirst()
                    .orElseThrow();
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(listing.id(), listing.contentVersion(), true, "ok"));

            var order = f.order(listing.id(), 3);
            f.paid(order);
            var shipment = f.fulfill.ship(SELLER, f.key(), new ScalarRequests.Ship(
                    order.id(), Map.of(order.lines().get(0).lineId(), 2), "SF", "SF-NULL-1", "", null, "SF"));
            f.fulfill.receive(BUYER, f.key(),
                    new ScalarRequests.Receive(shipment.id(), Map.of(order.lines().get(0).lineId(), 1)));

            var serviceReport = f.query.supplierReconciliation(SELLER, f.merchant.id(), supplier.id(), null, null);

            var httpJsonResp = router.handle(new Request(
                    "GET",
                    "/api/reports/supplier-reconciliation",
                    Map.of("merchantId", f.merchant.id(), "supplierId", supplier.id()),
                    Map.of("authorization", "Bearer " + staff.token()),
                    "",
                    "local"));
            assertEquals(200, httpJsonResp.status());
            var envelope = (Map<?, ?>) f.json.parse(new String(httpJsonResp.body(), StandardCharsets.UTF_8));
            @SuppressWarnings("unchecked")
            var httpData = (Map<String, Object>) envelope.get("data");
            assertEquals(f.json.parse(f.json.encode(serviceReport)), httpData);
            assertEquals(TOP_KEYS, httpData.keySet());

            @SuppressWarnings("unchecked")
            var summary = (Map<String, Object>) httpData.get("summary");
            assertEquals(SUMMARY_KEYS, summary.keySet());
            assertTrue(summary.containsKey("estimatedShippedCostCents"));
            assertTrue(summary.containsKey("estimatedReceivedCostCents"));
            assertNull(summary.get("estimatedShippedCostCents"));
            assertNull(summary.get("estimatedReceivedCostCents"));

            @SuppressWarnings("unchecked")
            var row = (Map<String, Object>) ((List<?>) httpData.get("rows")).get(0);
            assertEquals(ROW_KEYS, row.keySet());
            assertTrue(row.containsKey("unitCostCents"));
            assertTrue(row.containsKey("shippedCostCents"));
            assertTrue(row.containsKey("receivedCostCents"));
            assertNull(row.get("unitCostCents"));
            assertNull(row.get("shippedCostCents"));
            assertNull(row.get("receivedCostCents"));

            var httpCsvResp = router.handle(new Request(
                    "GET",
                    "/api/reports/supplier-reconciliation",
                    Map.of("merchantId", f.merchant.id(), "supplierId", supplier.id(), "format", "csv"),
                    Map.of("authorization", "Bearer " + staff.token()),
                    "",
                    "local"));
            assertEquals(200, httpCsvResp.status());
            String httpCsv = new String(httpCsvResp.body(), StandardCharsets.UTF_8);
            assertEquals(f.query.supplierReconciliationCsv(serviceReport), httpCsv);
            assertTrue(httpCsv.startsWith("\uFEFFdispatchId,"));
            assertTrue(httpCsv.contains("'=NullCostDropship"));
            assertTrue(httpCsv.contains("'+SUP-SKU"));
            assertTrue(httpCsv.contains("\r\n"));
        }
    }
}
