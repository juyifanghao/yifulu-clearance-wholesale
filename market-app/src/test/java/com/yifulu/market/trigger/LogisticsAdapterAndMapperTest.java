package com.yifulu.market.trigger;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.TimelineEntry;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.cart.model.aggregate.Cart.Item;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot.AssetLine;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Records.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.Records.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.Records.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget.Allocation;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer.Tier;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.types.BusinessException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class LogisticsAdapterAndMapperTest {
    private static final Instant NOW = Instant.parse("2026-12-01T10:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);
    private final RecordJsonCodec codec = new RecordJsonCodec();

    @Test
    void logisticsFactoryRejectsSimulatorInLiveModeAndFailsClosedWhenUnconfigured() {
        var trackingNone = LogisticsAdapterFactory.trackingFromEnvironment(Map.of(), true, codec, FIXED_CLOCK, null);
        assertEquals("NONE", trackingNone.providerName());
        assertFalse(trackingNone.configured());
        assertEquals("LOGISTICS_TRACKING_NOT_CONFIGURED",
                assertThrows(BusinessException.class, () -> trackingNone.query("SF", "SF1001", "8899")).code());

        var waybillNone = LogisticsAdapterFactory.waybillFromEnvironment(Map.of(), true, codec, null);
        assertEquals("NONE", waybillNone.providerName());
        assertFalse(waybillNone.configured());
        var sampleRequest = new WaybillPort.WaybillRequest(
                "mer_1", "ord_1", "SF", "仓管", "13800001111", "杭州市余杭区",
                "采购商", "13900002222", "上海市浦东新区", "商用咖啡机x1");
        assertEquals("WAYBILL_NOT_CONFIGURED",
                assertThrows(BusinessException.class, () -> waybillNone.create(sampleRequest)).code());
        assertEquals("WAYBILL_NOT_CONFIGURED",
                assertThrows(BusinessException.class, () -> waybillNone.cancel("wb_1", "cancelled")).code());

        // Counterexamples: SIMULATOR must never boot in LIVE_MODE or alongside API keys
        assertThrows(IllegalArgumentException.class, () -> LogisticsAdapterFactory.trackingFromEnvironment(
                Map.of("LOGISTICS_TRACKING_PROVIDER", "SIMULATOR"), true, codec, FIXED_CLOCK, null));
        assertThrows(IllegalArgumentException.class, () -> LogisticsAdapterFactory.waybillFromEnvironment(
                Map.of("WAYBILL_PROVIDER", "SIMULATOR"), true, codec, null));
        assertThrows(IllegalArgumentException.class, () -> LogisticsAdapterFactory.trackingFromEnvironment(
                Map.of("LOGISTICS_TRACKING_PROVIDER", "SIMULATOR", "LOGISTICS_TRACKING_API_KEY", "secret"),
                false, codec, FIXED_CLOCK, null));
        assertThrows(IllegalArgumentException.class, () -> LogisticsAdapterFactory.waybillFromEnvironment(
                Map.of("WAYBILL_PROVIDER", "SIMULATOR", "WAYBILL_API_KEY", "secret"), false, codec, null));

        // Unsupported provider and HTTP_JSON fail-closed / HTTPS guards
        assertThrows(IllegalArgumentException.class, () -> LogisticsAdapterFactory.trackingFromEnvironment(
                Map.of("LOGISTICS_TRACKING_PROVIDER", "UNKNOWN_PROVIDER"), false, codec, FIXED_CLOCK, null));
        assertThrows(IllegalArgumentException.class, () -> LogisticsAdapterFactory.waybillFromEnvironment(
                Map.of("WAYBILL_PROVIDER", "UNKNOWN_PROVIDER"), false, codec, null));

        assertFalse(LogisticsAdapterFactory.trackingFromEnvironment(
                Map.of("LOGISTICS_TRACKING_PROVIDER", "HTTP_JSON", "LOGISTICS_TRACKING_ENDPOINT",
                        "https://track.example.com"),
                true, codec, FIXED_CLOCK, null).configured());
        assertThrows(IllegalArgumentException.class, () -> LogisticsAdapterFactory.trackingFromEnvironment(
                Map.of("LOGISTICS_TRACKING_PROVIDER", "HTTP_JSON",
                        "LOGISTICS_TRACKING_ENDPOINT", "http://track.example.com",
                        "LOGISTICS_TRACKING_API_KEY", "key"),
                true, codec, FIXED_CLOCK, null));
        assertThrows(IllegalArgumentException.class, () -> LogisticsAdapterFactory.waybillFromEnvironment(
                Map.of("WAYBILL_PROVIDER", "HTTP_JSON",
                        "WAYBILL_ENDPOINT", "http://waybill.example.com",
                        "WAYBILL_API_KEY", "key"),
                true, codec, null));
    }

    @Test
    void logisticsFactorySimulatorTrackingAndWaybillHappyPath() {
        LogisticsTrackingPort tracking = LogisticsAdapterFactory.trackingFromEnvironment(
                Map.of("LOGISTICS_TRACKING_PROVIDER", "SIMULATOR"), false, codec, FIXED_CLOCK, null);
        assertEquals("SIMULATOR", tracking.providerName());
        assertTrue(tracking.configured());

        var inTransit = tracking.queryShipment("SF", "SF16880001", "2222", "上海市浦东新区张江路1号",
                NOW.minusSeconds(7200), false);
        assertEquals("SIMULATOR", inTransit.provider());
        assertEquals("SF", inTransit.carrierCode());
        assertEquals("SF16880001", inTransit.trackingNo());
        assertEquals("OUT_FOR_DELIVERY", inTransit.state());
        assertEquals(4, inTransit.events().size());
        assertTrue(inTransit.events().get(0).description().contains("上海市营业部"));
        assertTrue(inTransit.events().get(3).description().contains("顺丰速运"));

        var delivered = tracking.queryShipment("SF", "SF16880001", "2222", "上海市浦东新区张江路1号",
                NOW.minusSeconds(7200), true);
        assertEquals("DELIVERED", delivered.state());
        assertEquals(5, delivered.events().size());
        assertEquals("DELIVERED", delivered.events().get(0).status());

        WaybillPort waybill = LogisticsAdapterFactory.waybillFromEnvironment(
                Map.of("WAYBILL_PROVIDER", "SIMULATOR"), false, codec, null);
        assertEquals("SIMULATOR", waybill.providerName());
        assertTrue(waybill.configured());

        var request = new WaybillPort.WaybillRequest(
                "mer_1", "ord_100", "SF", "源头仓", "13800001111", "杭州市余杭区",
                "张采购", "13900002222", "上海市浦东新区", "货架十套");
        var created = waybill.create(request);
        assertEquals("SIMULATOR", created.provider());
        assertEquals("SF", created.carrierCode());
        assertTrue(created.waybillId().startsWith("wb_sim_sf_"));
        assertTrue(created.trackingNo().startsWith("SF1688"));

        var label = (Map<?, ?>) codec.parse(created.printPayload());
        assertEquals(Boolean.TRUE, label.get("sandbox"));
        assertEquals("顺丰速运", label.get("carrierName"));
        assertEquals(created.trackingNo(), label.get("trackingNo"));
        assertDoesNotThrow(() -> waybill.cancel(created.waybillId(), "test cancel"));
    }

    @Test
    void logisticsFactoryHttpJsonAdaptersPreserveWireProtocol() {
        var capturedHeaders = new AtomicReference<Map<String, String>>();
        LogisticsAdapterFactory.Wire trackingWire = (method, url, headers, body) -> {
            capturedHeaders.set(headers);
            return new GatewayHttpResponse(200,
                    """
                            {"state":"DELIVERED","events":[{"time":"2026-12-01T09:00:00Z","status":"DELIVERED","description":"signed","location":"Shanghai"}]}
                            """);
        };
        var tracking = LogisticsAdapterFactory.trackingFromEnvironment(
                Map.of("LOGISTICS_TRACKING_PROVIDER", "HTTP_JSON",
                        "LOGISTICS_TRACKING_ENDPOINT", "https://track.example.com/query",
                        "LOGISTICS_TRACKING_API_KEY", "tk_live"),
                true, codec, FIXED_CLOCK, trackingWire);
        var trackResult = tracking.query("ZTO", "ZTO999", "1234");
        assertEquals("HTTP_JSON", trackResult.provider());
        assertEquals("DELIVERED", trackResult.state());
        assertEquals(1, trackResult.events().size());
        assertEquals("Bearer tk_live", capturedHeaders.get().get("Authorization"));

        var waybillHeaders = new AtomicReference<Map<String, String>>();
        LogisticsAdapterFactory.Wire waybillWire = (method, url, headers, body) -> {
            waybillHeaders.set(headers);
            if (url.endsWith("/create")) {
                return new GatewayHttpResponse(200, """
                        {"waybillId":"wb_live_1","trackingNo":"ZTO7788","printPayload":"RAW_ZPL"}
                        """);
            }
            return new GatewayHttpResponse(204, "");
        };
        var waybill = LogisticsAdapterFactory.waybillFromEnvironment(
                Map.of("WAYBILL_PROVIDER", "HTTP_JSON",
                        "WAYBILL_ENDPOINT", "https://waybill.example.com",
                        "WAYBILL_API_KEY", "wb_live"),
                true, codec, waybillWire);
        var wbRequest = new WaybillPort.WaybillRequest(
                "mer_1", "ord_2", "ZTO", "发件人", "13800001111", "杭州",
                "收件人", "13900002222", "南京", "耗材一箱");
        var wbResult = waybill.create(wbRequest, "idem-key-1");
        assertEquals("HTTP_JSON", wbResult.provider());
        assertEquals("wb_live_1", wbResult.waybillId());
        assertEquals("ZTO", wbResult.carrierCode());
        assertEquals("ZTO7788", wbResult.trackingNo());
        assertEquals("RAW_ZPL", wbResult.printPayload());
        assertEquals("idem-key-1", waybillHeaders.get().get("Idempotency-Key"));
        assertDoesNotThrow(() -> waybill.cancel("wb_live_1", "reprint"));
    }

    @Test
    void catalogAndWholesaleMappersPreserveAllFields() {
        var category = new Category("EQUIPMENT", 2, "EQUIPMENT", "商用设备", "GENERAL",
                Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 10, true);
        var categoryDto = CommandResponseMapper.from(category);
        assertEquals("EQUIPMENT", categoryDto.code());
        assertEquals(Set.of("CLEARANCE", "WHOLESALE"), categoryDto.scenes());
        assertEquals(10, categoryDto.sortOrder());
        assertTrue(categoryDto.enabled());

        var disclosure = new Disclosure("USED_EQUIPMENT", "轻微划痕", 2023, "上海松江",
                List.of("img_1"), "自提验货", "7天质保", "v2", "自有资产无争议");
        var assetLine = new AssetLine("asset_1", "冷藏展示柜", 3, "台");
        var lot = new ClearanceLot("lot_1", 1, "mer_1", "清仓展示柜", "EQUIPMENT", "TAKE_ALL",
                List.of(assetLine), 120000L, true, disclosure, Set.of(DeliveryMethod.SHIP), 5000L,
                NOW.plusSeconds(86400), FulfillmentMode.SUPPLIER_DROPSHIP, "sup_1", "SUP-SKU-1", 90000L);
        var lotDto = CommandResponseMapper.from(lot);
        assertEquals("lot_1", lotDto.id());
        assertEquals(1, lotDto.assets().size());
        assertEquals("asset_1", lotDto.assets().get(0).assetRef());
        assertEquals("USED_EQUIPMENT", lotDto.disclosure().condition());
        assertEquals(Set.of("SHIP"), lotDto.deliveryMethods());
        assertEquals("SUPPLIER_DROPSHIP", lotDto.fulfillmentMode());
        assertEquals(90000L, lotDto.supplierCostCents());

        var listing = new Listing("lst_1", 3, "mer_1", "CLEARANCE", "lot_1", 1,
                "PUBLISHED", "审核通过", NOW, "stk_1");
        var listingDto = CommandResponseMapper.from(listing);
        assertEquals("lst_1", listingDto.id());
        assertEquals("stk_1", listingDto.stockId());
        assertEquals(NOW, listingDto.publishedAt());

        var inventory = new InventoryItem("stk_1", 4, "mer_1", 20, 5, 10, false, 2, 1);
        var inventoryDto = CommandResponseMapper.from(inventory);
        assertEquals(20, inventoryDto.onHand());
        assertEquals(2, inventoryDto.refundRestockQuota());
        assertEquals(1, inventoryDto.frozenLegacyRestockQuota());

        var policy = new MixedBatchPolicy("mix_1", 1, "mer_1", "QUANTITY", 10, true, "箱", true);
        var policyDto = CommandResponseMapper.from(policy);
        assertEquals("QUANTITY", policyDto.thresholdType());
        assertEquals("箱", policyDto.quantityUnit());

        var offer = new WholesaleOffer("off_1", 2, "mer_1", "spu_1", "SKU-01", "餐盒批发",
                "PACKAGING", "箱", 5, 5, List.of(new Tier(1, 5000L), new Tier(10, 4500L)),
                "mix_1", Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 1500L,
                "加厚餐盒", List.of("img_offer_1"), Map.of("容量", "1000ml"),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        var offerDto = CommandResponseMapper.from(offer);
        assertEquals("off_1", offerDto.id());
        assertEquals(2, offerDto.tiers().size());
        assertEquals(4500L, offerDto.tiers().get(1).unitPriceCents());
        assertEquals("COMPANY_WAREHOUSE", offerDto.fulfillmentMode());
        assertEquals(Map.of("容量", "1000ml"), offerDto.specs());
    }

    @Test
    void commerceFulfillmentPaymentInvoiceAndGovernanceMappersPreserveFieldsAndHandleNullSubObjects() {
        // Commerce: AfterSalesCase (including null allocation sub-object safety!), Cart, Quotation
        var timelineEntry = new TimelineEntry(NOW, "buyer_1", "BUYER", AfterSalesCase.ACTION_OPENED,
                "APPLIED", "外箱破损");
        var allocation = new Allocation(Map.of("line_1", 2), Map.of("line_1", 4000L), 500L);
        var afterSales = new AfterSalesCase("as_1", 1, "buyer_1", "mer_1", "ord_1", "RETURN_REFUND",
                allocation, "破损退货", List.of("ev_1"), "APPROVED", "同意退货", "SF", "SF999",
                NOW, NOW.plusSeconds(3600), List.of(timelineEntry), null, true);
        var afterSalesDto = CommandResponseMapper.from(afterSales);
        assertEquals("as_1", afterSalesDto.id());
        assertEquals(500L, afterSalesDto.allocation().freightCents());
        assertEquals(1, afterSalesDto.timeline().size());
        assertEquals("APPLIED", afterSalesDto.timeline().get(0).targetState());
        assertTrue(afterSalesDto.legacyRestockSource());

        var afterSalesNullAlloc = new AfterSalesCase("as_2", 0, "buyer_1", "mer_1", "ord_2", "REFUND_ONLY",
                null, "仅退款测试", List.of("ev_2"), "APPLIED", "", "", "", NOW, null, null);
        var afterSalesNullDto = CommandResponseMapper.from(afterSalesNullAlloc);
        assertNull(afterSalesNullDto.allocation());
        assertTrue(afterSalesNullDto.timeline().isEmpty());

        assertNull(CommandResponseMapper.from((Allocation) null));
        assertNull(CommandResponseMapper.from((Disclosure) null));
        assertNull(CommandResponseMapper.from((TimelineEntry) null));
        assertNull(CommandResponseMapper.from((Item) null));
        assertNull(CommandResponseMapper.from((AssetLine) null));
        assertNull(CommandResponseMapper.from((Tier) null));

        var cart = new Cart("cart_1", 2, "buyer_1", List.of(new Item("lst_1", "mer_1", 10, 3, true)));
        var cartDto = CommandResponseMapper.from(cart);
        assertEquals(1, cartDto.items().size());
        assertEquals(10, cartDto.items().get(0).quantity());

        var quotation = new Quotation("qt_1", 1, "buyer_1", "mer_1", "lot_1", 2, "TAKE_ALL",
                1, 110000L, "诚意议价", "ISSUED", NOW.plusSeconds(7200), null);
        var quotationDto = CommandResponseMapper.from(quotation);
        assertEquals(110000L, quotationDto.goodsTotalCents());
        assertNull(quotationDto.orderId());

        // Fulfillment: Shipment & WechatShippingSync
        var shipment = new Shipment("shp_1", 2, "buyer_1", "mer_1", "ord_1", DeliveryMethod.SHIP,
                Map.of("line_1", 3), Map.of("line_1", 1), "顺丰", "SF123", "", null, "", "PARTIALLY_RECEIVED",
                FulfillmentMode.SUPPLIER_DROPSHIP, "sup_1", "dsp_1", "E_WAYBILL", "SF", "EXT_1",
                1, "中通", "ZTO111", Map.of("line_1", 1));
        var shipmentDto = CommandResponseMapper.from(shipment);
        assertEquals("SHIP", shipmentDto.method());
        assertEquals("SUPPLIER_DROPSHIP", shipmentDto.fulfillmentMode());
        assertEquals(Map.of("line_1", 1), shipmentDto.inTransitRefunded());

        var wxSync = new WechatShippingSync("wxs_1", 1, "buyer_1", "mer_1", "ord_1", "shp_1",
                "pay_1", "tx_1", 1, "SF", "SF123", "PENDING", 1, "ERR_PREV", "trace_1", NOW, null, NOW);
        assertEquals("ERR_PREV", CommandResponseMapper.from(wxSync).lastError());

        // Payment & Invoice
        var profile = new InvoiceProfile("invp_1", 1, "buyer_1", "NORMAL", "PERSONAL", "张三",
                "", "buyer@example.com", "", "", "", "", "ACTIVE", NOW);
        assertEquals("张三", CommandResponseMapper.from(profile).title());

        var invoiceRequest = InvoiceRequest.create("invr_1", "buyer_1", "mer_1", "ord_1", 50000L,
                "NORMAL", "PERSONAL", "张三", "", "buyer@example.com", "", "", "", "", NOW);
        var invoiceDto = CommandResponseMapper.from(invoiceRequest);
        assertEquals(50000L, invoiceDto.amountCents());
        assertEquals("REQUESTED", invoiceDto.state());

        var paymentOrder = new PaymentOrder("pay_1", 1, "buyer_1", "mer_1", "ord_1", "WECHAT",
                "mch_payee", 50000L, "SUCCEEDED", "wx_tx_1", NOW, 0L, null, null, NOW, "openid_secret");
        var paymentDto = CommandResponseMapper.from(paymentOrder);
        assertEquals("wx_tx_1", paymentDto.providerTradeNo());
        assertEquals(50000L, paymentDto.amountCents());

        var voucher = new PaymentVoucher("vou_1", 1, "buyer_1", "mer_1", "pay_1", List.of("ev_bank"),
                "已公对公转账", "SUBMITTED", "", "", NOW);
        assertEquals("已公对公转账", CommandResponseMapper.from(voucher).payerNote());

        var refund = RefundOrder.requested("ref_1", "buyer_1", "mer_1", "ord_1", "pay_1", "as_1", 2000L, "fin_1");
        var refundDto = CommandResponseMapper.from(refund);
        assertEquals(2000L, refundDto.amountCents());
        assertEquals("fin_1", refundDto.requestedBy());

        // Governance / Identity / Merchant / Operations
        var roleBinding = new RoleBinding("rb_1", 1, "user_1", "MERCHANT", "mer_1", "role_1", true);
        assertEquals("mer_1", CommandResponseMapper.from(roleBinding).scopeId());

        var roleDef = new RoleDefinition("role_1", 1, "MERCHANT", "mer_1", "OPS_MGR", "运营专员",
                Set.of("merchant.order.read"), true);
        assertEquals("OPS_MGR", CommandResponseMapper.from(roleDef).code());

        var user = new UserAccount("user_1", 1, "alice", "secret-hash", "wx-openid", Set.of("BUYER"), true);
        var userDto = CommandResponseMapper.from(user);
        assertEquals("alice", userDto.login());
        assertTrue(userDto.enabled());

        var merchant = new Merchant("mer_1", 2, "user_1", "上海示例商贸有限公司", "qual_1",
                Set.of("EQUIPMENT"), Map.of("user_2", Set.of("CATALOG")), "ACTIVE", "已通过",
                "payee_1", true, SellerType.SELF_OPERATED);
        var merchantDto = CommandResponseMapper.from(merchant);
        assertEquals("SELF_OPERATED", merchantDto.sellerType());
        assertTrue(merchantDto.selfOperated());

        var pickup = new PickupPoint("pp_1", 1, "mer_1", "浦东自提点", "上海市浦东新区88号",
                "021-88888888", "09:00-18:00", true, NOW);
        assertEquals("浦东自提点", CommandResponseMapper.from(pickup).name());

        var storefront = new Storefront("mer_1", 1, "user_1", "mer_1", "示例自营店", "logo_1",
                "源头好货", "400-100-2000", "上海市浦东新区88号", NOW);
        assertEquals("示例自营店", CommandResponseMapper.from(storefront).shopName());

        var supplier = new Supplier("sup_1", 1, "mer_1", "浙江代发厂", "李厂长", "13700001111",
                "ACTIVE", Set.of("sup_u1"), "secret-hash", "sk_live_", "重点合作");
        var supplierDto = CommandResponseMapper.from(supplier);
        assertEquals("sk_live_", supplierDto.apiKeyPrefix());
        assertEquals("浙江代发厂", supplierDto.name());

        var evidence = new Evidence("ev_1", 1, "buyer_1", "image/png", "abc123", 1024L,
                "private/storage/key", "AFTERSALES", NOW);
        assertEquals("abc123", CommandResponseMapper.from(evidence).sha256());

        var appointment = new Appointment("apt_1", 1, "buyer_1", "mer_1", "lot_1", NOW,
                "周三看货", "REQUESTED", "");
        assertEquals("周三看货", CommandResponseMapper.from(appointment).message());

        var recon = new Reconciliation("rec_1", 1, "fin_1", "mer_1", NOW, "bill-2026-12",
                List.of(), 12, NOW.minusSeconds(86400), NOW, "WECHAT", "payee_1", 10, 2, "MATCHED");
        var reconDto = CommandResponseMapper.from(recon);
        assertEquals("MATCHED", reconDto.status());
        assertEquals(12, reconDto.comparedRows());
    }
}
