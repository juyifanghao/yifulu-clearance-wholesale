package com.yifulu.market.volume;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentDispatchState;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceBuyerKind;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceType;
import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;

/**
 * 确定性领域聚合构造工厂。
 *
 * <p>严格通过生产领域聚合构造器实例化对象，确保所有领域不变量校验、序列化结构与
 * {@code AggregateEnvelopeCipher} 加密路径与真实系统完全一致。
 */
final class VolumeDatasetFactory {
    static final String[] CATEGORIES = {"EQUIPMENT", "PACKAGING", "GENERAL"};
    static final String ADMIN_USER_ID = "usr_bench_admin";
    static final String BUYER_USER_ID = "usr_bench_buyer";
    static final String MULTI_MERCHANT_USER_ID = "usr_bench_multi_mch";
    static final String MEGA_MERCHANT_USER_ID = "usr_bench_mega_mch";
    static final String SUPPLIER_USER_ID = "usr_bench_supplier";

    static final String MEGA_MERCHANT_ID = "mch_mega_0001";
    static final String NORMAL_MERCHANT_ID = "mch_std_0001";
    static final String BENCH_SUPPLIER_ID = "sup_bench_0001";
    static final String NORMAL_LISTING_ID = "lst_bench_normal";
    static final String MEGA_PICKUP_LISTING_ID = "lst_bench_mega_pickup";
    static final String WRITE_BENCH_LISTING_ID = "lst_bench_write";
    static final String LEGACY_INVOICE_ID = "inv_legacy_bench";
    static final String LEGACY_EVIDENCE_ID = "evi_legacy_bench";

    private VolumeDatasetFactory() {
    }

    static String userId(int index) {
        return String.format("usr_vol_%06d", index);
    }

    static String merchantId(int index, int multiCount) {
        if (index == 0) {
            return MEGA_MERCHANT_ID;
        }
        if (index <= multiCount) {
            return String.format("mch_multi_%04d", index);
        }
        return String.format("mch_std_%04d", index - multiCount);
    }

    static String supplierId(int index) {
        return index == 0 ? BENCH_SUPPLIER_ID : String.format("sup_vol_%05d", index);
    }

    static String listingId(int index) {
        return String.format("lst_vol_%06d", index);
    }

    static String orderId(int index) {
        return String.format("ord_vol_%07d", index);
    }

    static String paymentId(int index) {
        return String.format("pay_vol_%07d", index);
    }

    static String refundId(int index) {
        return String.format("ref_vol_%07d", index);
    }

    static String afterSalesId(int index) {
        return String.format("afs_vol_%07d", index);
    }

    static String shipmentId(int index) {
        return String.format("shp_vol_%07d", index);
    }

    static String dispatchId(int index) {
        return String.format("dsp_vol_%07d", index);
    }

    static String invoiceId(int index) {
        return String.format("inv_vol_%07d", index);
    }

    static String evidenceId(int index) {
        return String.format("evi_vol_%07d", index);
    }

    static RoleDefinition platformAdminRole() {
        return new RoleDefinition(
                "role_preset_PLATFORM__ADMIN",
                0,
                RoleScopeType.PLATFORM.name(),
                "",
                PermissionCatalog.ROLE_ADMIN,
                "平台管理员",
                PermissionCatalog.platformPreset(PermissionCatalog.ROLE_ADMIN),
                true);
    }

    static RoleBinding platformAdminBinding(String userId) {
        return new RoleBinding(
                "rb_preset_PLATFORM__" + userId + "_ADMIN",
                0,
                userId,
                RoleScopeType.PLATFORM.name(),
                "",
                "role_preset_PLATFORM__ADMIN",
                true);
    }

    static UserAccount user(String id, String login, String passwordHash) {
        return new UserAccount(id, 0, login, passwordHash, "", Set.of(), true);
    }

    static Merchant merchant(int index, int totalMerchants, int multiCount, String ownerId) {
        String id = merchantId(index, multiCount);
        MerchantState state;
        if (index == 0 || index <= multiCount + 2 || index < totalMerchants - 5) {
            state = MerchantState.ACTIVE;
        } else if (index < totalMerchants - 2) {
            state = MerchantState.APPLIED;
        } else {
            state = MerchantState.SUSPENDED;
        }
        SellerType sellerType = index == 0
                ? SellerType.SELF_OPERATED
                : (index % 3 == 0 ? SellerType.FACTORY : SellerType.MERCHANT);
        return new Merchant(
                id,
                0,
                ownerId,
                index == 0 ? "易富路自营供应链有限公司" : "华东工业设备商行" + index,
                "qual_ref_" + id,
                Set.of("EQUIPMENT", "PACKAGING", "GENERAL"),
                Map.of(),
                state.name(),
                "基线准入通过",
                "payee_" + id,
                sellerType == SellerType.SELF_OPERATED,
                sellerType);
    }

    static Storefront storefront(Merchant merchant, Instant now) {
        return new Storefront(
                merchant.id(),
                0,
                merchant.ownerId(),
                merchant.id(),
                merchant.legalName() + "官方店",
                "media_logo_" + merchant.id(),
                "生产规模基线测试店铺",
                "400-800-" + String.format("%04d", Math.abs(merchant.id().hashCode()) % 10000),
                "浙江省义乌市国际商贸城产业园 " + merchant.id(),
                now);
    }

    static PickupPoint pickupPoint(String merchantId, int seq, Instant now) {
        String id = String.format("pkp_%s_%06d", merchantId, seq);
        return new PickupPoint(
                id,
                0,
                merchantId,
                "直营自提门店-" + seq,
                "浙江省义乌市稠城街道物流园" + (seq % 100) + "号仓-" + seq,
                "1380000" + String.format("%04d", seq % 10000),
                "08:30-19:30",
                true,
                now);
    }

    static Supplier supplier(int index, String merchantId, Set<String> members) {
        String id = supplierId(index);
        return new Supplier(
                id,
                0,
                merchantId,
                index == 0 ? "基线核心代发工厂" : "合作代发工厂-" + index,
                "张经理" + index,
                "1390000" + String.format("%04d", index % 10000),
                SupplierState.ACTIVE.name(),
                members,
                "",
                "",
                "基线代发供应商");
    }

    static WholesaleOffer wholesaleOffer(
            String id,
            String merchantId,
            String spuId,
            String skuCode,
            String title,
            String category,
            long unitPriceCents,
            FulfillmentMode fulfillmentMode,
            String supplierId) {
        Set<DeliveryMethod> methods = fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP
                ? Set.of(DeliveryMethod.SHIP)
                : Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP);
        return new WholesaleOffer(
                id,
                0,
                merchantId,
                spuId,
                skuCode,
                title,
                category,
                "台",
                1,
                1,
                List.of(
                        new WholesaleOffer.Tier(1, unitPriceCents),
                        new WholesaleOffer.Tier(10, Math.max(100L, unitPriceCents - 500L))),
                "",
                methods,
                1500L,
                "生产规模基线批发商品说明：" + title,
                List.of("media_img_" + id),
                Map.of("型号", skuCode, "材质", "304不锈钢"),
                fulfillmentMode,
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? supplierId : "",
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? "SUP-" + skuCode : "",
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? Math.max(100L, unitPriceCents * 7 / 10) : null);
    }

    static ClearanceLot clearanceLot(
            String id,
            String merchantId,
            String title,
            String category,
            long priceCents,
            Instant expiresAt,
            FulfillmentMode fulfillmentMode,
            String supplierId) {
        Set<DeliveryMethod> methods = fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP
                ? Set.of(DeliveryMethod.SHIP)
                : Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP);
        var disclosure = new Disclosure(
                "NEW_OVERSTOCK",
                "外观轻微存放痕迹，功能完好",
                2025,
                "浙江义乌仓",
                List.of("media_lot_" + id),
                "支持发物流或仓库自提",
                "签收 48 小时内凭开箱视频受理售后",
                "v2.1");
        return new ClearanceLot(
                id,
                0,
                merchantId,
                title,
                category,
                ClearanceSaleMode.PIECE.name(),
                List.of(new ClearanceLot.AssetLine("AST-" + id, title, 1, "台")),
                priceCents,
                false,
                disclosure,
                methods,
                2000L,
                expiresAt,
                fulfillmentMode,
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? supplierId : "",
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? "SUP-LOT-" + id : "",
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? Math.max(100L, priceCents * 7 / 10) : null);
    }

    static InventoryItem inventory(String id, String merchantId, int onHand, int sold, boolean replenishable) {
        return new InventoryItem(id, 0, merchantId, onHand, 0, sold, replenishable, 0, 0);
    }

    static Listing listing(
            String id,
            String merchantId,
            MarketScene scene,
            String targetId,
            ListingState state,
            Instant publishedAt) {
        return new Listing(
                id,
                0,
                merchantId,
                scene.name(),
                targetId,
                0,
                state.name(),
                state == ListingState.PUBLISHED ? "审核通过" : "",
                state == ListingState.PUBLISHED ? publishedAt : null,
                targetId);
    }

    static Instant distributedCreatedAt(Instant baseTime, Random rng) {
        // 15% 在近 7 天，35% 在近 8~30 天，50% 在 31~90 天，便于 7d/30d/all 看板窗口有区分度
        double bucket = rng.nextDouble();
        long offsetSeconds;
        if (bucket < 0.15) {
            offsetSeconds = rng.nextInt(7 * 86400);
        } else if (bucket < 0.50) {
            offsetSeconds = 7L * 86400 + rng.nextInt(23 * 86400);
        } else {
            offsetSeconds = 30L * 86400 + rng.nextInt(60 * 86400);
        }
        return baseTime.minusSeconds(offsetSeconds);
    }

    static TradeOrder tradeOrder(
            String id,
            String buyerId,
            String merchantId,
            String listingId,
            MarketScene scene,
            FulfillmentMode fulfillmentMode,
            String supplierId,
            long unitPriceCents,
            int qty,
            TradeOrderState state,
            OrderPaymentState paymentState,
            boolean shipped,
            boolean received,
            Instant createdAt) {
        long goodsCents = unitPriceCents * qty;
        long freightCents = 1500L;
        long totalCents = goodsCents + freightCents;
        var line = new OrderLine(
                "line_1",
                listingId,
                listingId,
                0,
                "高速包装机工业款-" + listingId,
                qty,
                goodsCents,
                "TIER_1",
                "{\"snapshot\":\"baseline\"}",
                "",
                fulfillmentMode,
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? supplierId : "",
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? "SUP-" + listingId : "",
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? Math.max(100L, unitPriceCents * 7 / 10) : null);
        var delivery = new Delivery(
                DeliveryMethod.SHIP,
                "收货人" + buyerId,
                "13700001234",
                "江苏省苏州市工业园区金鸡湖大道 88 号");
        Map<String, Integer> shippedMap = shipped ? Map.of("line_1", qty) : Map.of();
        Map<String, Integer> receivedMap = received ? Map.of("line_1", qty) : Map.of();
        return new TradeOrder(
                id,
                0,
                buyerId,
                merchantId,
                scene.name(),
                List.of(line),
                goodsCents,
                freightCents,
                totalCents,
                delivery,
                "payee_" + merchantId,
                state.name(),
                paymentState.name(),
                shippedMap,
                receivedMap,
                RefundBudget.empty(),
                createdAt,
                state == TradeOrderState.PENDING_PAYMENT
                        ? createdAt.plusSeconds(180L * 86400)
                        : createdAt.plusSeconds(1800),
                merchantId.equals(MEGA_MERCHANT_ID) ? SellerType.SELF_OPERATED.name() : SellerType.MERCHANT.name());
    }

    static PaymentOrder paymentOrder(
            String id,
            String buyerId,
            String merchantId,
            String orderId,
            long amountCents,
            PaymentOrderState state,
            Instant paidAt) {
        return new PaymentOrder(
                id,
                0,
                buyerId,
                merchantId,
                orderId,
                PaymentChannel.TEST.name(),
                "payee_" + merchantId,
                amountCents,
                state.name(),
                state == PaymentOrderState.SUCCEEDED ? "TXN_" + id : "",
                state == PaymentOrderState.SUCCEEDED ? paidAt : null,
                0L);
    }

    static PaymentVoucher paymentVoucher(
            String id,
            String buyerId,
            String merchantId,
            String paymentId,
            String evidenceId,
            PaymentVoucherState state,
            Instant submittedAt) {
        return new PaymentVoucher(
                id,
                0,
                buyerId,
                merchantId,
                paymentId,
                List.of(evidenceId),
                "对公转账回单 " + id,
                state.name(),
                state == PaymentVoucherState.SUBMITTED ? "" : ADMIN_USER_ID,
                state == PaymentVoucherState.SUBMITTED ? "" : "BANKREF_" + id,
                submittedAt);
    }

    static RefundOrder refundOrder(
            String id,
            String buyerId,
            String merchantId,
            String orderId,
            String paymentId,
            long amountCents,
            RefundOrderState state,
            Instant effectiveAt) {
        boolean confirmed = state == RefundOrderState.SUCCEEDED;
        return new RefundOrder(
                id,
                0,
                buyerId,
                merchantId,
                orderId,
                paymentId,
                "",
                amountCents,
                state.name(),
                confirmed ? "RFD_" + id : "",
                confirmed ? effectiveAt : null,
                MEGA_MERCHANT_USER_ID,
                confirmed ? ADMIN_USER_ID : null,
                confirmed ? effectiveAt : null,
                confirmed ? effectiveAt : null,
                PaymentChannel.TEST.name(),
                confirmed ? "SUCCESS" : "");
    }

    static AfterSalesCase afterSalesCase(
            String id,
            String buyerId,
            String merchantId,
            String orderId,
            long refundCents,
            AfterSalesState state,
            Instant createdAt) {
        var allocation = new RefundBudget.Allocation(Map.of("line_1", 1), Map.of("line_1", refundCents), 0L);
        var opened = AfterSalesCase.TimelineEntry.of(
                createdAt,
                buyerId,
                AfterSalesActorRole.BUYER,
                AfterSalesTimelineAction.OPENED,
                AfterSalesState.APPLIED,
                "基线售后单");
        return new AfterSalesCase(
                id,
                0,
                buyerId,
                merchantId,
                orderId,
                AfterSalesType.REFUND_ONLY.name(),
                allocation,
                "商品规格不符申请售后",
                List.of("evi_afs_" + id),
                state.name(),
                state == AfterSalesState.APPLIED ? "" : "审核处理",
                "",
                "",
                createdAt,
                createdAt.plusSeconds(72 * 3600),
                List.of(opened));
    }

    static Shipment shipment(
            String id,
            String buyerId,
            String merchantId,
            String orderId,
            int qty,
            boolean received,
            FulfillmentMode fulfillmentMode,
            String supplierId,
            String dispatchId) {
        ShipmentState state = received ? ShipmentState.RECEIVED : ShipmentState.SHIPPED;
        return new Shipment(
                id,
                0,
                buyerId,
                merchantId,
                orderId,
                DeliveryMethod.SHIP,
                Map.of("line_1", qty),
                received ? Map.of("line_1", qty) : Map.of(),
                "顺丰速运",
                "SF" + id.replace("shp_vol_", ""),
                "",
                null,
                "",
                state.name(),
                fulfillmentMode,
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? supplierId : "",
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? dispatchId : "",
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? "SUPPLIER_PORTAL" : "OPS_MANUAL",
                "SF",
                "",
                0,
                "",
                "");
    }

    static FulfillmentDispatch dispatch(
            String id,
            String merchantId,
            String orderId,
            String supplierId,
            String listingId,
            MarketScene scene,
            int qty,
            boolean shipped,
            Instant createdAt) {
        var line = new FulfillmentDispatch.DispatchLine(
                "line_1",
                listingId,
                "高速包装机工业款-" + listingId,
                "SUP-" + listingId,
                qty,
                7000L);
        return new FulfillmentDispatch(
                id,
                0,
                merchantId,
                orderId,
                supplierId,
                scene.name(),
                List.of(line),
                "代发收货人",
                "13700005678",
                "浙江省杭州市滨江区江南大道 100 号",
                shipped ? Map.of("line_1", qty) : Map.of(),
                shipped ? FulfillmentDispatchState.SHIPPED.name() : FulfillmentDispatchState.PENDING.name(),
                createdAt);
    }

    static Evidence invoiceEvidence(String id, String ownerId, Instant createdAt) {
        String hex = String.format("%064x", id.hashCode() & 0xffffffffL);
        return new Evidence(
                id,
                0,
                ownerId,
                "application/pdf",
                hex,
                4096L,
                "invoices/" + id + ".pdf",
                EvidencePurpose.INVOICE.name(),
                createdAt);
    }

    static InvoiceRequest invoiceRequest(
            String id,
            String buyerId,
            String merchantId,
            String orderId,
            long amountCents,
            String evidenceId,
            boolean tracksDocumentsFromCreation,
            Instant createdAt) {
        return invoiceRequest(
                id, buyerId, merchantId, orderId, amountCents, evidenceId,
                tracksDocumentsFromCreation, List.of(), createdAt);
    }

    static InvoiceRequest invoiceRequest(
            String id,
            String buyerId,
            String merchantId,
            String orderId,
            long amountCents,
            String evidenceId,
            boolean tracksDocumentsFromCreation,
            List<TaxInvoiceDocument> history,
            Instant createdAt) {
        return new InvoiceRequest(
                id,
                0,
                buyerId,
                merchantId,
                orderId,
                amountCents,
                InvoiceType.NORMAL.name(),
                InvoiceBuyerKind.ENTERPRISE.name(),
                "杭州基线采购有限公司",
                "91330100MA27VOL001",
                "finance@baseline-example.test",
                "中国工商银行杭州分行",
                "1202020209900001234",
                "浙江省杭州市西湖区文三路 99 号",
                "0571-88880000",
                InvoiceRequestState.ISSUED.name(),
                "INVNO-" + id,
                evidenceId,
                ADMIN_USER_ID,
                createdAt,
                "",
                "",
                "",
                "",
                "",
                null,
                createdAt,
                createdAt,
                history,
                tracksDocumentsFromCreation);
    }

    static TaxInvoiceDocument invoiceDocument(
            String invoiceId, String evidenceId, long amountCents, Instant issuedAt) {
        String invoiceNo = "INVNO-" + invoiceId;
        return new TaxInvoiceDocument(
                invoiceNo,
                invoiceNo,
                evidenceId,
                amountCents,
                ADMIN_USER_ID,
                issuedAt,
                ADMIN_USER_ID,
                issuedAt);
    }

    static CommandReceipt commandReceipt(
            String id,
            String ownerId,
            String command,
            String resultType,
            String resultJson,
            Instant createdAt) {
        return new CommandReceipt(id, 0, ownerId, command, "fp_" + id, resultType, resultJson, createdAt);
    }

    static AuditEntry auditEntry(
            String id,
            String ownerId,
            String merchantId,
            String targetId,
            Instant occurredAt) {
        return new AuditEntry(
                id, 0, ownerId, merchantId, "order.place", "TradeOrder", targetId, "req_" + id, occurredAt);
    }

    static OutboxEvent outboxEvent(
            String id,
            String merchantId,
            String actorId,
            String targetId,
            boolean sent,
            Instant occurredAt) {
        return new OutboxEvent(
                id,
                0,
                merchantId,
                OutboxEventType.ORDER_PAID.name(),
                "TradeOrder",
                targetId,
                0,
                actorId,
                occurredAt,
                Map.of("orderId", targetId),
                sent ? OutboxEventState.SENT.name() : OutboxEventState.NEW.name(),
                sent ? 1 : 0,
                sent ? occurredAt.plusSeconds(3600) : occurredAt.plusSeconds(180L * 86400));
    }

    static Session session(String id, String ownerId, Instant expiresAt, boolean revoked) {
        return new Session(id, 0, ownerId, expiresAt, revoked);
    }

    static Reconciliation reconciliation(String id, Instant createdAt) {
        return new Reconciliation(
                id,
                0,
                ADMIN_USER_ID,
                "",
                createdAt,
                "bill_" + id,
                List.of(),
                200,
                createdAt.minusSeconds(86400),
                createdAt,
                PaymentChannel.TEST.name(),
                "payee_" + MEGA_MERCHANT_ID,
                180,
                20,
                "MATCHED");
    }

    static Quotation quotation(String id, String buyerId, String merchantId, String lotId, Instant baseTime) {
        return new Quotation(
                id,
                0,
                buyerId,
                merchantId,
                lotId,
                0,
                ClearanceSaleMode.PIECE.name(),
                2,
                18000L,
                "清仓询价基线测试",
                QuotationState.REQUESTED.name(),
                baseTime.plusSeconds(3 * 86400),
                null);
    }

    static Appointment appointment(String id, String buyerId, String merchantId, String lotId, Instant baseTime) {
        return new Appointment(
                id,
                0,
                buyerId,
                merchantId,
                lotId,
                baseTime.minusSeconds(3600),
                "申请现场验货",
                AppointmentState.REQUESTED.name(),
                "");
    }
}
