package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.fulfillment.FulfillmentConcurrencyAndLockSuite;
import com.yifulu.market.app.mybatis.fulfillment.FulfillmentExplainGateSuite;
import com.yifulu.market.app.mybatis.fulfillment.FulfillmentSqlCountingDataSource;
import com.yifulu.market.app.mybatis.fulfillment.FulfillmentTestDbFixtures;
import com.yifulu.market.domain.aftersales.adapter.repository.AfterSalesCaseRelationalRepository;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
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
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.crypto.FieldCryptoErrorCode;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisAfterSalesCaseRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisFulfillmentDispatchRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisInvoiceProfileRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisInvoiceRequestRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisShipmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisWechatShippingSyncRelationalRepository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;

/**
 * 业务域 #6（代发派单、物流包裹、微信发货同步、售后工单与电子发票）真实 MySQL 8.0.31 集成测试。
 *
 * <p>自动创建并于 {@code finally} 清理专属临时库 {@code yifulu_phase2_fulfillment_<uuid>_test}，覆盖：
 * <ol>
 *   <li>Flyway V1–V4 建表 + {@link MyBatisConfigurationGuard#verify(SqlSessionFactory)}；</li>
 *   <li>6 大聚合全字段往返、中文满长加密、跨行/跨列 AAD 搬运拒绝、三方隔离、历史包袱字段拒绝、红冲待核验 {@code amount_cents = NULL} 往返；</li>
 *   <li>8 线程 {@code CyclicBarrier} 并发唯一防重压测（{@code uk_dispatch_order_supplier}、{@code uk_invoice_request_order}、
 *       {@code uk_invoice_doc_no}、{@code uk_invoice_doc_sha256}）+ O(1) 单 SQL 查重；</li>
 *   <li>{@code AfterSalesCase} 严格超时扫描边界（{@code review_deadline < now} 返回，{@code == now} 不返回，覆盖三态）；</li>
 *   <li>{@code REPEATABLE READ} 主子表当前读一致回归；</li>
 *   <li>高基数种子 + {@code ANALYZE TABLE} + 全量 {@link MyBatisExplainGate}（0 条 {@code ALL}、0 条 {@code index}）。</li>
 * </ol>
 */
class FulfillmentAfterSalesInvoiceRelationalMySqlIT {
    private static final String AES_KEY_1_HEX = "202122232425262728292a2b2c2d2e2f101112131415161718191a1b1c1d1e1f";
    private static final String AES_KEY_2_HEX = "e0d1c2b3a495867768594a3b2c1d0e0f1f2e3d4c5b6a798897a6b5c4d3e2f100";
    private static final String HMAC_KEY_HEX = "55aa55aa55aa55aa55aa55aa55aa55aaffeeddccbbaa99887766554433221100";
    private static final Instant BASE = FulfillmentTestDbFixtures.BASE_TIME;

    @Test
    void fullSixAggregatesRoundTripConcurrencyTimeoutRepeatableReadAndExplainGateOnRealMysql() throws Exception {
        FulfillmentTestDbFixtures.MysqlTarget target = FulfillmentTestDbFixtures.resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = FulfillmentTestDbFixtures.TEMP_DB_PREFIX + suffix + "_test";
        String tempJdbcUrl = target.prefixUrl() + tempDb + target.querySuffix();

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            FulfillmentTestDbFixtures.recreateTempDatabase(admin, tempDb);
            try (HikariDataSource rawPool = FulfillmentTestDbFixtures.createPool(tempJdbcUrl, target.user(),
                    target.password())) {
                MigrateResult migrateResult = Flyway.configure()
                        .dataSource(rawPool)
                        .locations("classpath:db/migration-v2")
                        .load()
                        .migrate();
                assertEquals(5, migrateResult.migrationsExecuted);
                assertEquals("5", migrateResult.targetSchemaVersion);

                FieldCipher cipher = FieldCipher.fromKeyringSpec(
                        "k1:" + AES_KEY_1_HEX + ",k2:" + AES_KEY_2_HEX, "k2");
                BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
                var crypto = new FieldCryptoSupport(cipher, hasher);
                var countingDataSource = new FulfillmentSqlCountingDataSource(rawPool);
                SqlSessionFactory sessionFactory = FulfillmentMyBatisMappers
                        .buildGuardedSessionFactory(countingDataSource);
                MyBatisConfigurationGuard.verify(sessionFactory);

                FulfillmentDispatchRelationalRepository dispatchRepo = new MyBatisFulfillmentDispatchRelationalRepository(
                        sessionFactory, crypto);
                ShipmentRelationalRepository shipmentRepo = new MyBatisShipmentRelationalRepository(sessionFactory,
                        crypto);
                WechatShippingSyncRelationalRepository wxSyncRepo = new MyBatisWechatShippingSyncRelationalRepository(
                        sessionFactory, crypto);
                AfterSalesCaseRelationalRepository afterSalesRepo = new MyBatisAfterSalesCaseRelationalRepository(
                        sessionFactory);
                InvoiceProfileRelationalRepository profileRepo = new MyBatisInvoiceProfileRelationalRepository(
                        sessionFactory, crypto);
                InvoiceRequestRelationalRepository invoiceReqRepo = new MyBatisInvoiceRequestRelationalRepository(
                        sessionFactory, crypto);

                // 预置基础用户/商家/供应商/订单（满足外键约束）
                FulfillmentTestDbFixtures.seedBaseEntities(rawPool, crypto, 12, 6, 2, 70);

                // 1) 六大聚合全字段往返、加密满长、AAD 搬运拦截、三方隔离与历史包袱拒绝
                verifyFulfillmentDispatchRoundTripIsolationAndAad(rawPool, dispatchRepo);
                verifyShipmentRoundTripPickupAadIsolationAndKeyset(rawPool, countingDataSource, shipmentRepo);
                verifyWechatShippingSyncRoundTripPollAndUniqueness(rawPool, wxSyncRepo);
                verifyAfterSalesCaseRoundTripLegacyRejectionAndStrictTimeout(afterSalesRepo);
                verifyInvoiceProfileSevenEncryptedColsAadTaxLookupAndKeyset(rawPool, profileRepo);
                verifyInvoiceRequestSevenEncryptedColsRedFlushNullAndLifecycle(rawPool, countingDataSource,
                        invoiceReqRepo);

                // 2) 8 线程 CyclicBarrier 并发唯一防重压测 + O(1) 单条 SQL 查重
                FulfillmentConcurrencyAndLockSuite.verifyEightThreadUniquenessStress(
                        rawPool, countingDataSource, crypto, dispatchRepo, invoiceReqRepo);

                // 3) REPEATABLE READ 主子表当前读一致回归
                FulfillmentConcurrencyAndLockSuite.verifyRepeatableReadCurrentReadConsistency(
                        sessionFactory, dispatchRepo, shipmentRepo, afterSalesRepo, invoiceReqRepo);

                // 4) 高基数多商家/多供应商种子 + ANALYZE TABLE + 全量 MyBatisExplainGate
                FulfillmentExplainGateSuite.seedHighCardinalityForExplain(
                        dispatchRepo, shipmentRepo, wxSyncRepo, afterSalesRepo, profileRepo, invoiceReqRepo);
                FulfillmentTestDbFixtures.analyzeFulfillmentDomainTables(rawPool);
                FulfillmentExplainGateSuite.verifyFullExplainGate(sessionFactory, rawPool, crypto);
            } finally {
                FulfillmentTestDbFixtures.dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private static void verifyFulfillmentDispatchRoundTripIsolationAndAad(
            DataSource rawPool, FulfillmentDispatchRelationalRepository dispatchRepo) throws Exception {
        String maxReceiver = FulfillmentTestDbFixtures.repeatChinese("义乌易富路收货联系人", 80);
        String maxPhone = "138-0000-1234-EXT-9988776655443322110099".substring(0, 40);
        String maxAddress = FulfillmentTestDbFixtures.repeatChinese("浙江省金华市义乌市国际商贸城五区进口商品馆", 500);
        var line1 = new FulfillmentDispatch.DispatchLine("ln_a", "lst_1", "夏季纯棉T恤", "SUP-SKU-01", 20, 1250L);
        var line2 = new FulfillmentDispatch.DispatchLine("ln_b", "lst_2", "清仓牛仔裤", "", 10, null);
        FulfillmentDispatch d1 = new FulfillmentDispatch(
                "disp_rt_001", 0L, "mer_001", "ord_0005", "sup_m01_01", MarketScene.WHOLESALE.name(),
                List.of(line1, line2), maxReceiver, maxPhone, maxAddress,
                Map.of(), FulfillmentDispatchState.PENDING.name(), BASE, Map.of());
        FulfillmentDispatch d2 = new FulfillmentDispatch(
                "disp_rt_002", 0L, "mer_002", "ord_0006", "sup_m02_01", MarketScene.CLEARANCE.name(),
                List.of(line1), "王五", "13900003333", "杭州市余杭区",
                Map.of(), FulfillmentDispatchState.PENDING.name(), BASE.plusSeconds(5), Map.of());
        dispatchRepo.insert(d1);
        dispatchRepo.insert(d2);

        FulfillmentDispatch loaded = dispatchRepo.findById("disp_rt_001").orElseThrow();
        assertEquals(d1, loaded);
        assertEquals(d1, dispatchRepo.findByOrderIdAndSupplierId("ord_0005", "sup_m01_01").orElseThrow());

        // 跨商家/跨供应商显式隔离
        assertTrue(dispatchRepo.findByIdAndMerchantId("disp_rt_001", "mer_001").isPresent());
        assertTrue(dispatchRepo.findByIdAndMerchantId("disp_rt_001", "mer_002").isEmpty());
        assertTrue(dispatchRepo.findByIdAndSupplierId("disp_rt_001", "sup_m01_01").isPresent());
        assertTrue(dispatchRepo.findByIdAndSupplierId("disp_rt_001", "sup_m01_02").isEmpty());

        // 状态推进与乐观锁冲突
        FulfillmentDispatch partial = loaded.recordShipped(Map.of("ln_a", 8));
        dispatchRepo.updateWithOptimisticLock(partial, 0L);
        BusinessException conflict = assertThrows(
                BusinessException.class,
                () -> dispatchRepo.updateWithOptimisticLock(loaded.syncWithRefunded(Map.of("ln_b", 10)), 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), conflict.code());

        FulfillmentDispatch synced = dispatchRepo.findById("disp_rt_001").orElseThrow()
                .syncWithRefunded(Map.of("ln_b", 10));
        dispatchRepo.updateWithOptimisticLock(synced, 1L);
        FulfillmentDispatch afterSync = dispatchRepo.findById("disp_rt_001").orElseThrow();
        assertEquals(Map.of("ln_a", 8), afterSync.shipped());
        assertEquals(Map.of("ln_b", 10), afterSync.refunded());

        // 验证数据库密文不含明文 + 跨行/跨列 AAD 搬运拒绝
        String rawAddr1 = FulfillmentTestDbFixtures.readRawStringColumn(
                rawPool, "fulfillment_dispatch", "id", "disp_rt_001", "address_enc");
        assertFalse(rawAddr1.contains("义乌"));
        String rawPhone1 = FulfillmentTestDbFixtures.readRawStringColumn(
                rawPool, "fulfillment_dispatch", "id", "disp_rt_001", "phone_enc");
        String rawAddr2 = FulfillmentTestDbFixtures.readRawStringColumn(
                rawPool, "fulfillment_dispatch", "id", "disp_rt_002", "address_enc");

        // 跨行搬运
        FulfillmentTestDbFixtures.updateRawStringColumn(
                rawPool, "fulfillment_dispatch", "id", "disp_rt_001", "address_enc", rawAddr2);
        FieldCryptoException crossRowEx = assertThrows(
                FieldCryptoException.class, () -> dispatchRepo.findById("disp_rt_001"));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, crossRowEx.errorCode());
        // 跨列搬运
        FulfillmentTestDbFixtures.updateRawStringColumn(
                rawPool, "fulfillment_dispatch", "id", "disp_rt_001", "address_enc", rawPhone1);
        FieldCryptoException crossColEx = assertThrows(
                FieldCryptoException.class, () -> dispatchRepo.findById("disp_rt_001"));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, crossColEx.errorCode());
        // 恢复原密文
        FulfillmentTestDbFixtures.updateRawStringColumn(
                rawPool, "fulfillment_dispatch", "id", "disp_rt_001", "address_enc", rawAddr1);
        assertEquals(afterSync, dispatchRepo.findById("disp_rt_001").orElseThrow());

        // 游标分页验证
        var supPage = dispatchRepo.listBySupplierKeyset("sup_m01_01", null, null, null, 10);
        assertTrue(supPage.items().stream().anyMatch(item -> "disp_rt_001".equals(item.id())));
        var merPage = dispatchRepo.listByMerchantKeyset(
                "mer_001", FulfillmentDispatchState.PARTIALLY_SHIPPED, null, null, 10);
        assertTrue(merPage.items().stream().anyMatch(item -> "disp_rt_001".equals(item.id())));
    }

    private static void verifyShipmentRoundTripPickupAadIsolationAndKeyset(
            DataSource rawPool,
            FulfillmentSqlCountingDataSource countingDataSource,
            ShipmentRelationalRepository shipmentRepo)
            throws Exception {
        Shipment express = new Shipment(
                "ship_rt_001", 0L, "u_001", "mer_001", "ord_0005", DeliveryMethod.SHIP,
                Map.of("ln_a", 8, "ln_b", 4), Map.of(), "顺丰速运", "SF-RT-001",
                null, null, "", ShipmentState.SHIPPED.name(),
                FulfillmentMode.SUPPLIER_DROPSHIP, "sup_m01_01", "disp_rt_001", "SUPPLIER_PORTAL",
                "SF", "EXT-RT-001", 0, "", "", Map.of(), Set.of(), BASE);
        shipmentRepo.insert(express);

        // 拒绝写入已废弃的历史包袱字段 refundCasesBeforeDispatch（与 AfterSalesCase / InvoiceRequest 保持一致）
        Shipment legacyRefundCases = new Shipment(
                "ship_legacy_reject", 0L, "u_001", "mer_001", "ord_0005", DeliveryMethod.SHIP,
                Map.of("ln_a", 1), Map.of(), "顺丰速运", "SF-LEGACY-001",
                null, null, "", ShipmentState.SHIPPED.name(),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL",
                "SF", "", 0, "", "", Map.of(), Set.of("as_legacy_001"));
        assertThrows(IllegalArgumentException.class, () -> shipmentRepo.insert(legacyRefundCases));

        Shipment corrected = express.correctTracking("中通快递", "ZTO", "ZTO-RT-002");
        shipmentRepo.updateWithOptimisticLock(corrected, 0L);
        Shipment partialRec = corrected.receive(Map.of("ln_a", 5)).shipment();
        shipmentRepo.updateWithOptimisticLock(partialRec, 1L);
        Shipment inTransitRef = partialRec.refundInTransit(Map.of("ln_a", 3, "ln_b", 4));
        shipmentRepo.updateWithOptimisticLock(inTransitRef, 2L);
        assertEquals(inTransitRef, shipmentRepo.findById("ship_rt_001").orElseThrow());

        // 自提包裹 + pickup_location_enc AAD 加密与删除行更新
        Shipment pickup1 = new Shipment(
                "ship_rt_pick_01", 0L, "u_002", "mer_001", "ord_0007", DeliveryMethod.PICKUP,
                Map.of("ln_1", 3, "ln_2", 2), Map.of(), "", "",
                "义乌国际商贸城二区北门12号自提仓", BASE.plusSeconds(86400), "sha256_pick_hash_01",
                ShipmentState.READY.name(), FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL",
                "", "", 0, "", "", Map.of(), Set.of());
        Shipment pickup2 = new Shipment(
                "ship_rt_pick_02", 0L, "u_003", "mer_002", "ord_0008", DeliveryMethod.PICKUP,
                Map.of("ln_1", 2), Map.of(), "", "",
                "杭州市萧山区自提点", BASE.plusSeconds(86400), "sha256_pick_hash_02",
                ShipmentState.READY.name(), FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL",
                "", "", 0, "", "", Map.of(), Set.of());
        shipmentRepo.insert(pickup1);
        shipmentRepo.insert(pickup2);

        // 跨行 AAD 搬运拒绝（pickup_location_enc）
        String rawLoc1 = FulfillmentTestDbFixtures.readRawStringColumn(
                rawPool, "shipment", "id", "ship_rt_pick_01", "pickup_location_enc");
        String rawLoc2 = FulfillmentTestDbFixtures.readRawStringColumn(
                rawPool, "shipment", "id", "ship_rt_pick_02", "pickup_location_enc");
        assertFalse(rawLoc1.contains("义乌"));
        FulfillmentTestDbFixtures.updateRawStringColumn(
                rawPool, "shipment", "id", "ship_rt_pick_01", "pickup_location_enc", rawLoc2);
        FieldCryptoException tamperEx = assertThrows(
                FieldCryptoException.class, () -> shipmentRepo.findById("ship_rt_pick_01"));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, tamperEx.errorCode());
        FulfillmentTestDbFixtures.updateRawStringColumn(
                rawPool, "shipment", "id", "ship_rt_pick_01", "pickup_location_enc", rawLoc1);

        // reduceOrCancelReadyPickup 移除一整行商品明细
        Shipment reducedPickup = pickup1.reduceOrCancelReadyPickup(Map.of("ln_2", 2));
        shipmentRepo.updateWithOptimisticLock(reducedPickup, 0L);
        assertEquals(Map.of("ln_1", 3), shipmentRepo.findById("ship_rt_pick_01").orElseThrow().quantities());

        // 三方视角显式隔离 + 空白 supplierId 不得命中公司仓包裹
        assertTrue(shipmentRepo.findByIdAndMerchantId("ship_rt_001", "mer_001").isPresent());
        assertTrue(shipmentRepo.findByIdAndMerchantId("ship_rt_001", "mer_002").isEmpty());
        assertTrue(shipmentRepo.findByIdAndOwnerId("ship_rt_001", "u_001").isPresent());
        assertTrue(shipmentRepo.findByIdAndOwnerId("ship_rt_001", "u_002").isEmpty());
        assertTrue(shipmentRepo.findByIdAndSupplierId("ship_rt_001", "sup_m01_01").isPresent());
        assertTrue(shipmentRepo.findByIdAndSupplierId("ship_rt_001", "sup_m01_02").isEmpty());
        assertTrue(shipmentRepo.findByIdAndSupplierId("ship_rt_pick_01", "").isEmpty());
        assertEquals(1, shipmentRepo.listByOrderId("ord_0005").size());
        assertEquals(1, shipmentRepo.listByDispatchId("disp_rt_001").size());

        // 供应商直查分页 SQL 条数固定（1 主表 + 1 批量 IN 子表 = 2 条 SQL，无 N+1）
        countingDataSource.resetCount();
        var supPage = shipmentRepo.listBySupplierKeyset("sup_m01_01", ShipmentState.RECEIVED, null, null, 20);
        assertEquals(1, supPage.items().size());
        assertEquals(2, countingDataSource.executedSqlCount(), "供应商包裹分页应固定 2 条 SQL（主表 + 批量 IN 明细）");
        assertFalse(shipmentRepo.listByMerchantKeyset("mer_001", null, null, null, 20).items().isEmpty());
        assertFalse(shipmentRepo.listByOwnerKeyset("u_001", null, null, null, 20).items().isEmpty());
    }

    private static void verifyWechatShippingSyncRoundTripPollAndUniqueness(
            DataSource rawPool, WechatShippingSyncRelationalRepository wxSyncRepo) throws Exception {
        WechatShippingSync syncPendingDue = new WechatShippingSync(
                WechatShippingSync.idForShipment("ship_rt_001"), 0L, "u_001", "mer_001", "ord_0005", "ship_rt_001",
                "pay_001", "wx_tx_001", 1, "ZTO", "ZTO-RT-002", WechatShippingSyncState.PENDING.name(),
                0, "", "", BASE, null, BASE, "oUpF8uMuAJO_M2pxb1Q9zNjWeS6o", true, Boolean.FALSE, true);
        WechatShippingSync syncFuture = new WechatShippingSync(
                WechatShippingSync.idForShipment("ship_rt_pick_01"), 0L, "u_002", "mer_001", "ord_0007",
                "ship_rt_pick_01", "pay_002", "wx_tx_002", 4, "", "", WechatShippingSyncState.PENDING.name(),
                0, "", "", BASE.plusSeconds(600), null, BASE, "oUpF8uMuAJO_OTHER_OPENID", false, null, false);
        wxSyncRepo.insert(syncPendingDue);
        wxSyncRepo.insert(syncFuture);

        assertEquals(syncPendingDue, wxSyncRepo.findByShipmentId("ship_rt_001").orElseThrow());
        assertEquals(1, wxSyncRepo.listByOrderId("ord_0005").size());

        // 重复 shipment_id 冲突受控映射
        WechatShippingSync dupShipment = new WechatShippingSync(
                "wxship_dup_other_pk", 0L, "u_001", "mer_001", "ord_0005", "ship_rt_001",
                "pay_001", "wx_tx_001", 1, "ZTO", "ZTO-RT-002", WechatShippingSyncState.PENDING.name(),
                0, "", "", BASE, null, BASE, "oUpF8uMuAJO_M2pxb1Q9zNjWeS6o", false, null, false);
        BusinessException dupEx = assertThrows(BusinessException.class, () -> wxSyncRepo.insert(dupShipment));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), dupEx.code());

        // payer_open_id_enc AAD 跨行搬运拒绝
        String rawOpenId1 = FulfillmentTestDbFixtures.readRawStringColumn(
                rawPool, "wechat_shipping_sync", "id", syncPendingDue.id(), "payer_open_id_enc");
        String rawOpenId2 = FulfillmentTestDbFixtures.readRawStringColumn(
                rawPool, "wechat_shipping_sync", "id", syncFuture.id(), "payer_open_id_enc");
        assertFalse(rawOpenId1.contains("oUpF8"));
        FulfillmentTestDbFixtures.updateRawStringColumn(
                rawPool, "wechat_shipping_sync", "id", syncPendingDue.id(), "payer_open_id_enc", rawOpenId2);
        FieldCryptoException tamperEx = assertThrows(
                FieldCryptoException.class, () -> wxSyncRepo.findById(syncPendingDue.id()));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, tamperEx.errorCode());
        FulfillmentTestDbFixtures.updateRawStringColumn(
                rawPool, "wechat_shipping_sync", "id", syncPendingDue.id(), "payer_open_id_enc", rawOpenId1);

        // 轮询队列：到期返回，未到期不返回；markFailed 后 FAILED 队列可捞出
        List<WechatShippingSync> duePending = wxSyncRepo.listDueForSync(WechatShippingSyncState.PENDING, BASE, 10);
        assertEquals(List.of(syncPendingDue.id()), duePending.stream().map(WechatShippingSync::id).toList());

        WechatShippingSync failed = syncPendingDue.markFailed("WX_40001_BUSY", BASE.plusSeconds(1));
        wxSyncRepo.updateWithOptimisticLock(failed, 0L);
        List<WechatShippingSync> dueFailed = wxSyncRepo.listDueForSync(WechatShippingSyncState.FAILED,
                failed.nextAttemptAt(), 10);
        assertEquals(List.of(failed.id()), dueFailed.stream().map(WechatShippingSync::id).toList());
        WechatShippingSync synced = failed.markSynced("wx_trace_999", BASE.plusSeconds(100));
        wxSyncRepo.updateWithOptimisticLock(synced, 1L);
        assertEquals(synced, wxSyncRepo.findById(synced.id()).orElseThrow());
    }

    private static void verifyAfterSalesCaseRoundTripLegacyRejectionAndStrictTimeout(
            AfterSalesCaseRelationalRepository afterSalesRepo) {
        var alloc = new RefundBudget.Allocation(
                Map.of("ln_1", 3, "ln_2", 2), Map.of("ln_1", 3000L, "ln_2", 2000L), 500L);
        var multiPoolTarget = new AfterSalesCase.RefundTarget(
                Map.of("ln_1", 1), Map.of("ln_1", 1, "ln_2", 2),
                Map.of("ln_1", 1), Map.of("ln_1", "ship_rt_001"));
        AfterSalesCase opened = AfterSalesCase.open(
                "as_rt_001", "u_001", "mer_001", "ord_0005", AfterSalesType.RETURN_REFUND,
                alloc, "颜色不符且部分少件", List.of("ev_as_1", "ev_as_2", "ev_as_3"),
                multiPoolTarget, BASE, BASE.plusSeconds(3600));
        afterSalesRepo.insert(opened);
        assertEquals(opened, afterSalesRepo.findById("as_rt_001").orElseThrow());

        // 跨商家与跨买家隔离
        assertTrue(afterSalesRepo.findByIdAndMerchantId("as_rt_001", "mer_001").isPresent());
        assertTrue(afterSalesRepo.findByIdAndMerchantId("as_rt_001", "mer_002").isEmpty());
        assertTrue(afterSalesRepo.findByIdAndOwnerId("as_rt_001", "u_001").isPresent());
        assertTrue(afterSalesRepo.findByIdAndOwnerId("as_rt_001", "u_002").isEmpty());

        // 全流程时间线与结算实扣未发数量往返
        var step1 = opened.review(true, "同意退货", null, AfterSalesCase.TimelineEntry.of(
                BASE.plusSeconds(10), "mer_op_1", AfterSalesActorRole.MERCHANT,
                AfterSalesTimelineAction.MERCHANT_APPROVED, AfterSalesState.RETURN_REQUIRED, "同意退货"));
        afterSalesRepo.updateWithOptimisticLock(step1, 0L);
        var step2 = step1.returnGoods("顺丰速运", "SF-RET-001", AfterSalesCase.TimelineEntry.of(
                BASE.plusSeconds(20), "u_001", AfterSalesActorRole.BUYER,
                AfterSalesTimelineAction.RETURN_SHIPPED, AfterSalesState.RETURN_IN_TRANSIT, "已寄出"));
        afterSalesRepo.updateWithOptimisticLock(step2, 1L);
        var step3 = step2.inspectReturn(true, "验货无误", null, AfterSalesCase.TimelineEntry.of(
                BASE.plusSeconds(30), "mer_op_1", AfterSalesActorRole.MERCHANT,
                AfterSalesTimelineAction.RETURN_INSPECTED, AfterSalesState.APPROVED, "验货无误"));
        afterSalesRepo.updateWithOptimisticLock(step3, 2L);
        var step4 = step3.refundRequested(AfterSalesCase.TimelineEntry.of(
                BASE.plusSeconds(40), "fin_01", AfterSalesActorRole.PLATFORM,
                AfterSalesTimelineAction.REFUND_REQUESTED, AfterSalesState.REFUNDING, "发起退款"));
        afterSalesRepo.updateWithOptimisticLock(step4, 3L);
        var step5 = step4.refunded(AfterSalesCase.TimelineEntry.of(
                BASE.plusSeconds(50), "fin_01", AfterSalesActorRole.PLATFORM,
                AfterSalesTimelineAction.REFUND_CONFIRMED, AfterSalesState.REFUNDED, "退款到账"))
                .withSettlementFacts(null, Map.of("ln_1", 1));
        afterSalesRepo.updateWithOptimisticLock(step5, 4L);
        AfterSalesCase hydrated = afterSalesRepo.findById("as_rt_001").orElseThrow();
        assertEquals(step5, hydrated);
        assertEquals(6, hydrated.timeline().size());
        assertEquals(List.of("ev_as_1", "ev_as_2", "ev_as_3"), hydrated.evidenceIds());

        // 彻底拒绝 legacyRestockSource=true / parcelRefundFact / reviewedParcels 写入
        AfterSalesCase legacyCase = new AfterSalesCase(
                "as_legacy_reject", 0L, "u_001", "mer_001", "ord_0005", AfterSalesType.REFUND_ONLY.name(),
                alloc, "旧字段拒绝验证", List.of("ev_leg_1"), AfterSalesState.APPLIED.name(), "",
                null, null, BASE, BASE.plusSeconds(3600), List.of(), null, true);
        assertThrows(IllegalArgumentException.class, () -> afterSalesRepo.insert(legacyCase));

        AfterSalesCase withReviewedParcel = hydrated.reviewHistoricalParcel("ship_rt_001", "ln_1", 1);
        assertThrows(IllegalArgumentException.class,
                () -> afterSalesRepo.updateWithOptimisticLock(withReviewedParcel, 5L));

        // 严格超时扫描验证（GAP-AFTERSALES-01）：review_deadline < now 返回，== now 不返回，覆盖三态
        Instant checkNow = BASE.plusSeconds(10000);
        for (AfterSalesState timeoutState : List.of(
                AfterSalesState.APPLIED, AfterSalesState.RETURN_REQUIRED, AfterSalesState.RETURN_IN_TRANSIT)) {
            String tag = timeoutState.name().toLowerCase();
            insertTimeoutProbe(afterSalesRepo, "as_to_lt_" + tag, timeoutState, checkNow.minusMillis(1));
            insertTimeoutProbe(afterSalesRepo, "as_to_eq_" + tag, timeoutState, checkNow);
            insertTimeoutProbe(afterSalesRepo, "as_to_gt_" + tag, timeoutState, checkNow.plusMillis(1));
            insertTimeoutProbe(afterSalesRepo, "as_to_null_" + tag, timeoutState, null);

            List<AfterSalesCase> due = afterSalesRepo.listDueForTimeout(timeoutState, checkNow, 50);
            List<String> dueIds = due.stream().map(AfterSalesCase::id).toList();
            assertTrue(dueIds.contains("as_to_lt_" + tag), timeoutState + ": review_deadline < now 必须命中");
            assertFalse(dueIds.contains("as_to_eq_" + tag), timeoutState + ": review_deadline == now 严禁返回（TLA+ 严格边界）");
            assertFalse(dueIds.contains("as_to_gt_" + tag), timeoutState + ": review_deadline > now 严禁返回");
            assertFalse(dueIds.contains("as_to_null_" + tag), timeoutState + ": review_deadline IS NULL 严禁返回");
        }
        assertFalse(afterSalesRepo.listByOrderId("ord_0005").isEmpty());
        assertFalse(afterSalesRepo.listByMerchantKeyset("mer_001", AfterSalesState.REFUNDED, null, null, 10).items()
                .isEmpty());
        assertFalse(afterSalesRepo.listByOwnerKeyset("u_001", null, null, null, 10).items().isEmpty());
    }

    private static void insertTimeoutProbe(
            AfterSalesCaseRelationalRepository afterSalesRepo, String id, AfterSalesState state, Instant deadline) {
        var alloc = new RefundBudget.Allocation(Map.of("ln_1", 1), Map.of("ln_1", 1000L), 0L);
        afterSalesRepo.insert(new AfterSalesCase(
                id, 0L, "u_004", "mer_003", "ord_0009", AfterSalesType.RETURN_REFUND.name(), alloc,
                "超时扫描探测", List.of("ev_to_" + id), state.name(), "",
                state == AfterSalesState.RETURN_IN_TRANSIT ? "顺丰" : null,
                state == AfterSalesState.RETURN_IN_TRANSIT ? "SF-TO-1" : null,
                BASE, deadline,
                List.of(new AfterSalesCase.TimelineEntry(BASE, "u_004", "BUYER", "OPENED", state.name(), "probe")),
                null, false, null, Map.of(), Map.of()));
    }

    private static void verifyInvoiceProfileSevenEncryptedColsAadTaxLookupAndKeyset(
            DataSource rawPool, InvoiceProfileRelationalRepository profileRepo) throws Exception {
        String maxTitle = FulfillmentTestDbFixtures.repeatChinese("浙江义乌易富路进出口供应链科技有限公司", 120);
        String taxId = "91330782MA2SPEC777";
        String email = "finance-special-invoice-very-long-mailbox-address-test@yifulu-supply-chain.cn";
        String maxBankName = FulfillmentTestDbFixtures.repeatChinese("中国工商银行股份有限公司义乌商贸城支行", 120);
        String maxBankAcc = "622202120800123456789012345678901234567890123456789012345678";
        String maxRegAddr = FulfillmentTestDbFixtures.repeatChinese("浙江省金华市义乌市福田街道银海路国际商贸城商务大楼", 200);
        String maxRegPhone = "0579-85581234-EXT-0011223344556677889900".substring(0, 40);

        InvoiceProfile p1 = new InvoiceProfile(
                "prof_rt_001", 0L, "u_001", InvoiceType.SPECIAL.name(), InvoiceBuyerKind.ENTERPRISE.name(),
                maxTitle, taxId, email, maxBankName, maxBankAcc, maxRegAddr, maxRegPhone,
                InvoiceProfileState.ACTIVE.name(), BASE.plusSeconds(10));
        InvoiceProfile p2 = new InvoiceProfile(
                "prof_rt_002", 0L, "u_001", InvoiceType.NORMAL.name(), InvoiceBuyerKind.PERSONAL.name(),
                "张三个人抬头", "", "zhangsan@yifulu.cn", "", "", "", "",
                InvoiceProfileState.ACTIVE.name(), BASE.plusSeconds(20));
        InvoiceProfile p3Deleted = new InvoiceProfile(
                "prof_rt_003", 0L, "u_001", InvoiceType.NORMAL.name(), InvoiceBuyerKind.PERSONAL.name(),
                "已删除抬头", "", "", "", "", "", "",
                InvoiceProfileState.DELETED.name(), BASE.plusSeconds(30));
        InvoiceProfile pOtherOwner = new InvoiceProfile(
                "prof_rt_004", 0L, "u_002", InvoiceType.SPECIAL.name(), InvoiceBuyerKind.ENTERPRISE.name(),
                "其他买家抬头", "91330782MA2OTHER88", "other@yifulu.cn", "建设银行义乌分行",
                "6217001234567890123", "杭州市滨江区", "0571-88889999",
                InvoiceProfileState.ACTIVE.name(), BASE.plusSeconds(40));
        profileRepo.insert(p1);
        profileRepo.insert(p2);
        profileRepo.insert(p3Deleted);
        profileRepo.insert(pOtherOwner);

        assertEquals(p1, profileRepo.findById("prof_rt_001").orElseThrow());
        assertTrue(profileRepo.findByIdAndOwnerId("prof_rt_001", "u_001").isPresent());
        assertTrue(profileRepo.findByIdAndOwnerId("prof_rt_001", "u_002").isEmpty());

        // 7 列密文非明文 + 跨行/跨列 AAD 搬运拒绝
        for (String col : List.of(
                "title_enc", "tax_id_enc", "email_enc", "bank_name_enc",
                "bank_account_enc", "register_address_enc", "register_phone_enc")) {
            String rawVal1 = FulfillmentTestDbFixtures.readRawStringColumn(rawPool, "invoice_profile", "id",
                    "prof_rt_001", col);
            String rawValOther = FulfillmentTestDbFixtures.readRawStringColumn(rawPool, "invoice_profile", "id",
                    "prof_rt_004", col);
            assertNotEquals(maxTitle, rawVal1);
            FulfillmentTestDbFixtures.updateRawStringColumn(rawPool, "invoice_profile", "id", "prof_rt_001", col,
                    rawValOther);
            FieldCryptoException ex = assertThrows(FieldCryptoException.class,
                    () -> profileRepo.findById("prof_rt_001"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, ex.errorCode(),
                    "invoice_profile." + col + " 跨行搬运必须拒绝");
            FulfillmentTestDbFixtures.updateRawStringColumn(rawPool, "invoice_profile", "id", "prof_rt_001", col,
                    rawVal1);
        }
        // 跨列搬运（把 bank_name_enc 粘贴到 title_enc）
        String rawTitle = FulfillmentTestDbFixtures.readRawStringColumn(rawPool, "invoice_profile", "id", "prof_rt_001",
                "title_enc");
        String rawBank = FulfillmentTestDbFixtures.readRawStringColumn(rawPool, "invoice_profile", "id", "prof_rt_001",
                "bank_name_enc");
        FulfillmentTestDbFixtures.updateRawStringColumn(rawPool, "invoice_profile", "id", "prof_rt_001", "title_enc",
                rawBank);
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED,
                assertThrows(FieldCryptoException.class, () -> profileRepo.findById("prof_rt_001")).errorCode());
        FulfillmentTestDbFixtures.updateRawStringColumn(rawPool, "invoice_profile", "id", "prof_rt_001", "title_enc",
                rawTitle);

        // 归一化税号盲索引反查（小写 + 连字符也能命中）
        List<InvoiceProfile> byTax = profileRepo.findByTaxId("9133-0782-ma2spec777", 10);
        assertEquals(List.of("prof_rt_001"), byTax.stream().map(InvoiceProfile::id).toList());

        // 仅 ACTIVE 游标分页（排除 DELETED）
        var page1 = profileRepo.listActiveByOwnerKeyset("u_001", null, null, 1);
        assertEquals(List.of("prof_rt_002"), page1.items().stream().map(InvoiceProfile::id).toList());
        assertTrue(page1.hasMore());
        var page2 = profileRepo.listActiveByOwnerKeyset("u_001", page1.nextCursorTime(), page1.nextCursorId(), 1);
        assertEquals(List.of("prof_rt_001"), page2.items().stream().map(InvoiceProfile::id).toList());
        assertFalse(page2.hasMore());

        // 更新与逻辑删除
        InvoiceProfile deletedP2 = p2.delete(BASE.plusSeconds(50));
        profileRepo.updateWithOptimisticLock(deletedP2, 0L);
        assertEquals(InvoiceProfileState.DELETED.name(), profileRepo.findById("prof_rt_002").orElseThrow().state());
    }

    private static void verifyInvoiceRequestSevenEncryptedColsRedFlushNullAndLifecycle(
            DataSource rawPool,
            FulfillmentSqlCountingDataSource countingDataSource,
            InvoiceRequestRelationalRepository invoiceReqRepo)
            throws Exception {
        String maxTitle = FulfillmentTestDbFixtures.repeatChinese("浙江义乌自营开票采购企业有限公司", 120);
        String maxBankName = FulfillmentTestDbFixtures.repeatChinese("中国农业银行股份有限公司义乌分行营业部", 120);
        String maxRegAddr = FulfillmentTestDbFixtures.repeatChinese("浙江省金华市义乌市稠城街道工人北路商贸总部", 200);

        InvoiceRequest req = InvoiceRequest.create(
                "inv_rt_001", "u_001", "mer_001", "ord_0010", 10500L,
                InvoiceType.SPECIAL.name(), InvoiceBuyerKind.ENTERPRISE.name(),
                maxTitle, "91330782MA2REQ0001", "req@yifulu.cn",
                maxBankName, "62284800123456789012345", maxRegAddr, "0579-85580001", BASE);
        InvoiceRequest reqOther = InvoiceRequest.create(
                "inv_rt_002", "u_002", "mer_002", "ord_0011", 8800L,
                InvoiceType.SPECIAL.name(), InvoiceBuyerKind.ENTERPRISE.name(),
                "另一商家买家企业", "91330782MA2REQ0002", "req2@yifulu.cn",
                "交通银行杭州分行", "6222600012345678901", "杭州市上城区", "0571-80000002", BASE.plusSeconds(5));
        invoiceReqRepo.insert(req);
        invoiceReqRepo.insert(reqOther);

        // 拒绝 tracksDocumentsFromCreation = false 的历史包袱旧发票写入
        InvoiceRequest legacyUntracked = new InvoiceRequest(
                "inv_legacy_reject", 0L, "u_001", "mer_001", "ord_0012", 10500L,
                InvoiceType.NORMAL.name(), InvoiceBuyerKind.ENTERPRISE.name(),
                "旧发票", "91330782MA2OLD0001", "", "", "", "", "",
                InvoiceRequestState.REQUESTED.name(), "", "", "", null, "", "", "", "", "", null,
                BASE, BASE, List.of(), false);
        assertThrows(IllegalArgumentException.class, () -> invoiceReqRepo.insert(legacyUntracked));

        // 7 个加密列全部跨行 AAD 搬运拒绝
        for (String col : List.of(
                "title_enc", "tax_id_enc", "email_enc", "bank_name_enc",
                "bank_account_enc", "register_address_enc", "register_phone_enc")) {
            String rawVal1 = FulfillmentTestDbFixtures.readRawStringColumn(rawPool, "invoice_request", "id",
                    "inv_rt_001", col);
            String rawVal2 = FulfillmentTestDbFixtures.readRawStringColumn(rawPool, "invoice_request", "id",
                    "inv_rt_002", col);
            FulfillmentTestDbFixtures.updateRawStringColumn(rawPool, "invoice_request", "id", "inv_rt_001", col,
                    rawVal2);
            FieldCryptoException ex = assertThrows(FieldCryptoException.class,
                    () -> invoiceReqRepo.findById("inv_rt_001"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, ex.errorCode(),
                    "invoice_request." + col + " 跨行搬运必须拒绝");
            FulfillmentTestDbFixtures.updateRawStringColumn(rawPool, "invoice_request", "id", "inv_rt_001", col,
                    rawVal1);
        }

        // 跨商家/跨买家隔离
        assertTrue(invoiceReqRepo.findByIdAndMerchantId("inv_rt_001", "mer_001").isPresent());
        assertTrue(invoiceReqRepo.findByIdAndMerchantId("inv_rt_001", "mer_002").isEmpty());
        assertTrue(invoiceReqRepo.findByIdAndOwnerId("inv_rt_001", "u_001").isPresent());
        assertTrue(invoiceReqRepo.findByIdAndOwnerId("inv_rt_001", "u_002").isEmpty());

        // 蓝票开具 -> 待红冲 -> 红冲待核验（amount_cents = NULL）-> 红冲核验完成 -> 重提并二次开蓝票
        String blueSha1 = FulfillmentTestDbFixtures.fakeSha256("rt_blue_1");
        InvoiceRequest issued1 = req.issue("BLUE-RT-001", "ev_rt_blue_01", "fin_01", BASE.plusSeconds(10));
        invoiceReqRepo.updateWithOptimisticLock(issued1, 0L, Map.of("BLUE-RT-001", blueSha1));
        assertEquals(issued1, invoiceReqRepo.findByOrderId("ord_0010").orElseThrow());

        // O(1) 单 SQL 查重（票号 / 凭证 / SHA-256）
        countingDataSource.resetCount();
        assertEquals("inv_rt_001", invoiceReqRepo.findDocumentByNo("BLUE-RT-001").orElseThrow().invoiceRequestId());
        assertEquals(1, countingDataSource.executedSqlCount());
        countingDataSource.resetCount();
        assertEquals("inv_rt_001",
                invoiceReqRepo.findDocumentByEvidenceId("ev_rt_blue_01").orElseThrow().invoiceRequestId());
        assertEquals(1, countingDataSource.executedSqlCount());
        countingDataSource.resetCount();
        assertEquals("inv_rt_001", invoiceReqRepo.findDocumentBySha256(blueSha1).orElseThrow().invoiceRequestId());
        assertEquals(1, countingDataSource.executedSqlCount());

        InvoiceRequest redReq = issued1.requireRedFlush("部分退款触发税务红冲", BASE.plusSeconds(20));
        invoiceReqRepo.updateWithOptimisticLock(redReq, 1L);

        // 红冲待核验态：actualRedAmountCents = null -> invoice_document.amount_cents 真实落库 NULL
        String redSha1 = FulfillmentTestDbFixtures.fakeSha256("rt_red_1");
        InvoiceRequest redPending = redReq.markRedFlushed("RED-RT-001", "ev_rt_red_01", null, "fin_01",
                BASE.plusSeconds(30));
        invoiceReqRepo.updateWithOptimisticLock(redPending, 2L, Map.of("RED-RT-001", redSha1));
        InvoiceRequest loadedPending = invoiceReqRepo.findById("inv_rt_001").orElseThrow();
        assertEquals(InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION.name(), loadedPending.state());
        assertNull(FulfillmentTestDbFixtures.readRawObjectColumn(
                rawPool, "invoice_document", "document_no", "RED-RT-001", "amount_cents"),
                "红冲待核验态 invoice_document.amount_cents 必须允许并真实落库为 NULL");
        assertTrue(loadedPending.requiresRedAmountVerification());

        // 核验完成态：补录 actualRedAmountCents = 10500L，同时蓝票历史 SHA-256 必须保留不被清空！
        InvoiceRequest redVerified = loadedPending.markRedFlushed(
                "RED-RT-001", "ev_rt_red_01", 10500L, "fin_02", BASE.plusSeconds(40));
        invoiceReqRepo.updateWithOptimisticLock(redVerified, 3L);
        InvoiceRequest loadedVerified = invoiceReqRepo.findById("inv_rt_001").orElseThrow();
        assertEquals(redVerified, loadedVerified);
        assertFalse(loadedVerified.requiresRedAmountVerification());
        assertEquals(blueSha1, invoiceReqRepo.findDocumentByNo("BLUE-RT-001").orElseThrow().fileSha256());
        assertEquals(redSha1, invoiceReqRepo.findDocumentByNo("RED-RT-001").orElseThrow().fileSha256());

        // 重提并开具第二张蓝票，历史蓝/红/新蓝三份归档文档全部保留
        InvoiceRequest resubmitted = loadedVerified.resubmit(
                6000L, InvoiceType.SPECIAL.name(), InvoiceBuyerKind.ENTERPRISE.name(),
                maxTitle, "91330782MA2REQ0001", "req@yifulu.cn",
                maxBankName, "62284800123456789012345", maxRegAddr, "0579-85580001", BASE.plusSeconds(50));
        invoiceReqRepo.updateWithOptimisticLock(resubmitted, 4L);
        InvoiceRequest reissued = resubmitted.issue("BLUE-RT-002", "ev_rt_blue_02", "fin_03", BASE.plusSeconds(60));
        invoiceReqRepo.updateWithOptimisticLock(
                reissued, 5L, Map.of("BLUE-RT-002", FulfillmentTestDbFixtures.fakeSha256("rt_blue_2")));
        InvoiceRequest finalLoaded = invoiceReqRepo.findById("inv_rt_001").orElseThrow();
        assertEquals(reissued, finalLoaded);
        assertEquals(3, finalLoaded.history().size());

        // 商家与买家游标分页验证
        assertFalse(invoiceReqRepo.listByMerchantKeyset("mer_001", InvoiceRequestState.ISSUED, null, null, 10).items()
                .isEmpty());
        assertFalse(invoiceReqRepo.listByOwnerKeyset("u_001", null, null, null, 10).items().isEmpty());
    }
}
