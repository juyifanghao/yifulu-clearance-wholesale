package com.yifulu.market.app.mybatis.fulfillment;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import com.yifulu.market.domain.aftersales.adapter.repository.AfterSalesCaseRelationalRepository;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.fulfillment.adapter.repository.FulfillmentDispatchRelationalRepository;
import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRelationalRepository;
import com.yifulu.market.domain.fulfillment.adapter.repository.WechatShippingSyncRelationalRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentDispatchState;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.fulfillment.model.valobj.WechatShippingSyncState;
import com.yifulu.market.domain.invoice.adapter.repository.InvoiceProfileRelationalRepository;
import com.yifulu.market.domain.invoice.adapter.repository.InvoiceRequestRelationalRepository;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceBuyerKind;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceProfileState;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceType;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceProfileMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceRequestMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.WechatShippingSyncMapper;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.apache.ibatis.mapping.BoundSql;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.scripting.defaults.DefaultParameterHandler;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 履约、售后与发票全量 {@link MyBatisExplainGate} 零全表/全索引扫描门禁套件。
 *
 * <p>灌入高基数多商家/多供应商/多买家/多状态种子并执行 {@code ANALYZE TABLE}，
 * 随后对 {@code fulfillment/} 全部 104 条非 INSERT {@code MappedStatement} 执行真实 MySQL 8.0 EXPLAIN 校验。
 */
public final class FulfillmentExplainGateSuite {
    private static final Instant BASE = FulfillmentTestDbFixtures.BASE_TIME;

    private FulfillmentExplainGateSuite() {
    }

    /** 灌入多租户高基数种子数据（6 商家 × 2 供应商 × 6 买家 × 36 订单）以确保真实索引选择率。 */
    public static void seedHighCardinalityForExplain(
            FulfillmentDispatchRelationalRepository dispatchRepo,
            ShipmentRelationalRepository shipmentRepo,
            WechatShippingSyncRelationalRepository wxSyncRepo,
            AfterSalesCaseRelationalRepository afterSalesRepo,
            InvoiceProfileRelationalRepository profileRepo,
            InvoiceRequestRelationalRepository invoiceReqRepo) {
        FulfillmentDispatchState[] dispatchStates = FulfillmentDispatchState.values();
        ShipmentState[] shipmentStates = {
                ShipmentState.SHIPPED, ShipmentState.PARTIALLY_RECEIVED, ShipmentState.RECEIVED, ShipmentState.READY
        };
        WechatShippingSyncState[] syncStates = {
                WechatShippingSyncState.PENDING, WechatShippingSyncState.FAILED, WechatShippingSyncState.SYNCED
        };
        AfterSalesState[] asStates = {
                AfterSalesState.APPLIED, AfterSalesState.RETURN_REQUIRED,
                AfterSalesState.RETURN_IN_TRANSIT, AfterSalesState.APPROVED, AfterSalesState.CLOSED
        };

        for (int idx = 1; idx <= 36; idx++) {
            int merchantIdx = ((idx - 1) % 6) + 1;
            int ownerIdx = ((idx - 1) % 6) + 1;
            int supplierSub = ((idx - 1) % 2) + 1;
            String mid = String.format(Locale.ROOT, "mer_%03d", merchantIdx);
            String uid = String.format(Locale.ROOT, "u_%03d", ownerIdx);
            String sid = String.format(Locale.ROOT, "sup_m%02d_%02d", merchantIdx, supplierSub);
            String oid = String.format(Locale.ROOT, "ord_%04d", 20 + idx);
            Instant ts = BASE.plusSeconds(idx * 10L);

            String dispatchId = String.format(Locale.ROOT, "disp_exp_%03d", idx);
            dispatchRepo.insert(new FulfillmentDispatch(
                    dispatchId, 0L, mid, oid, sid, MarketScene.WHOLESALE.name(),
                    List.of(new FulfillmentDispatch.DispatchLine("ln_1", "lst_exp_" + idx, "基数商品" + idx, "SKU-" + idx,
                            5, 600L)),
                    "收货人" + idx, "1380001" + String.format(Locale.ROOT, "%04d", idx), "义乌商贸城" + idx,
                    Map.of(), dispatchStates[idx % dispatchStates.length].name(), ts, Map.of()));

            String shipmentId = String.format(Locale.ROOT, "ship_exp_%03d", idx);
            ShipmentState shipState = shipmentStates[idx % shipmentStates.length];
            DeliveryMethod method = shipState == ShipmentState.READY ? DeliveryMethod.PICKUP : DeliveryMethod.SHIP;
            String pickupCode = method == DeliveryMethod.PICKUP
                    ? String.format(Locale.ROOT, "%08d", 10000000 + idx)
                    : "";
            String pickupCodeHash = method == DeliveryMethod.PICKUP
                    ? FulfillmentTestDbFixtures.fakeSha256("pickup_exp_" + idx)
                    : "";
            shipmentRepo.insert(new Shipment(
                    shipmentId, 0L, uid, mid, oid, method,
                    Map.of("ln_1", 5), Map.of(),
                    method == DeliveryMethod.SHIP ? "顺丰速运" : "",
                    method == DeliveryMethod.SHIP ? "SF-EXP-" + idx : "",
                    method == DeliveryMethod.PICKUP ? "义乌自提点" + idx : null,
                    method == DeliveryMethod.PICKUP ? ts.plusSeconds(86400) : null,
                    pickupCodeHash,
                    shipState.name(),
                    FulfillmentMode.SUPPLIER_DROPSHIP, sid, dispatchId, "SUPPLIER_PORTAL",
                    method == DeliveryMethod.SHIP ? "SF" : "", "EXT-" + idx, 0, "", "", Map.of(), Set.of(),
                    ts, pickupCode));

            String syncId = WechatShippingSync.idForShipment(shipmentId);
            WechatShippingSyncState syncState = syncStates[idx % syncStates.length];
            wxSyncRepo.insert(new WechatShippingSync(
                    syncId, 0L, uid, mid, oid, shipmentId, "pay_exp_" + idx, "wx_tx_exp_" + idx,
                    1, "SF", "SF-EXP-" + idx, syncState.name(), 0, "", "",
                    ts, syncState == WechatShippingSyncState.SYNCED ? ts : null, ts,
                    "openid_exp_" + idx, false, null, false));

            String caseId = String.format(Locale.ROOT, "as_exp_%03d", idx);
            AfterSalesState asState = asStates[idx % asStates.length];
            var alloc = new RefundBudget.Allocation(Map.of("ln_1", 1), Map.of("ln_1", 1000L), 0L);
            afterSalesRepo.insert(new AfterSalesCase(
                    caseId, 0L, uid, mid, oid, AfterSalesType.RETURN_REFUND.name(), alloc,
                    "基数测试原因" + idx, List.of("ev_exp_" + idx), asState.name(), "",
                    null, null, ts, ts.plusSeconds(600),
                    List.of(new AfterSalesCase.TimelineEntry(ts, uid, "BUYER", "OPENED", asState.name(), "init")),
                    new AfterSalesCase.RefundTarget(Map.of("ln_1", 1), Map.of(), Map.of(), Map.of()),
                    Map.of()));

            String profileId = String.format(Locale.ROOT, "prof_exp_%03d", idx);
            String taxId = String.format(Locale.ROOT, "91330782MA2EXP%04d", idx);
            profileRepo.insert(new InvoiceProfile(
                    profileId, 0L, uid, InvoiceType.NORMAL.name(), InvoiceBuyerKind.ENTERPRISE.name(),
                    "基数抬头企业" + idx, taxId, "exp" + idx + "@yifulu.cn", "", "", "", "",
                    idx % 4 == 0 ? InvoiceProfileState.DELETED.name() : InvoiceProfileState.ACTIVE.name(), ts));

            String reqId = String.format(Locale.ROOT, "inv_exp_%03d", idx);
            InvoiceRequest created = InvoiceRequest.create(
                    reqId, uid, mid, oid, 10500L, InvoiceType.NORMAL.name(), InvoiceBuyerKind.ENTERPRISE.name(),
                    "基数开票企业" + idx, taxId, "exp" + idx + "@yifulu.cn", "", "", "", "", ts);
            invoiceReqRepo.insert(created);
            if (idx % 2 == 1) {
                String docNo = String.format(Locale.ROOT, "BLUE-EXP-%03d", idx);
                InvoiceRequest issued = created.issue(docNo, "ev_inv_exp_" + idx, "fin_01", ts.plusSeconds(5));
                invoiceReqRepo.updateWithOptimisticLock(
                        issued, 0L, Map.of(docNo, FulfillmentTestDbFixtures.fakeSha256("inv_exp_" + idx)));
            }
        }
    }

    /** 对全部 104 条 fulfillment/ 非 INSERT MappedStatement 执行 EXPLAIN 门禁并校验核心索引命中。 */
    public static void verifyFullExplainGate(
            SqlSessionFactory sessionFactory, DataSource dataSource, FieldCryptoSupport cryptoSupport) {
        LocalDateTime cursorTime = LocalDateTime.ofInstant(BASE.plusSeconds(400), ZoneOffset.UTC);
        LocalDateTime dueTime = LocalDateTime.ofInstant(BASE.plusSeconds(900), ZoneOffset.UTC);
        String seedTaxId = "91330782MA2EXP0001";
        String seedBankBidx = cryptoSupport.blindIndex(BlindIndexScope.BANK_ACCOUNT, "6222021001001234567");
        String seedDocSha = FulfillmentTestDbFixtures.fakeSha256("inv_exp_1");
        String seedPickupHash = FulfillmentTestDbFixtures.fakeSha256("pickup_exp_3");

        Map<String, Object> params = new LinkedHashMap<>();
        registerDispatchParams(params, cursorTime);
        registerShipmentParams(params, cursorTime, seedPickupHash);
        registerWechatSyncParams(params, dueTime);
        registerAfterSalesParams(params, cursorTime, dueTime);
        registerInvoiceProfileParams(params, cursorTime, seedTaxId, seedBankBidx);
        registerInvoiceRequestParams(params, cursorTime, seedTaxId, seedDocSha);

        MyBatisExplainGate.ExplainReport report = MyBatisExplainGate.verifyAll(sessionFactory, dataSource, params);
        assertEquals(108, report.statements().size(), "全部 108 条 fulfillment/ 非 INSERT 语句必须逐一通过 EXPLAIN 门禁");

        assertCoreIndexes(report);
        verifyWechatSyncDueIdsCursorExplain(sessionFactory, dataSource, cursorTime, dueTime);
    }

    private static void verifyWechatSyncDueIdsCursorExplain(
            SqlSessionFactory sessionFactory,
            DataSource dataSource,
            LocalDateTime cursorTime,
            LocalDateTime dueTime) {
        String stmtId = WechatShippingSyncMapper.class.getName() + ".selectDueIds";
        MappedStatement ms = sessionFactory.getConfiguration().getMappedStatement(stmtId);
        Map<String, Object> cursorParams = Map.of(
                "state", WechatShippingSyncState.PENDING.name(),
                "now", dueTime,
                "afterTime", cursorTime,
                "afterId", WechatShippingSync.idForShipment("ship_exp_010"),
                "limit", 20);
        BoundSql boundSql = ms.getBoundSql(cursorParams);
        try (Connection conn = dataSource.getConnection();
                PreparedStatement ps = conn.prepareStatement("EXPLAIN FORMAT=JSON " + boundSql.getSql().strip())) {
            new DefaultParameterHandler(ms, cursorParams, boundSql).setParameters(ps);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    throw new AssertionError(stmtId + " (cursor) returned empty EXPLAIN result");
                }
                String explainJson = rs.getString(1);
                List<MyBatisExplainGate.TableAccessPlan> plans = MyBatisExplainGate.extractTablePlans(explainJson);
                assertFalse(plans.isEmpty(), stmtId + " (cursor) returned empty EXPLAIN plans: " + explainJson);
                MyBatisExplainGate.TableAccessPlan plan = plans.get(0);
                assertFalse("ALL".equalsIgnoreCase(plan.accessType()),
                        stmtId + " (cursor) triggered full table scan (ALL): " + plan);
                assertFalse("index".equalsIgnoreCase(plan.accessType()),
                        stmtId + " (cursor) triggered full index scan (index): " + plan);
                assertEquals("ix_wx_ship_sync_poll", plan.key(),
                        stmtId + " (cursor) must hit ix_wx_ship_sync_poll");
                assertFalse(explainJson.contains("\"using_filesort\": true")
                        || explainJson.contains("\"using_filesort\":true"),
                        stmtId + " (cursor) must not trigger Using filesort: " + explainJson);
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("MySQL EXPLAIN verification failed for " + stmtId + " (cursor)", ex);
        }
    }

    private static void registerDispatchParams(Map<String, Object> params, LocalDateTime cursorTime) {
        String p = FulfillmentDispatchMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "disp_exp_001"));
        params.put(p + "selectByIdForUpdate", Map.of("id", "disp_exp_001"));
        params.put(p + "selectByIdAndMerchantId", Map.of("id", "disp_exp_001", "merchantId", "mer_001"));
        params.put(p + "selectByIdAndSupplierId", Map.of("id", "disp_exp_001", "supplierId", "sup_m01_01"));
        params.put(p + "selectByOrderIdAndSupplierId", Map.of("orderId", "ord_0021", "supplierId", "sup_m01_01"));
        params.put(p + "selectIdByOrderIdAndSupplierId", Map.of("orderId", "ord_0021", "supplierId", "sup_m01_01"));
        params.put(p + "selectBySupplierAndStateFirstPage",
                Map.of("supplierId", "sup_m01_01", "state", FulfillmentDispatchState.PENDING.name(), "limit", 20));
        params.put(p + "selectBySupplierAndStateAfterCursor",
                Map.of("supplierId", "sup_m01_01", "state", FulfillmentDispatchState.PENDING.name(),
                        "cursorUpdatedAt", cursorTime, "cursorId", "disp_exp_010", "limit", 20));
        params.put(p + "selectBySupplierAllStatesFirstPage", Map.of("supplierId", "sup_m01_01", "limit", 20));
        params.put(p + "selectBySupplierAllStatesAfterCursor",
                Map.of("supplierId", "sup_m01_01", "cursorUpdatedAt", cursorTime, "cursorId", "disp_exp_010", "limit",
                        20));
        params.put(p + "selectByMerchantAndStateFirstPage",
                Map.of("merchantId", "mer_001", "state", FulfillmentDispatchState.PENDING.name(), "limit", 20));
        params.put(p + "selectByMerchantAndStateAfterCursor",
                Map.of("merchantId", "mer_001", "state", FulfillmentDispatchState.PENDING.name(),
                        "cursorCreatedAt", cursorTime, "cursorId", "disp_exp_010", "limit", 20));
        params.put(p + "selectByMerchantAllStatesFirstPage", Map.of("merchantId", "mer_001", "limit", 20));
        params.put(p + "selectByMerchantAllStatesAfterCursor",
                Map.of("merchantId", "mer_001", "cursorCreatedAt", cursorTime, "cursorId", "disp_exp_010", "limit",
                        20));
        params.put(p + "selectLinesByDispatchId", Map.of("dispatchId", "disp_exp_001"));
        params.put(p + "selectLinesByDispatchIdForUpdate", Map.of("dispatchId", "disp_exp_001"));
        params.put(p + "selectLinesByDispatchIds", Map.of("dispatchIds", List.of("disp_exp_001", "disp_exp_002")));
        params.put(p + "updateDispatchOptimistic", Map.of(
                "id", "disp_exp_001", "merchantId", "mer_001", "receiver", "收货人", "phoneEnc", "e",
                "address", "义乌商贸城", "state", FulfillmentDispatchState.SHIPPED.name(), "expectedVersion", 0L));
        params.put(p + "updateDispatchLinesBatch", Map.of(
                "dispatchId", "disp_exp_001",
                "lines", List.of(new FulfillmentDispatchLineRow(
                        "disp_exp_001", "ln_1", "lst_exp_1", "基数商品1", "SKU-1", 5, 600L, 2, 0))));
        params.put(p + "deleteDispatchLinesByIds", Map.of("dispatchId", "disp_exp_001", "lineIds", List.of("ln_1")));
    }

    private static void registerShipmentParams(
            Map<String, Object> params, LocalDateTime cursorTime, String seedPickupHash) {
        String p = ShipmentMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "ship_exp_001"));
        params.put(p + "selectByIdForUpdate", Map.of("id", "ship_exp_001"));
        params.put(p + "selectByIdAndMerchantId", Map.of("id", "ship_exp_001", "merchantId", "mer_001"));
        params.put(p + "selectByIdAndOwnerId", Map.of("id", "ship_exp_001", "ownerId", "u_001"));
        params.put(p + "selectByIdAndSupplierId", Map.of("id", "ship_exp_001", "supplierId", "sup_m01_01"));
        params.put(p + "selectReadyPickupByCodeHash",
                Map.of("merchantId", "mer_003", "pickupCodeHash", seedPickupHash));
        params.put(p + "selectDueExpressAutoConfirmIds",
                Map.of("state", ShipmentState.SHIPPED.name(), "shippedBefore", cursorTime.minusSeconds(180), "limit",
                        20));
        params.put(p + "selectDueReadyPickupIds",
                Map.of("now", cursorTime.plusDays(1).minusSeconds(180), "limit", 20));
        params.put(p + "selectByOrderId", Map.of("orderId", "ord_0021"));
        params.put(p + "selectByDispatchId", Map.of("dispatchId", "disp_exp_001"));
        params.put(p + "selectBySupplierAndStateFirstPage",
                Map.of("supplierId", "sup_m01_01", "state", ShipmentState.SHIPPED.name(), "limit", 20));
        params.put(p + "selectBySupplierAndStateAfterCursor",
                Map.of("supplierId", "sup_m01_01", "state", ShipmentState.SHIPPED.name(),
                        "cursorUpdatedAt", cursorTime, "cursorId", "ship_exp_010", "limit", 20));
        params.put(p + "selectBySupplierAllStatesFirstPage", Map.of("supplierId", "sup_m01_01", "limit", 20));
        params.put(p + "selectBySupplierAllStatesAfterCursor",
                Map.of("supplierId", "sup_m01_01", "cursorUpdatedAt", cursorTime, "cursorId", "ship_exp_010", "limit",
                        20));
        params.put(p + "selectByMerchantAndStateFirstPage",
                Map.of("merchantId", "mer_001", "state", ShipmentState.SHIPPED.name(), "limit", 20));
        params.put(p + "selectByMerchantAndStateAfterCursor",
                Map.of("merchantId", "mer_001", "state", ShipmentState.SHIPPED.name(),
                        "cursorCreatedAt", cursorTime, "cursorId", "ship_exp_010", "limit", 20));
        params.put(p + "selectByMerchantAllStatesFirstPage", Map.of("merchantId", "mer_001", "limit", 20));
        params.put(p + "selectByMerchantAllStatesAfterCursor",
                Map.of("merchantId", "mer_001", "cursorCreatedAt", cursorTime, "cursorId", "ship_exp_010", "limit",
                        20));
        params.put(p + "selectByOwnerAndStateFirstPage",
                Map.of("ownerId", "u_001", "state", ShipmentState.SHIPPED.name(), "limit", 20));
        params.put(p + "selectByOwnerAndStateAfterCursor",
                Map.of("ownerId", "u_001", "state", ShipmentState.SHIPPED.name(),
                        "cursorCreatedAt", cursorTime, "cursorId", "ship_exp_010", "limit", 20));
        params.put(p + "selectByOwnerAllStatesFirstPage", Map.of("ownerId", "u_001", "limit", 20));
        params.put(p + "selectByOwnerAllStatesAfterCursor",
                Map.of("ownerId", "u_001", "cursorCreatedAt", cursorTime, "cursorId", "ship_exp_010", "limit", 20));
        params.put(p + "selectLinesByShipmentId", Map.of("shipmentId", "ship_exp_001"));
        params.put(p + "selectLinesByShipmentIdForUpdate", Map.of("shipmentId", "ship_exp_001"));
        params.put(p + "selectLinesByShipmentIds", Map.of("shipmentIds", List.of("ship_exp_001", "ship_exp_002")));
        params.put(p + "updateShipmentOptimistic", Map.ofEntries(
                Map.entry("id", "ship_exp_001"),
                Map.entry("merchantId", "mer_001"),
                Map.entry("carrier", "顺丰"),
                Map.entry("trackingNo", "SF1"),
                Map.entry("pickupLocation", "义乌自提点"),
                Map.entry("pickupExpiresAt", cursorTime),
                Map.entry("pickupCodeEnc", "enc"),
                Map.entry("pickupCodeHash", ""),
                Map.entry("state", ShipmentState.SHIPPED.name()),
                Map.entry("carrierCode", "SF"),
                Map.entry("externalShipmentNo", ""),
                Map.entry("trackingCorrectionCount", 0),
                Map.entry("previousCarrier", ""),
                Map.entry("previousTrackingNo", ""),
                Map.entry("expectedVersion", 0L)));
        params.put(p + "updateShipmentLinesBatch", Map.of(
                "shipmentId", "ship_exp_001",
                "lines", List.of(new ShipmentLineRow("ship_exp_001", "ln_1", 5, 2, 0))));
        params.put(p + "deleteShipmentLinesByIds", Map.of("shipmentId", "ship_exp_001", "lineIds", List.of("ln_1")));
    }

    private static void registerWechatSyncParams(Map<String, Object> params, LocalDateTime dueTime) {
        String p = WechatShippingSyncMapper.class.getName() + ".";
        String syncId = WechatShippingSync.idForShipment("ship_exp_001");
        params.put(p + "selectById", Map.of("id", syncId));
        params.put(p + "selectByIdForUpdate", Map.of("id", syncId));
        params.put(p + "selectByShipmentId", Map.of("shipmentId", "ship_exp_001"));
        params.put(p + "selectByOrderId", Map.of("orderId", "ord_0021"));
        params.put(p + "selectDueForSync",
                Map.of("state", WechatShippingSyncState.PENDING.name(), "now", dueTime, "limit", 20));
        params.put(p + "selectDueIds",
                Map.of("state", WechatShippingSyncState.PENDING.name(), "now", dueTime, "limit", 20));
        params.put(p + "updateSyncOptimistic", Map.ofEntries(
                Map.entry("id", syncId),
                Map.entry("paymentId", "pay_exp_1"),
                Map.entry("transactionId", "wx_tx_exp_1"),
                Map.entry("logisticsType", 1),
                Map.entry("expressCompany", "SF"),
                Map.entry("trackingNo", "SF-EXP-1"),
                Map.entry("state", WechatShippingSyncState.SYNCED.name()),
                Map.entry("attempts", 1),
                Map.entry("lastError", ""),
                Map.entry("providerTraceId", "tr_1"),
                Map.entry("nextAttemptAt", dueTime),
                Map.entry("syncedAt", dueTime),
                Map.entry("updatedAt", dueTime),
                Map.entry("payerOpenId", "openid_exp_1"),
                Map.entry("reportedSplitDelivery", false),
                Map.entry("lastUploadAllDelivered", 1),
                Map.entry("finalReportOnly", false),
                Map.entry("expectedVersion", 0L)));
    }

    private static void registerAfterSalesParams(
            Map<String, Object> params, LocalDateTime cursorTime, LocalDateTime dueTime) {
        String p = AfterSalesCaseMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "as_exp_001"));
        params.put(p + "selectByIdForUpdate", Map.of("id", "as_exp_001"));
        params.put(p + "selectByIdAndMerchantId", Map.of("id", "as_exp_001", "merchantId", "mer_001"));
        params.put(p + "selectByIdAndOwnerId", Map.of("id", "as_exp_001", "ownerId", "u_001"));
        params.put(p + "selectByOrderId", Map.of("orderId", "ord_0021"));
        params.put(p + "selectByMerchantAndStateFirstPage",
                Map.of("merchantId", "mer_001", "state", AfterSalesState.APPLIED.name(), "limit", 20));
        params.put(p + "selectByMerchantAndStateAfterCursor",
                Map.of("merchantId", "mer_001", "state", AfterSalesState.APPLIED.name(),
                        "cursorCreatedAt", cursorTime, "cursorId", "as_exp_010", "limit", 20));
        params.put(p + "selectByMerchantAllStatesFirstPage", Map.of("merchantId", "mer_001", "limit", 20));
        params.put(p + "selectByMerchantAllStatesAfterCursor",
                Map.of("merchantId", "mer_001", "cursorCreatedAt", cursorTime, "cursorId", "as_exp_010", "limit", 20));
        params.put(p + "selectByOwnerAndStateFirstPage",
                Map.of("ownerId", "u_001", "state", AfterSalesState.APPLIED.name(), "limit", 20));
        params.put(p + "selectByOwnerAndStateAfterCursor",
                Map.of("ownerId", "u_001", "state", AfterSalesState.APPLIED.name(),
                        "cursorCreatedAt", cursorTime, "cursorId", "as_exp_010", "limit", 20));
        params.put(p + "selectByOwnerAllStatesFirstPage", Map.of("ownerId", "u_001", "limit", 20));
        params.put(p + "selectByOwnerAllStatesAfterCursor",
                Map.of("ownerId", "u_001", "cursorCreatedAt", cursorTime, "cursorId", "as_exp_010", "limit", 20));
        params.put(p + "selectDueForTimeout",
                Map.of("state", AfterSalesState.APPLIED.name(), "now", dueTime, "limit", 20));
        params.put(p + "selectDueTimeoutIds",
                Map.of("state", AfterSalesState.APPLIED.name(), "now", dueTime, "limit", 20));
        params.put(p + "selectLinesByCaseId", Map.of("caseId", "as_exp_001"));
        params.put(p + "selectLinesByCaseIdForUpdate", Map.of("caseId", "as_exp_001"));
        params.put(p + "selectLinesByCaseIds", Map.of("caseIds", List.of("as_exp_001", "as_exp_002")));
        params.put(p + "updateCaseOptimistic", Map.of(
                "id", "as_exp_001", "merchantId", "mer_001",
                "evidenceIdsJson", "[\"ev_exp_1\"]", "timelineJson", "[]",
                "state", AfterSalesState.APPROVED.name(),
                "decisionReason", "ok", "returnCarrier", "SF", "returnTracking", "SF1",
                "reviewDeadline", dueTime, "expectedVersion", 0L));
        params.put(p + "updateLinesBatch", Map.of(
                "caseId", "as_exp_001",
                "lines", List.of(new AfterSalesLineRow("as_exp_001", "ln_1", 1, 1000L, 1, 0, 0, "", 1))));
        params.put(p + "deleteLinesByIds", Map.of("caseId", "as_exp_001", "lineIds", List.of("ln_1")));
    }

    private static void registerInvoiceProfileParams(
            Map<String, Object> params, LocalDateTime cursorTime, String seedTaxId, String seedBankBidx) {
        String p = InvoiceProfileMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "prof_exp_001"));
        params.put(p + "selectByIdAndOwnerId", Map.of("id", "prof_exp_001", "ownerId", "u_001"));
        params.put(p + "selectByTaxId", Map.of("taxId", seedTaxId, "limit", 20));
        params.put(p + "selectActiveByOwnerFirstPage", Map.of("ownerId", "u_001", "limit", 20));
        params.put(p + "selectActiveByOwnerAfterCursor",
                Map.of("ownerId", "u_001", "cursorUpdatedAt", cursorTime, "cursorId", "prof_exp_010", "limit", 20));
        params.put(p + "updateProfileOptimistic", Map.ofEntries(
                Map.entry("id", "prof_exp_001"),
                Map.entry("ownerId", "u_001"),
                Map.entry("invoiceType", InvoiceType.NORMAL.name()),
                Map.entry("buyerKind", InvoiceBuyerKind.ENTERPRISE.name()),
                Map.entry("title", "基数抬头企业1"),
                Map.entry("taxId", seedTaxId),
                Map.entry("email", "exp1@yifulu.cn"),
                Map.entry("bankName", "工商银行"),
                Map.entry("bankAccountEnc", "enc"),
                Map.entry("bankAccountBidx", seedBankBidx),
                Map.entry("registerAddress", "义乌商贸城"),
                Map.entry("registerPhone", "0579-85110001"),
                Map.entry("state", InvoiceProfileState.ACTIVE.name()),
                Map.entry("updatedAt", cursorTime),
                Map.entry("expectedVersion", 0L)));
    }

    private static void registerInvoiceRequestParams(
            Map<String, Object> params, LocalDateTime cursorTime, String seedTaxId, String seedDocSha) {
        String p = InvoiceRequestMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "inv_exp_001"));
        params.put(p + "selectByIdForUpdate", Map.of("id", "inv_exp_001"));
        params.put(p + "selectByIdAndMerchantId", Map.of("id", "inv_exp_001", "merchantId", "mer_001"));
        params.put(p + "selectByIdAndOwnerId", Map.of("id", "inv_exp_001", "ownerId", "u_001"));
        params.put(p + "selectByOrderId", Map.of("orderId", "ord_0021"));
        params.put(p + "selectDocumentByNo", Map.of("documentNo", "BLUE-EXP-001"));
        params.put(p + "selectRequestIdByDocumentNo", Map.of("documentNo", "BLUE-EXP-001"));
        params.put(p + "selectDocumentByIdForUpdate", Map.of("id", 1L));
        params.put(p + "selectDocumentByNoForUpdate", Map.of("documentNo", "BLUE-EXP-001"));
        params.put(p + "selectDocumentByEvidenceId", Map.of("evidenceId", "ev_inv_exp_1"));
        params.put(p + "selectRequestIdByDocumentEvidenceId", Map.of("evidenceId", "ev_inv_exp_1"));
        params.put(p + "selectDocumentBySha256", Map.of("fileSha256", seedDocSha));
        params.put(p + "selectRequestIdByDocumentSha256", Map.of("fileSha256", seedDocSha));
        params.put(p + "selectByMerchantAndStateFirstPage",
                Map.of("merchantId", "mer_001", "state", InvoiceRequestState.ISSUED.name(), "limit", 20));
        params.put(p + "selectByMerchantAndStateAfterCursor",
                Map.of("merchantId", "mer_001", "state", InvoiceRequestState.ISSUED.name(),
                        "cursorCreatedAt", cursorTime, "cursorId", "inv_exp_010", "limit", 20));
        params.put(p + "selectByMerchantAllStatesFirstPage", Map.of("merchantId", "mer_001", "limit", 20));
        params.put(p + "selectByMerchantAllStatesAfterCursor",
                Map.of("merchantId", "mer_001", "cursorCreatedAt", cursorTime, "cursorId", "inv_exp_010", "limit", 20));
        params.put(p + "selectByOwnerAndStateFirstPage",
                Map.of("ownerId", "u_001", "state", InvoiceRequestState.ISSUED.name(), "limit", 20));
        params.put(p + "selectByOwnerAndStateAfterCursor",
                Map.of("ownerId", "u_001", "state", InvoiceRequestState.ISSUED.name(),
                        "cursorCreatedAt", cursorTime, "cursorId", "inv_exp_010", "limit", 20));
        params.put(p + "selectByOwnerAllStatesFirstPage", Map.of("ownerId", "u_001", "limit", 20));
        params.put(p + "selectByOwnerAllStatesAfterCursor",
                Map.of("ownerId", "u_001", "cursorCreatedAt", cursorTime, "cursorId", "inv_exp_010", "limit", 20));
        params.put(p + "selectDocumentsByRequestId", Map.of("invoiceRequestId", "inv_exp_001"));
        params.put(p + "selectDocumentsByRequestIdForUpdate", Map.of("invoiceRequestId", "inv_exp_001"));
        params.put(p + "selectDocumentsByRequestIds",
                Map.of("invoiceRequestIds", List.of("inv_exp_001", "inv_exp_003")));
        params.put(p + "updateRequestOptimistic", Map.ofEntries(
                Map.entry("id", "inv_exp_001"),
                Map.entry("merchantId", "mer_001"),
                Map.entry("amountCents", 10500L),
                Map.entry("invoiceType", InvoiceType.NORMAL.name()),
                Map.entry("buyerKind", InvoiceBuyerKind.ENTERPRISE.name()),
                Map.entry("title", "基数开票企业1"),
                Map.entry("taxId", seedTaxId),
                Map.entry("email", "exp1@yifulu.cn"),
                Map.entry("bankName", "工商银行"),
                Map.entry("bankAccountEnc", "enc"),
                Map.entry("registerAddress", "义乌商贸城"),
                Map.entry("registerPhone", "0579-85110001"),
                Map.entry("state", InvoiceRequestState.ISSUED.name()),
                Map.entry("invoiceNo", "BLUE-EXP-001"),
                Map.entry("evidenceId", "ev_inv_exp_1"),
                Map.entry("issuedBy", "fin_01"),
                Map.entry("issuedAt", cursorTime),
                Map.entry("rejectReason", ""),
                Map.entry("redFlushReason", ""),
                Map.entry("redFlushInvoiceNo", "RED-DUMMY"),
                Map.entry("redFlushEvidenceId", "ev_red_dummy"),
                Map.entry("redFlushedBy", ""),
                Map.entry("redFlushedAt", cursorTime),
                Map.entry("updatedAt", cursorTime),
                Map.entry("issuerMode", "PLATFORM_SELF_OPERATED"),
                Map.entry("expectedVersion", 1L)));
        params.put(p + "updateDocumentVerification", Map.of(
                "id", 1L, "invoiceRequestId", "inv_exp_001", "evidenceId", "ev_inv_exp_1",
                "fileSha256", seedDocSha, "amountCents", 10500L, "verifiedBy", "fin_02", "verifiedAt", cursorTime));
    }

    private static void assertCoreIndexes(MyBatisExplainGate.ExplainReport report) {
        String dp = FulfillmentDispatchMapper.class.getName() + ".";
        assertEquals("uk_dispatch_order_supplier",
                report.requireStatement(dp + "selectByOrderIdAndSupplierId").tablePlans().get(0).key());
        assertEquals("ix_dispatch_supplier_state_updated",
                report.requireStatement(dp + "selectBySupplierAndStateAfterCursor").tablePlans().get(0).key());
        assertEquals("ix_dispatch_merchant_state_created",
                report.requireStatement(dp + "selectByMerchantAndStateAfterCursor").tablePlans().get(0).key());

        String sp = ShipmentMapper.class.getName() + ".";
        MyBatisExplainGate.StatementExplainResult pickupExplain = report
                .requireStatement(sp + "selectReadyPickupByCodeHash");
        MyBatisExplainGate.TableAccessPlan pickupPlan = pickupExplain.tablePlans().get(0);
        assertEquals("ix_shipment_merchant_pickup", pickupPlan.key(),
                "P0-4 门店自提核销点查必须命中 ix_shipment_merchant_pickup 复合索引");
        assertFalse("ALL".equalsIgnoreCase(pickupPlan.accessType()),
                "P0-4 门店自提核销点查禁止全表扫描: " + pickupPlan);
        assertFalse(pickupExplain.rawJson().contains("\"using_filesort\": true")
                || pickupExplain.rawJson().contains("\"using_filesort\":true"),
                "P0-4 门店自提核销点查禁止 Using filesort: " + pickupExplain.rawJson());
        assertEquals("ix_shipment_order_id",
                report.requireStatement(sp + "selectByOrderId").tablePlans().get(0).key());
        assertEquals("ix_shipment_dispatch_id",
                report.requireStatement(sp + "selectByDispatchId").tablePlans().get(0).key());
        assertEquals("ix_shipment_supplier_state_updated",
                report.requireStatement(sp + "selectBySupplierAndStateAfterCursor").tablePlans().get(0).key());
        assertEquals("ix_shipment_merchant_state_created",
                report.requireStatement(sp + "selectByMerchantAndStateAfterCursor").tablePlans().get(0).key());
        assertEquals("ix_shipment_owner_state_created",
                report.requireStatement(sp + "selectByOwnerAndStateAfterCursor").tablePlans().get(0).key());
        assertEquals("ix_shipment_state_method_created",
                report.requireStatement(sp + "selectDueExpressAutoConfirmIds").tablePlans().get(0).key());
        assertEquals("ix_shipment_state_method_pickup_expires",
                report.requireStatement(sp + "selectDueReadyPickupIds").tablePlans().get(0).key());

        String wp = WechatShippingSyncMapper.class.getName() + ".";
        assertEquals("uk_wx_ship_sync_shipment",
                report.requireStatement(wp + "selectByShipmentId").tablePlans().get(0).key());
        assertEquals("ix_wx_ship_sync_order",
                report.requireStatement(wp + "selectByOrderId").tablePlans().get(0).key());
        assertEquals("ix_wx_ship_sync_poll",
                report.requireStatement(wp + "selectDueForSync").tablePlans().get(0).key());
        assertEquals("ix_wx_ship_sync_poll",
                report.requireStatement(wp + "selectDueIds").tablePlans().get(0).key());

        String ap = AfterSalesCaseMapper.class.getName() + ".";
        assertEquals("ix_after_sales_order",
                report.requireStatement(ap + "selectByOrderId").tablePlans().get(0).key());
        assertEquals("ix_after_sales_merchant_state_created",
                report.requireStatement(ap + "selectByMerchantAndStateAfterCursor").tablePlans().get(0).key());
        assertEquals("ix_after_sales_owner_state_created",
                report.requireStatement(ap + "selectByOwnerAndStateAfterCursor").tablePlans().get(0).key());
        assertEquals("ix_after_sales_state_deadline",
                report.requireStatement(ap + "selectDueForTimeout").tablePlans().get(0).key());
        assertEquals("ix_after_sales_state_deadline",
                report.requireStatement(ap + "selectDueTimeoutIds").tablePlans().get(0).key());

        String pp = InvoiceProfileMapper.class.getName() + ".";
        assertEquals("ix_invoice_profile_tax_id",
                report.requireStatement(pp + "selectByTaxId").tablePlans().get(0).key());
        assertEquals("ix_invoice_profile_owner_state",
                report.requireStatement(pp + "selectActiveByOwnerAfterCursor").tablePlans().get(0).key());

        String rp = InvoiceRequestMapper.class.getName() + ".";
        assertEquals("uk_invoice_request_order",
                report.requireStatement(rp + "selectByOrderId").tablePlans().get(0).key());
        assertEquals("uk_invoice_doc_no",
                report.requireStatement(rp + "selectDocumentByNo").tablePlans().get(0).key());
        assertEquals("PRIMARY",
                report.requireStatement(rp + "selectDocumentByIdForUpdate").tablePlans().get(0).key());
        assertEquals("uk_invoice_doc_no",
                report.requireStatement(rp + "selectDocumentByNoForUpdate").tablePlans().get(0).key());
        assertEquals("uk_invoice_doc_evidence",
                report.requireStatement(rp + "selectDocumentByEvidenceId").tablePlans().get(0).key());
        assertEquals("uk_invoice_doc_sha256",
                report.requireStatement(rp + "selectDocumentBySha256").tablePlans().get(0).key());
        assertEquals("ix_invoice_request_merchant_state",
                report.requireStatement(rp + "selectByMerchantAndStateAfterCursor").tablePlans().get(0).key());
        assertEquals("ix_invoice_request_owner_state",
                report.requireStatement(rp + "selectByOwnerAndStateAfterCursor").tablePlans().get(0).key());
        assertEquals("ix_invoice_doc_request",
                report.requireStatement(rp + "selectDocumentsByRequestIdForUpdate").tablePlans().get(0).key());
    }
}
