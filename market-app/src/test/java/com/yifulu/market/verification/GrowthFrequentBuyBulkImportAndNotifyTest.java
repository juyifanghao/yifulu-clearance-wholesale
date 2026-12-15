package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.OTHER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.cart.CartBatchChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartItemMutationRequestDTO;
import com.yifulu.market.api.dto.catalog.AssetLineRequestDTO;
import com.yifulu.market.api.dto.catalog.BulkListingImportRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceImportRowDTO;
import com.yifulu.market.api.dto.catalog.DisclosureRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.TierRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleImportRowDTO;
import com.yifulu.market.api.dto.common.DeliveryMethod;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.domain.operations.model.valobj.WechatSubscriptionTemplate;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.infrastructure.adapter.port.wechat.ConfigurableWechatSubscriptionNotifier;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * Slice-2E 综合验证：
 * <ol>
 *   <li>#14 常购清单聚合查询 {@code GET /api/frequent-items}（排序、未付款取消单过滤、场景筛选、实时可售状态水合）；</li>
 *   <li>#13 商品与清仓资产清单批量导入 {@code POST /api/commands/listing.batchImport}（dryRun 行级错误定位、正式入库待审、SKU/资产编号重复原子拦截与回执查询）；</li>
 *   <li>#09 微信订阅消息通知端口 {@code WechatSubscriptionNotifyPort} 与 {@code ConfigurableWechatSubscriptionNotifier}（默认安全降级、LIVE_MODE fail-closed、模拟投递载荷与不阻塞主事务保证）。</li>
 * </ol>
 */
class GrowthFrequentBuyBulkImportAndNotifyTest {

    @Test
    void frequentItemsAggregatesPaidOrdersExcludesUnpaidOrdersAndHydratesLiveAvailability() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String buyerToken = issueToken(f, BUYER);

            // 未登录访问必须返回 401
            var unauth = api.get("/api/frequent-items");
            assertEquals(401, unauth.status());

            // 准备 3 款批发商品 + 1 款清仓商品
            WholesaleOffer offerA = f.offer(2, 1, 100);
            WholesaleOffer offerB = f.offer(5, 5, 100);
            WholesaleOffer offerUnpaid = f.offer(1, 1, 50);
            ClearanceLot lotC = f.lot("PIECE", 20);

            // 1) t0: 买家已付款采购 offerB (qty=10)
            placePaidOrder(f, offerB.id(), 10);

            // 2) t0 + 60s: 买家已付款采购 offerA (qty=4)
            f.time.add(60);
            placePaidOrder(f, offerA.id(), 4);

            // 3) t0 + 120s: 买家再次已付款采购 offerA (qty=6) -> orderCount=2, totalPurchasedQty=10
            f.time.add(60);
            placePaidOrder(f, offerA.id(), 6);

            // 4) t0 + 180s: 买家已付款采购清仓批次 lotC (qty=2) -> orderCount=1, lastPurchasedAt 比 offerB 新
            f.time.add(60);
            placePaidOrder(f, lotC.id(), 2);

            // 5) t0 + 240s: 买家下了一笔 offerUnpaid 订单但未付款即取消 -> 绝不能出现在常购清单！
            f.time.add(60);
            TradeOrder unpaidOrder = f.order(offerUnpaid.id(), 3);
            f.pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(unpaidOrder.id()));

            // 查询全部场景常购清单：排序应为 offerA (2单) -> lotC (1单,较新) -> offerB (1单,较旧)
            var allRes = api.get("/api/frequent-items", Map.of("limit", "20"), buyerToken);
            assertEquals(200, allRes.status(), allRes::bodyText);
            var envelope = asMap(f.json.parse(allRes.bodyText()));
            var data = asMap(envelope.get("data"));
            assertEquals(3, ((Number) data.get("totalCount")).intValue());
            var items = asList(data.get("items"));
            assertEquals(3, items.size());

            var first = asMap(items.get(0));
            assertEquals(offerA.id(), first.get("listingId"));
            assertEquals("WHOLESALE", first.get("scene"));
            assertEquals(2, ((Number) first.get("orderCount")).intValue());
            assertEquals(10, ((Number) first.get("totalPurchasedQty")).intValue());
            assertEquals(true, first.get("purchasable"));
            assertEquals(offerA.minOrderQty(), ((Number) first.get("minOrderQty")).intValue());
            assertEquals(offerA.purchaseStep(), ((Number) first.get("purchaseStep")).intValue());
            assertEquals(offerA.unit(), first.get("unit"));
            assertEquals(f.merchant.id(), first.get("merchantId"));
            assertFalse(String.valueOf(first.get("merchantName")).isBlank());
            assertFalse(String.valueOf(first.get("image")).isBlank());

            var second = asMap(items.get(1));
            assertEquals(lotC.id(), second.get("listingId"));
            assertEquals("CLEARANCE", second.get("scene"));
            assertEquals(1, ((Number) second.get("orderCount")).intValue());
            assertEquals(2, ((Number) second.get("totalPurchasedQty")).intValue());
            assertEquals(lotC.unitOrLotPriceCents(), ((Number) second.get("currentPriceCents")).longValue());
            assertEquals(true, second.get("purchasable"));

            var third = asMap(items.get(2));
            assertEquals(offerB.id(), third.get("listingId"));
            assertEquals(1, ((Number) third.get("orderCount")).intValue());
            assertEquals(10, ((Number) third.get("totalPurchasedQty")).intValue());

            // 确认未付款取消的 offerUnpaid 物理不存在于结果中
            assertTrue(items.stream().map(GrowthFrequentBuyBulkImportAndNotifyTest::asMap)
                    .noneMatch(m -> offerUnpaid.id().equals(m.get("listingId"))));

            // 场景过滤 + limit 截断
            var wholesaleOnly = f.frequentPurchases.query(BUYER, "WHOLESALE", 1);
            assertEquals(2, wholesaleOnly.totalCount());
            assertEquals(1, wholesaleOnly.items().size());
            assertEquals(offerA.id(), wholesaleOnly.items().get(0).listingId());

            var clearanceOnly = f.frequentPurchases.query(BUYER, "CLEARANCE", 20);
            assertEquals(1, clearanceOnly.totalCount());
            assertEquals(lotC.id(), clearanceOnly.items().get(0).listingId());

            // 将 offerA 下架后，常购清单应实时水合 purchasable=false
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(offerA.id(), "临时盘点"));
            var afterSuspend = f.frequentPurchases.query(BUYER, "WHOLESALE", 20);
            assertEquals(offerA.id(), afterSuspend.items().get(0).listingId());
            assertFalse(afterSuspend.items().get(0).purchasable());
        }
    }

    @Test
    void issue678_frequentItemsExposesEffectiveMinQtyAndMixedWaivableForLowStockMixedOffer() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String buyerToken = issueToken(f, BUYER);

            var waivePolicy = f.listings.mixed(
                    SELLER,
                    f.key(),
                    new MixedCreateRequestDTO(f.merchant.id(), "QUANTITY", 5, true, "卷"));
            // 免单款起批商品：起批量 10 卷、步长 1 卷、初始库存 15 卷 -> 购 10 卷后剩余 5 卷 (< minOrderQty)
            WholesaleOffer mixedOffer = f.offer(10, 1, 15, waivePolicy.id(), "卷");
            WholesaleOffer plainOffer = f.offer(10, 2, 30, "", "箱");
            ClearanceLot lot = f.lot("PIECE", 5);

            placePaidOrder(f, mixedOffer.id(), 10);
            f.time.add(60);
            placePaidOrder(f, plainOffer.id(), 10);
            f.time.add(60);
            placePaidOrder(f, lot.id(), 1);

            var res = api.get("/api/frequent-items", Map.of("limit", "20"), buyerToken);
            assertEquals(200, res.status(), res::bodyText);
            var data = asMap(asMap(f.json.parse(res.bodyText())).get("data"));
            var items = asList(data.get("items"));
            assertEquals(3, items.size());

            Map<String, Object> mixedItem = items.stream()
                    .map(GrowthFrequentBuyBulkImportAndNotifyTest::asMap)
                    .filter(m -> mixedOffer.id().equals(m.get("listingId")))
                    .findFirst()
                    .orElseThrow();
            assertEquals(true, mixedItem.get("purchasable"));
            assertEquals(5, ((Number) mixedItem.get("available")).intValue());
            assertEquals(10, ((Number) mixedItem.get("minOrderQty")).intValue());
            assertEquals(1, ((Number) mixedItem.get("purchaseStep")).intValue());
            assertEquals(1, ((Number) mixedItem.get("effectiveMinQty")).intValue());
            assertEquals(true, mixedItem.get("mixedWaivable"));

            Map<String, Object> plainItem = items.stream()
                    .map(GrowthFrequentBuyBulkImportAndNotifyTest::asMap)
                    .filter(m -> plainOffer.id().equals(m.get("listingId")))
                    .findFirst()
                    .orElseThrow();
            assertEquals(10, ((Number) plainItem.get("effectiveMinQty")).intValue());
            assertEquals(false, plainItem.get("mixedWaivable"));

            Map<String, Object> clearanceItem = items.stream()
                    .map(GrowthFrequentBuyBulkImportAndNotifyTest::asMap)
                    .filter(m -> lot.id().equals(m.get("listingId")))
                    .findFirst()
                    .orElseThrow();
            assertEquals(1, ((Number) clearanceItem.get("effectiveMinQty")).intValue());
            assertEquals(false, clearanceItem.get("mixedWaivable"));

            // 使用 effectiveMinQty (1) 批量加车成功，不会触发 409 OUT_OF_STOCK
            var cartRes = api.command(
                    "cart.batchChange",
                    buyerToken,
                    f.key(),
                    new CartBatchChangeRequestDTO(
                            List.of(
                                    new CartItemMutationRequestDTO(mixedOffer.id(), null, 1, true),
                                    new CartItemMutationRequestDTO(plainOffer.id(), null, 10, true)),
                            null));
            assertEquals(200, cartRes.status(), cartRes::bodyText);
        }
    }

    @Test
    void issue683_bulkImportDryRunProducesCleanChineseMessagesWithoutRawCodesOrJargon() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String sellerToken = issueToken(f, SELLER);
            String sellerImage = f.proof(SELLER, "PRODUCT").id();
            String qualificationImage = f.proof(SELLER, "QUALIFICATION").id();
            String otherImage = f.proof(OTHER, "PRODUCT").id();
            WholesaleOffer existing = f.offer(1, 1, 20);

            var wholesaleDryReq = new BulkListingImportRequestDTO(
                    f.merchant.id(),
                    "WHOLESALE",
                    true,
                    List.of(
                            new WholesaleImportRowDTO(
                                    "SPU-NEG-STOCK",
                                    "NEG-STOCK-01",
                                    "负库存商品",
                                    "GENERAL",
                                    "箱",
                                    1,
                                    1,
                                    List.of(new TierRequestDTO(1, 1000)),
                                    "",
                                    Set.of(DeliveryMethod.SHIP),
                                    0,
                                    "说明",
                                    List.of(sellerImage),
                                    -5,
                                    Map.of()),
                            wholesaleRow("UNAPPROVED-01", "非法类目", "UNAPPROVED_CAT", sellerImage),
                            wholesaleRow("OTHER-IMG-01", "他人凭证", "GENERAL", otherImage),
                            wholesaleRow("WRONG-PURPOSE-01", "错用途凭证", "GENERAL", qualificationImage),
                            wholesaleRow(existing.skuCode(), "重复SKU", "GENERAL", sellerImage),
                            new WholesaleImportRowDTO(
                                    "SPU-BAD-TITLE",
                                    "BAD-TITLE-01",
                                    "   ",
                                    "GENERAL",
                                    "箱",
                                    1,
                                    1,
                                    List.of(new TierRequestDTO(1, 1000)),
                                    "",
                                    Set.of(DeliveryMethod.SHIP),
                                    0,
                                    "说明",
                                    List.of(sellerImage),
                                    10,
                                    Map.of())),
                    List.of());

            var wholesaleRes = api.command("listing.batchImport", sellerToken, f.key(), wholesaleDryReq);
            assertEquals(200, wholesaleRes.status(), wholesaleRes::bodyText);
            var wResults = asList(asMap(asMap(f.json.parse(wholesaleRes.bodyText())).get("data")).get("results"));
            assertEquals(6, wResults.size());
            for (Object rawRow : wResults) {
                var row = asMap(rawRow);
                assertEquals(false, row.get("valid"));
                String msg = String.valueOf(row.get("errorMessage"));
                assertTrue(msg.matches(".*[\\u4e00-\\u9fff]+.*"), "必须为中文文案: " + msg);
                assertFalse(msg.matches(".*[A-Z0-9]+_[A-Z0-9_]+.*"), "不得暴露原始大写错误码: " + msg);
                assertFalse(msg.contains("PRODUCT"), "不得暴露 PRODUCT 内部枚举: " + msg);
                assertFalse(msg.contains("dryRun"), "不得暴露 dryRun 术语: " + msg);
            }

            Instant futureExpiry = f.time.instant().plusSeconds(86400 * 10);
            var clearanceDryReq = new BulkListingImportRequestDTO(
                    f.merchant.id(),
                    "CLEARANCE",
                    true,
                    List.of(),
                    List.of(
                            new ClearanceImportRowDTO(
                                    "非法成色冷柜",
                                    "EQUIPMENT",
                                    "PIECE",
                                    List.of(new AssetLineRequestDTO("BAD-COND-01", "冷柜", 1, "台")),
                                    100000,
                                    true,
                                    new DisclosureRequestDTO(
                                            "USED_GOOD",
                                            "轻微划痕",
                                            2024,
                                            "苏州仓库",
                                            List.of(sellerImage),
                                            "自提",
                                            "无质保",
                                            "v1",
                                            "自有处置权"),
                                    Set.of(DeliveryMethod.PICKUP),
                                    0,
                                    futureExpiry),
                            clearanceRow(
                                    "合法成色二手设备",
                                    "EQUIPMENT",
                                    "PIECE",
                                    "VALID-COND-01",
                                    2,
                                    "台",
                                    120000,
                                    sellerImage,
                                    futureExpiry),
                            new ClearanceImportRowDTO(
                                    "合法成色展示样机",
                                    "EQUIPMENT",
                                    "TAKE_ALL",
                                    List.of(new AssetLineRequestDTO("VALID-COND-02", "样机椅", 10, "把")),
                                    300000,
                                    true,
                                    new DisclosureRequestDTO(
                                            "DISPLAY_SAMPLE",
                                            "展厅样机轻微磨损",
                                            2025,
                                            "杭州仓库",
                                            List.of(sellerImage),
                                            "整批自提",
                                            "现状交接",
                                            "v1",
                                            "自有处置权"),
                                    Set.of(DeliveryMethod.PICKUP),
                                    0,
                                    futureExpiry)));

            var clearanceRes = api.command("listing.batchImport", sellerToken, f.key(), clearanceDryReq);
            assertEquals(200, clearanceRes.status(), clearanceRes::bodyText);
            var cData = asMap(asMap(f.json.parse(clearanceRes.bodyText())).get("data"));
            assertEquals(3, ((Number) cData.get("totalRows")).intValue());
            assertEquals(2, ((Number) cData.get("validRows")).intValue());
            var cResults = asList(cData.get("results"));
            var badCondRow = asMap(cResults.get(0));
            assertEquals(false, badCondRow.get("valid"));
            assertEquals("INVALID_CONDITION", badCondRow.get("errorCode"));
            String badCondMsg = String.valueOf(badCondRow.get("errorMessage"));
            assertTrue(badCondMsg.contains("成色"), "应返回清晰中文成色提示: " + badCondMsg);
            assertFalse(badCondMsg.contains("INVALID_CONDITION"), "不得拼接原始错误码: " + badCondMsg);
            assertEquals(true, asMap(cResults.get(1)).get("valid"));
            assertEquals(true, asMap(cResults.get(2)).get("valid"));
        }
    }

    @Test
    void bulkImportSupportsDryRunRowErrorsAtomicCommitPendingReviewDuplicateInterceptAndReceipts() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String sellerToken = issueToken(f, SELLER);
            String sellerImage = f.proof(SELLER, "PRODUCT").id();
            String otherImage = f.proof(OTHER, "PRODUCT").id();

            // 预置一个已存在的批发 SKU
            WholesaleOffer existing = f.offer(1, 1, 20);

            // 1) dryRun=true 混合正常行与多种错误行（重复现有 SKU、批内重复 SKU、未授权类目、他人图片凭证）
            var dryRunReq = new BulkListingImportRequestDTO(
                    f.merchant.id(),
                    "WHOLESALE",
                    true,
                    List.of(
                            wholesaleRow("BULK-SKU-001", "批量导入纸箱A", "GENERAL", sellerImage),
                            wholesaleRow(existing.skuCode(), "冲突存量SKU", "GENERAL", sellerImage),
                            wholesaleRow("BULK-SKU-001", "批次内重复SKU", "GENERAL", sellerImage),
                            wholesaleRow("BULK-SKU-004", "未开通类目商品", "UNAPPROVED_CAT", sellerImage),
                            wholesaleRow("BULK-SKU-005", "冒用他人图片", "GENERAL", otherImage)),
                    List.of());

            long offersBeforeDryRun = f.count(WholesaleOffer.class);
            var dryRes = api.command("listing.batchImport", sellerToken, f.key(), dryRunReq);
            assertEquals(200, dryRes.status(), dryRes::bodyText);
            var dryData = asMap(asMap(f.json.parse(dryRes.bodyText())).get("data"));
            assertEquals(true, dryData.get("dryRun"));
            assertEquals(5, ((Number) dryData.get("totalRows")).intValue());
            assertEquals(1, ((Number) dryData.get("validRows")).intValue());
            assertEquals(0, ((Number) dryData.get("createdCount")).intValue());
            assertEquals(offersBeforeDryRun, f.count(WholesaleOffer.class), "dryRun 绝不能落库商品");

            var rowResults = asList(dryData.get("results"));
            assertEquals(5, rowResults.size());
            assertEquals(true, asMap(rowResults.get(0)).get("valid"));
            assertEquals(1, ((Number) asMap(rowResults.get(0)).get("rowIndex")).intValue());
            assertEquals(false, asMap(rowResults.get(1)).get("valid"));
            assertEquals(WholesaleErrorCode.DUPLICATE_SKU.code(), asMap(rowResults.get(1)).get("errorCode"));
            assertEquals(false, asMap(rowResults.get(2)).get("valid"));
            assertEquals(WholesaleErrorCode.DUPLICATE_SKU.code(), asMap(rowResults.get(2)).get("errorCode"));
            assertEquals(false, asMap(rowResults.get(3)).get("valid"));
            assertFalse(String.valueOf(asMap(rowResults.get(3)).get("errorCode")).isBlank());
            assertEquals(false, asMap(rowResults.get(4)).get("valid"));
            assertFalse(String.valueOf(asMap(rowResults.get(4)).get("errorCode")).isBlank());

            // 2) dryRun=false 含重复 SKU 必须整批拦截并回滚（零半成品入库）
            var badCommitReq = new BulkListingImportRequestDTO(
                    f.merchant.id(),
                    "WHOLESALE",
                    false,
                    List.of(
                            wholesaleRow("BULK-ATOMIC-OK", "应随失败行一起回滚", "GENERAL", sellerImage),
                            wholesaleRow(existing.skuCode(), "重复SKU拦截", "GENERAL", sellerImage)),
                    List.of());
            BusinessException dupEx = assertThrows(
                    BusinessException.class,
                    () -> f.bulkImport.batchImport(SELLER, f.key(), badCommitReq));
            assertEquals(WholesaleErrorCode.DUPLICATE_SKU.code(), dupEx.code());
            assertEquals(offersBeforeDryRun, f.count(WholesaleOffer.class), "重复 SKU 失败必须原子回滚整批");

            // 3) 正式导入 2 款批发商品 -> 入库 PENDING_REVIEW + 库存初始化 + 回执可查
            String importKey = f.key();
            var commitWholesaleReq = new BulkListingImportRequestDTO(
                    f.merchant.id(),
                    "WHOLESALE",
                    false,
                    List.of(
                            wholesaleRow("BULK-W-001", "批量批发货源1", "GENERAL", sellerImage),
                            wholesaleRow("BULK-W-002", "批量批发货源2", "GENERAL", sellerImage)),
                    List.of());
            var commitRes = api.command("listing.batchImport", sellerToken, importKey, commitWholesaleReq);
            assertEquals(200, commitRes.status(), commitRes::bodyText);
            var commitData = asMap(asMap(f.json.parse(commitRes.bodyText())).get("data"));
            assertEquals(false, commitData.get("dryRun"));
            assertEquals(2, ((Number) commitData.get("createdCount")).intValue());
            var createdIds = asList(commitData.get("createdListingIds"));
            assertEquals(2, createdIds.size());

            for (Object rawId : createdIds) {
                String offerId = String.valueOf(rawId);
                WholesaleOffer saved = f.db.readOnly(tx -> tx.get(WholesaleOffer.class, offerId));
                InventoryItem stock = f.db.readOnly(tx -> tx.get(InventoryItem.class, offerId));
                assertEquals(ListingState.PENDING_REVIEW, saved.reviewState());
                assertEquals(50, stock.available());
            }

            // 校验命令回执查询（GET /api/command-receipts）完整可用
            var receipt = f.query.commandReceipt(SELLER, "listing.batchImport", importKey, null);
            assertEquals("COMMITTED", receipt.status());
            assertEquals("BulkListingImport", receipt.resultType());
            assertEquals(String.valueOf(commitData.get("batchId")), receipt.resultId());

            // 4) 正式导入清仓批次 + 资产编号重复拦截
            Instant futureExpiry = f.time.instant().plusSeconds(86400 * 10);
            var clearanceCommitReq = new BulkListingImportRequestDTO(
                    f.merchant.id(),
                    "CLEARANCE",
                    false,
                    List.of(),
                    List.of(
                            clearanceRow("批量清仓设备1", "EQUIPMENT", "PIECE", "BULK-ASSET-001", 3, "台", 150000, sellerImage,
                                    futureExpiry),
                            clearanceRow("批量清仓办公桌整批", "EQUIPMENT", "TAKE_ALL", "BULK-ASSET-002", 12, "张", 480000,
                                    sellerImage, futureExpiry)));
            var clearanceResult = f.bulkImport.batchImport(SELLER, f.key(), clearanceCommitReq);
            assertEquals(2, clearanceResult.createdCount());
            for (String lotId : clearanceResult.createdListingIds()) {
                ClearanceLot savedLot = f.db.readOnly(tx -> tx.get(ClearanceLot.class, lotId));
                assertEquals(ListingState.PENDING_REVIEW, savedLot.reviewState());
            }

            // 再次导入相同资产编号必须被拦截
            var dupAssetReq = new BulkListingImportRequestDTO(
                    f.merchant.id(),
                    "CLEARANCE",
                    false,
                    List.of(),
                    List.of(clearanceRow("重复资产清仓", "EQUIPMENT", "PIECE", "bulk-asset-001", 1, "台", 100000,
                            sellerImage, futureExpiry)));
            BusinessException dupAssetEx = assertThrows(
                    BusinessException.class,
                    () -> f.bulkImport.batchImport(SELLER, f.key(), dupAssetReq));
            assertEquals(CatalogErrorCode.DUPLICATE_ASSET.code(), dupAssetEx.code());

            // 5) 超过 50 行上限必须被拒绝
            var tooManyRows = new ArrayList<WholesaleImportRowDTO>();
            for (int i = 0; i < 51; i++) {
                tooManyRows.add(wholesaleRow("OVER-" + i, "超限行" + i, "GENERAL", sellerImage));
            }
            BusinessException limitEx = assertThrows(
                    BusinessException.class,
                    () -> f.bulkImport.batchImport(
                            SELLER,
                            f.key(),
                            new BulkListingImportRequestDTO(f.merchant.id(), "WHOLESALE", true, tooManyRows,
                                    List.of())));
            assertEquals(CatalogErrorCode.BULK_IMPORT_LIMIT_EXCEEDED.code(), limitEx.code());
        }
    }

    @Test
    void wechatSubscriptionNotifyPortDispatchesMappedEventsSafelyAndEnforcesLiveModeGuard() {
        // 1) LIVE_MODE=true 严禁开启模拟器（fail-closed）
        assertThrows(IllegalArgumentException.class, () -> ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of("WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED", "true"),
                true,
                new MarketTestWorld.Time()));

        // 2) 默认关闭模式记录诊断摘要且不宣称 dispatched=true
        var disabledNotifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(), false, new MarketTestWorld.Time());
        var disabledResult = disabledNotifier.notifyEvent(
                BUYER.userId(),
                "wx-openid-disabled",
                "QUOTATION_ISSUED",
                "Quotation",
                "quo_1",
                Map.of("lotId", "lot_1"));
        assertFalse(disabledResult.dispatched());
        assertEquals("LOGGED_DISABLED", disabledResult.status());
        assertEquals(1, disabledNotifier.recordedDeliveries().size());

        // 3) 沙箱模拟器模式 + 真实业务链路事件（议价回复、快递发货、自提备货就绪、售后审核）
        try (var f = new MarketTestWorld()) {
            var simulator = ConfigurableWechatSubscriptionNotifier.simulator(f.clock);
            f.s.attachWechatSubscriptionNotifier(simulator);

            // 为买家绑定微信 openId，商家保持未绑定以验证 SKIPPED_NO_OPENID
            f.db.transact(tx -> {
                UserAccount buyerAcc = tx.get(UserAccount.class, BUYER.userId());
                tx.save(new UserAccount(
                        buyerAcc.id(),
                        buyerAcc.version() + 1,
                        buyerAcc.login(),
                        buyerAcc.passwordHash(),
                        "wx-openid-buyer-001",
                        buyerAcc.platformRoles(),
                        buyerAcc.enabled()), buyerAcc.version());
                return null;
            });

            // (a) 议价回复 -> QUOTATION_ISSUED
            ClearanceLot lot = f.lot("PIECE", 5);
            var quote = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 2, "申请优惠报价"));
            f.quotations.issueQuote(
                    SELLER, f.key(), new QuoteIssueRequestDTO(quote.id(), 14000, f.time.instant().plusSeconds(3600)));

            // (b) 快递发货 -> SHIPMENT_CREATED
            WholesaleOffer offer = f.offer(1, 1, 50);
            TradeOrder shipOrder = placePaidOrder(f, offer.id(), 2);
            String lineId = shipOrder.lines().get(0).lineId();
            var shipment = f.ship(shipOrder, 2);

            // (c) 自提备货就绪 -> PICKUP_PREPARED
            TradeOrder pickupOrder = f.checkout.place(
                    BUYER, f.key(), Commands.PlaceOrder.fromQuote(f.previewPickup(offer.id(), 2)));
            f.paid(pickupOrder);
            String pickupLineId = pickupOrder.lines().get(0).lineId();
            f.fulfill.ship(
                    SELLER, f.key(),
                    new ShipRequestDTO(
                            pickupOrder.id(),
                            Map.of(pickupLineId, 2),
                            "",
                            "",
                            "苏州工业园区自提点",
                            f.time.instant().plusSeconds(3600)));

            // (d) 售后审核通过 -> AFTERSALES_RESULT
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shipment.id(), Map.of(lineId, 2)));
            var af = f.after.open(
                    BUYER, f.key(),
                    new AfterSalesOpenRequestDTO(
                            shipOrder.id(),
                            "REFUND_ONLY",
                            Map.of(lineId, 1),
                            false,
                            "包装轻微破损协商退1件",
                            List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(
                    SELLER, f.key(),
                    new AfterSalesReviewRequestDTO(af.id(), true, "同意部分退款", null));

            List<WechatSubscriptionNotifyPort.DeliveryRecord> buyerDelivered = simulator.recordedDeliveries().stream()
                    .filter(r -> BUYER.userId().equals(r.recipientUserId()) && "SIMULATED_DELIVERED".equals(r.status()))
                    .toList();
            Set<String> deliveredTemplates = buyerDelivered.stream()
                    .map(WechatSubscriptionNotifyPort.DeliveryRecord::templateKey)
                    .collect(java.util.stream.Collectors.toSet());

            assertTrue(deliveredTemplates.contains(WechatSubscriptionTemplate.QUOTATION_ISSUED.templateKey()),
                    "应触发议价已回复订阅通知: " + deliveredTemplates);
            assertTrue(deliveredTemplates.contains(WechatSubscriptionTemplate.SHIPMENT_CREATED.templateKey()),
                    "应触发订单已发货订阅通知: " + deliveredTemplates);
            assertTrue(deliveredTemplates.contains(WechatSubscriptionTemplate.PICKUP_PREPARED.templateKey()),
                    "应触发自提备货就绪订阅通知: " + deliveredTemplates);
            assertTrue(deliveredTemplates.contains(WechatSubscriptionTemplate.AFTERSALES_RESULT.templateKey()),
                    "应触发售后审核结果订阅通知: " + deliveredTemplates);
            assertTrue(buyerDelivered.stream().allMatch(r -> "wx-openid-buyer-001".equals(r.openId())));

            // 未绑定 openId 的商家接收人记录 SKIPPED_NO_OPENID，绝不伪造成功
            assertTrue(simulator.recordedDeliveries().stream()
                    .anyMatch(r -> SELLER.userId().equals(r.recipientUserId())
                            && "SKIPPED_NO_OPENID".equals(r.status())));

            // 4) 即使通知端口抛出异常，也绝不能阻断主业务事务提交
            f.s.attachWechatSubscriptionNotifier((u, ev, tt, tid, fields) -> {
                throw new IllegalStateException("Simulated notification gateway crash");
            });
            TradeOrder orderAfterCrash = placePaidOrder(f, offer.id(), 1);
            var resilientShipment = f.ship(orderAfterCrash, 1);
            assertNotNull(resilientShipment.id());
        }
    }

    private static TradeOrder placePaidOrder(MarketTestWorld f, String listingId, int qty) {
        TradeOrder order = f.order(listingId, qty);
        f.paid(order);
        return f.get(TradeOrder.class, order.id());
    }

    private static String issueToken(MarketTestWorld f, Actor actor) {
        String token = "tok-" + actor.userId() + "-" + UUID.randomUUID();
        f.s.userSessionStore().insert(new Session(
                f.s.security.hash(token),
                0,
                actor.userId(),
                f.time.instant().plusSeconds(3600),
                false));
        return token;
    }

    private static WholesaleImportRowDTO wholesaleRow(String skuCode, String title, String category, String imageId) {
        return new WholesaleImportRowDTO(
                "SPU-" + skuCode,
                skuCode,
                title,
                category,
                "箱",
                10,
                5,
                List.of(new TierRequestDTO(1, 1200), new TierRequestDTO(10, 1000)),
                "",
                Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP),
                0,
                "批量导入测试商品说明",
                List.of(imageId),
                50,
                Map.of("规格", "标准装"));
    }

    private static ClearanceImportRowDTO clearanceRow(
            String title,
            String category,
            String saleMode,
            String assetRef,
            int quantity,
            String unit,
            long priceCents,
            String imageId,
            Instant expiresAt) {
        return new ClearanceImportRowDTO(
                title,
                category,
                saleMode,
                List.of(new AssetLineRequestDTO(assetRef, title + "明细", quantity, unit)),
                priceCents,
                true,
                new DisclosureRequestDTO(
                        "USED_EQUIPMENT",
                        "明示轻微使用痕迹",
                        2024,
                        "江苏苏州仓库",
                        List.of(imageId),
                        "支持现场验收自提",
                        "验货交接后按清仓约定执行",
                        "v1",
                        "自有闲置资产合法处置"),
                Set.of(DeliveryMethod.PICKUP, DeliveryMethod.SHIP),
                0,
                expiresAt);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object raw) {
        return (Map<String, Object>) raw;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> asList(Object raw) {
        return (List<Object>) raw;
    }
}
