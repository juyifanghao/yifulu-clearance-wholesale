package com.yifulu.market.app.mybatis.fulfillment;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.merchant.SqlCountingDataSource;
import com.yifulu.market.domain.aftersales.adapter.repository.AfterSalesCaseRelationalRepository;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.fulfillment.adapter.repository.FulfillmentDispatchRelationalRepository;
import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRelationalRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentDispatchState;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.invoice.adapter.repository.InvoiceRequestRelationalRepository;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceBuyerKind;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceErrorCode;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceType;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentSessionContext;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 8 线程 {@link CyclicBarrier} 并发唯一防重压测 + {@code REPEATABLE READ} 主子表当前读一致回归测试套件。
 */
public final class FulfillmentConcurrencyAndLockSuite {
    private static final Instant BASE = FulfillmentTestDbFixtures.BASE_TIME;
    private static final int CONCURRENCY = 8;

    private FulfillmentConcurrencyAndLockSuite() {
    }

    /** 执行全部 8 线程并发唯一约束压测与 O(1) 单条 SQL 查重断言。 */
    public static void verifyEightThreadUniquenessStress(
            DataSource rawPool,
            SqlCountingDataSource countingDataSource,
            FieldCryptoSupport crypto,
            FulfillmentDispatchRelationalRepository dispatchRepo,
            InvoiceRequestRelationalRepository invoiceReqRepo)
            throws Exception {
        verifyConcurrentDispatchOrderSupplierUnique(rawPool, crypto, dispatchRepo);
        verifyConcurrentInvoiceRequestOrderUnique(rawPool, crypto, invoiceReqRepo);
        verifyConcurrentInvoiceDocumentBlueNoUnique(rawPool, countingDataSource, crypto, invoiceReqRepo);
        verifyConcurrentInvoiceDocumentSha256Unique(rawPool, countingDataSource, crypto, invoiceReqRepo);
        verifyConcurrentInvoiceDocumentRedNoUnique(rawPool, countingDataSource, crypto, invoiceReqRepo);
    }

    /** 执行 REPEATABLE READ 主子表当前读一致回归（AfterSalesCase / Shipment / InvoiceRequest / FulfillmentDispatch）。 */
    public static void verifyRepeatableReadCurrentReadConsistency(
            SqlSessionFactory sessionFactory,
            FulfillmentDispatchRelationalRepository dispatchRepo,
            ShipmentRelationalRepository shipmentRepo,
            AfterSalesCaseRelationalRepository afterSalesRepo,
            InvoiceRequestRelationalRepository invoiceReqRepo)
            throws Exception {
        verifyAfterSalesRepeatableReadCurrentRead(sessionFactory, afterSalesRepo);
        verifyShipmentRepeatableReadCurrentRead(sessionFactory, shipmentRepo);
        verifyInvoiceRequestRepeatableReadCurrentRead(sessionFactory, invoiceReqRepo);
        verifyDispatchRepeatableReadCurrentRead(sessionFactory, dispatchRepo);
    }

    private static void verifyConcurrentDispatchOrderSupplierUnique(
            DataSource rawPool,
            FieldCryptoSupport crypto,
            FulfillmentDispatchRelationalRepository dispatchRepo)
            throws Exception {
        String orderId = "ord_conc_disp_01";
        FulfillmentTestDbFixtures.seedSingleOrder(rawPool, crypto, orderId, "u_001", "mer_001");
        List<Runnable> tasks = new ArrayList<>(CONCURRENCY);
        for (int i = 0; i < CONCURRENCY; i++) {
            int idx = i;
            tasks.add(() -> dispatchRepo.insert(new FulfillmentDispatch(
                    "disp_conc_" + idx,
                    0L,
                    "mer_001",
                    orderId,
                    "sup_m01_01",
                    MarketScene.WHOLESALE.name(),
                    List.of(new FulfillmentDispatch.DispatchLine("ln_1", "lst_1", "连衣裙", "SKU-1", 10, 800L)),
                    "张三",
                    "13800001111",
                    "浙江省义乌市国际商贸城",
                    Map.of(),
                    FulfillmentDispatchState.PENDING.name(),
                    BASE,
                    Map.of())));
        }
        assertOneWinSevenFail(tasks, CommonErrorCode.UNIQUE_CLAIM_CONFLICT, "uk_dispatch_order_supplier");
        assertTrue(dispatchRepo.findByOrderIdAndSupplierId(orderId, "sup_m01_01").isPresent());
    }

    private static void verifyConcurrentInvoiceRequestOrderUnique(
            DataSource rawPool,
            FieldCryptoSupport crypto,
            InvoiceRequestRelationalRepository invoiceReqRepo)
            throws Exception {
        String orderId = "ord_conc_inv_01";
        FulfillmentTestDbFixtures.seedSingleOrder(rawPool, crypto, orderId, "u_001", "mer_001");
        List<Runnable> tasks = new ArrayList<>(CONCURRENCY);
        for (int i = 0; i < CONCURRENCY; i++) {
            int idx = i;
            tasks.add(() -> invoiceReqRepo.insert(InvoiceRequest.create(
                    "inv_conc_" + idx,
                    "u_001",
                    "mer_001",
                    orderId,
                    10500L,
                    InvoiceType.NORMAL.name(),
                    InvoiceBuyerKind.ENTERPRISE.name(),
                    "义乌测试采购有限公司",
                    "91330782MA2CONC001",
                    "buyer@yifulu.cn",
                    "",
                    "",
                    "",
                    "",
                    BASE)));
        }
        assertOneWinSevenFail(tasks, InvoiceErrorCode.INVOICE_ALREADY_EXISTS, "uk_invoice_request_order");
        assertTrue(invoiceReqRepo.findByOrderId(orderId).isPresent());
    }

    private static void verifyConcurrentInvoiceDocumentBlueNoUnique(
            DataSource rawPool,
            SqlCountingDataSource countingDataSource,
            FieldCryptoSupport crypto,
            InvoiceRequestRelationalRepository invoiceReqRepo)
            throws Exception {
        String sharedBlueNo = "BLUE-CONC-20261207-001";
        List<InvoiceRequest> prepared = seedRequestedInvoices(rawPool, crypto, invoiceReqRepo, "blue_no");
        List<Runnable> tasks = new ArrayList<>(CONCURRENCY);
        for (int i = 0; i < CONCURRENCY; i++) {
            int idx = i;
            InvoiceRequest req = prepared.get(idx);
            tasks.add(() -> {
                InvoiceRequest issued = req.issue(sharedBlueNo, "ev_conc_bno_" + idx, "fin_01", BASE.plusSeconds(10));
                invoiceReqRepo.updateWithOptimisticLock(
                        issued, 0L, Map.of(sharedBlueNo, FulfillmentTestDbFixtures.fakeSha256("bno_" + idx)));
            });
        }
        assertOneWinSevenFail(tasks, CommonErrorCode.UNIQUE_CLAIM_CONFLICT, "uk_invoice_doc_no(blue)");

        countingDataSource.resetCount();
        var found = invoiceReqRepo.findDocumentByNo(sharedBlueNo);
        assertEquals(1, countingDataSource.executedSqlCount(), "按蓝票号查重必须精确执行 1 条 O(1) SQL");
        assertTrue(found.isPresent());
        assertEquals(sharedBlueNo, found.get().document().number());
    }

    private static void verifyConcurrentInvoiceDocumentSha256Unique(
            DataSource rawPool,
            SqlCountingDataSource countingDataSource,
            FieldCryptoSupport crypto,
            InvoiceRequestRelationalRepository invoiceReqRepo)
            throws Exception {
        String sharedSha = FulfillmentTestDbFixtures.fakeSha256("shared_pdf_content_sha256");
        List<InvoiceRequest> prepared = seedRequestedInvoices(rawPool, crypto, invoiceReqRepo, "sha256");
        List<Runnable> tasks = new ArrayList<>(CONCURRENCY);
        for (int i = 0; i < CONCURRENCY; i++) {
            int idx = i;
            InvoiceRequest req = prepared.get(idx);
            String uniqueNo = "BLUE-SHA-20261207-" + idx;
            tasks.add(() -> {
                InvoiceRequest issued = req.issue(uniqueNo, "ev_conc_sha_" + idx, "fin_01", BASE.plusSeconds(15));
                invoiceReqRepo.updateWithOptimisticLock(issued, 0L, Map.of(uniqueNo, sharedSha));
            });
        }
        assertOneWinSevenFail(tasks, CommonErrorCode.UNIQUE_CLAIM_CONFLICT, "uk_invoice_doc_sha256");

        countingDataSource.resetCount();
        var found = invoiceReqRepo.findDocumentBySha256(sharedSha);
        assertEquals(1, countingDataSource.executedSqlCount(), "按 PDF SHA-256 查重必须精确执行 1 条 O(1) SQL");
        assertTrue(found.isPresent());
        assertEquals(sharedSha, found.get().fileSha256());
    }

    private static void verifyConcurrentInvoiceDocumentRedNoUnique(
            DataSource rawPool,
            SqlCountingDataSource countingDataSource,
            FieldCryptoSupport crypto,
            InvoiceRequestRelationalRepository invoiceReqRepo)
            throws Exception {
        String sharedRedNo = "RED-CONC-20261207-001";
        List<InvoiceRequest> prepared = seedRequestedInvoices(rawPool, crypto, invoiceReqRepo, "red_no");
        List<InvoiceRequest> redRequired = new ArrayList<>(CONCURRENCY);
        for (int i = 0; i < CONCURRENCY; i++) {
            InvoiceRequest req = prepared.get(i);
            String blueNo = "BLUE-FOR-RED-" + i;
            InvoiceRequest issued = req.issue(blueNo, "ev_for_red_b_" + i, "fin_01", BASE.plusSeconds(20));
            invoiceReqRepo.updateWithOptimisticLock(
                    issued, 0L, Map.of(blueNo, FulfillmentTestDbFixtures.fakeSha256("for_red_b_" + i)));
            InvoiceRequest reqRed = issued.requireRedFlush("售后退款需红冲", BASE.plusSeconds(25));
            invoiceReqRepo.updateWithOptimisticLock(reqRed, 1L);
            redRequired.add(reqRed);
        }
        List<Runnable> tasks = new ArrayList<>(CONCURRENCY);
        for (int i = 0; i < CONCURRENCY; i++) {
            int idx = i;
            InvoiceRequest req = redRequired.get(idx);
            tasks.add(() -> {
                InvoiceRequest redFlushed = req.markRedFlushed(
                        sharedRedNo, "ev_for_red_r_" + idx, 10500L, "fin_02", BASE.plusSeconds(30));
                invoiceReqRepo.updateWithOptimisticLock(
                        redFlushed, 2L, Map.of(sharedRedNo, FulfillmentTestDbFixtures.fakeSha256("for_red_r_" + idx)));
            });
        }
        assertOneWinSevenFail(tasks, CommonErrorCode.UNIQUE_CLAIM_CONFLICT, "uk_invoice_doc_no(red)");

        countingDataSource.resetCount();
        var found = invoiceReqRepo.findDocumentByNo(sharedRedNo);
        assertEquals(1, countingDataSource.executedSqlCount(), "按红票号查重必须精确执行 1 条 O(1) SQL");
        assertTrue(found.isPresent());
        assertTrue(found.get().document().isRed());
    }

    private static List<InvoiceRequest> seedRequestedInvoices(
            DataSource rawPool,
            FieldCryptoSupport crypto,
            InvoiceRequestRelationalRepository invoiceReqRepo,
            String tag)
            throws Exception {
        List<InvoiceRequest> list = new ArrayList<>(CONCURRENCY);
        for (int i = 0; i < CONCURRENCY; i++) {
            String orderId = "ord_c_" + tag + "_" + i;
            FulfillmentTestDbFixtures.seedSingleOrder(rawPool, crypto, orderId, "u_001", "mer_001");
            InvoiceRequest req = InvoiceRequest.create(
                    "inv_c_" + tag + "_" + i,
                    "u_001",
                    "mer_001",
                    orderId,
                    10500L,
                    InvoiceType.NORMAL.name(),
                    InvoiceBuyerKind.ENTERPRISE.name(),
                    "并发开票测试企业" + i,
                    "91330782MA2C00000" + i,
                    "c" + i + "@yifulu.cn",
                    "",
                    "",
                    "",
                    "",
                    BASE);
            invoiceReqRepo.insert(req);
            list.add(req);
        }
        return list;
    }

    private static void verifyAfterSalesRepeatableReadCurrentRead(
            SqlSessionFactory sessionFactory, AfterSalesCaseRelationalRepository afterSalesRepo) throws Exception {
        String caseId = "as_rr_lock_01";
        var allocation = new RefundBudget.Allocation(Map.of("ln_1", 2), Map.of("ln_1", 2000L), 0L);
        var target = new AfterSalesCase.RefundTarget(Map.of("ln_1", 2), Map.of(), Map.of(), Map.of());
        AfterSalesCase opened = AfterSalesCase.open(
                caseId, "u_001", "mer_001", "ord_0001", AfterSalesType.REFUND_ONLY,
                allocation, "商品破损", List.of("ev_rr_1"), target, BASE, BASE.plusSeconds(3600));
        afterSalesRepo.insert(opened);

        var txASnapshotTaken = new CountDownLatch(1);
        var txBCommitted = new CountDownLatch(1);
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<Void> txBFuture = executor.submit(() -> {
                assertTrue(txASnapshotTaken.await(10, TimeUnit.SECONDS));
                AfterSalesCase loaded = afterSalesRepo.findById(caseId).orElseThrow();
                var approveEntry = AfterSalesCase.TimelineEntry.of(
                        BASE.plusSeconds(60), "mer_op_1", AfterSalesActorRole.MERCHANT,
                        AfterSalesTimelineAction.MERCHANT_APPROVED, AfterSalesState.APPROVED, "同意退款");
                AfterSalesCase approved = loaded.review(true, "同意退款", null, approveEntry);
                afterSalesRepo.updateWithOptimisticLock(approved, 0L);
                txBCommitted.countDown();
                return null;
            });

            FulfillmentSessionContext.inTransaction(sessionFactory, () -> {
                AfterSalesCase snap1 = afterSalesRepo.findById(caseId).orElseThrow();
                assertEquals(0L, snap1.version());
                assertEquals(1, snap1.timeline().size());
                txASnapshotTaken.countDown();
                awaitQuietly(txBCommitted);

                // 再次普通快照读仍停留在旧 MVCC 视图，验证 REPEATABLE READ 生效
                AfterSalesCase snap2 = afterSalesRepo.findById(caseId).orElseThrow();
                assertEquals(0L, snap2.version());
                assertEquals(1, snap2.timeline().size());

                // findByIdForUpdate 必须主表与三张子表同为 FOR UPDATE 当前读，读取到并发提交的新时间线与版本
                AfterSalesCase current = afterSalesRepo.findByIdForUpdate(caseId).orElseThrow();
                assertEquals(1L, current.version());
                assertEquals(AfterSalesState.APPROVED.name(), current.state());
                assertEquals(2, current.timeline().size(), "FOR UPDATE 当前读必须看到并发提交的新时间线子表行");
                return null;
            });
            txBFuture.get(10, TimeUnit.SECONDS);
        } finally {
            executor.shutdownNow();
        }
    }

    private static void verifyShipmentRepeatableReadCurrentRead(
            SqlSessionFactory sessionFactory, ShipmentRelationalRepository shipmentRepo) throws Exception {
        String shipmentId = "ship_rr_lock_01";
        Shipment initial = new Shipment(
                shipmentId, 0L, "u_001", "mer_001", "ord_0002", DeliveryMethod.SHIP,
                Map.of("ln_1", 5), Map.of(), "顺丰速运", "SF-RR-001",
                null, null, "", ShipmentState.SHIPPED.name(),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL",
                "SF", "", 0, "", "", Map.of(), Set.of());
        shipmentRepo.insert(initial);

        var txASnapshotTaken = new CountDownLatch(1);
        var txBCommitted = new CountDownLatch(1);
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<Void> txBFuture = executor.submit(() -> {
                assertTrue(txASnapshotTaken.await(10, TimeUnit.SECONDS));
                Shipment loaded = shipmentRepo.findById(shipmentId).orElseThrow();
                Shipment updated = loaded.receive(Map.of("ln_1", 3)).shipment();
                shipmentRepo.updateWithOptimisticLock(updated, 0L);
                txBCommitted.countDown();
                return null;
            });

            FulfillmentSessionContext.inTransaction(sessionFactory, () -> {
                Shipment snap1 = shipmentRepo.findById(shipmentId).orElseThrow();
                assertEquals(0L, snap1.version());
                assertTrue(snap1.received().isEmpty());
                txASnapshotTaken.countDown();
                awaitQuietly(txBCommitted);

                Shipment snap2 = shipmentRepo.findById(shipmentId).orElseThrow();
                assertEquals(0L, snap2.version());
                assertTrue(snap2.received().isEmpty());

                Shipment current = shipmentRepo.findByIdForUpdate(shipmentId).orElseThrow();
                assertEquals(1L, current.version());
                assertEquals(ShipmentState.PARTIALLY_RECEIVED.name(), current.state());
                assertEquals(Map.of("ln_1", 3), current.received(), "FOR UPDATE 当前读必须看到并发更新的 shipment_line 行");
                return null;
            });
            txBFuture.get(10, TimeUnit.SECONDS);
        } finally {
            executor.shutdownNow();
        }
    }

    private static void verifyInvoiceRequestRepeatableReadCurrentRead(
            SqlSessionFactory sessionFactory, InvoiceRequestRelationalRepository invoiceReqRepo) throws Exception {
        String reqId = "inv_rr_lock_01";
        InvoiceRequest initial = InvoiceRequest.create(
                reqId, "u_001", "mer_001", "ord_0003", 10500L,
                InvoiceType.NORMAL.name(), InvoiceBuyerKind.ENTERPRISE.name(),
                "当前读一致性验证企业", "91330782MA2RRLOCK1", "rr@yifulu.cn", "", "", "", "", BASE);
        invoiceReqRepo.insert(initial);

        var txASnapshotTaken = new CountDownLatch(1);
        var txBCommitted = new CountDownLatch(1);
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<Void> txBFuture = executor.submit(() -> {
                assertTrue(txASnapshotTaken.await(10, TimeUnit.SECONDS));
                InvoiceRequest loaded = invoiceReqRepo.findById(reqId).orElseThrow();
                InvoiceRequest issued = loaded.issue("BLUE-RR-001", "ev_rr_blue_01", "fin_01", BASE.plusSeconds(30));
                invoiceReqRepo.updateWithOptimisticLock(
                        issued, 0L, Map.of("BLUE-RR-001", FulfillmentTestDbFixtures.fakeSha256("rr_blue_01")));
                txBCommitted.countDown();
                return null;
            });

            FulfillmentSessionContext.inTransaction(sessionFactory, () -> {
                InvoiceRequest snap1 = invoiceReqRepo.findById(reqId).orElseThrow();
                assertEquals(0L, snap1.version());
                assertTrue(snap1.history().isEmpty());
                txASnapshotTaken.countDown();
                awaitQuietly(txBCommitted);

                InvoiceRequest snap2 = invoiceReqRepo.findById(reqId).orElseThrow();
                assertEquals(0L, snap2.version());
                assertTrue(snap2.history().isEmpty());

                InvoiceRequest current = invoiceReqRepo.findByIdForUpdate(reqId).orElseThrow();
                assertEquals(1L, current.version());
                assertEquals(1, current.history().size(), "FOR UPDATE 当前读必须看到并发提交的 invoice_document 子表行");
                assertEquals("BLUE-RR-001", current.history().get(0).number());
                return null;
            });
            txBFuture.get(10, TimeUnit.SECONDS);
        } finally {
            executor.shutdownNow();
        }
    }

    private static void verifyDispatchRepeatableReadCurrentRead(
            SqlSessionFactory sessionFactory, FulfillmentDispatchRelationalRepository dispatchRepo) throws Exception {
        String dispatchId = "disp_rr_lock_01";
        FulfillmentDispatch initial = new FulfillmentDispatch(
                dispatchId, 0L, "mer_001", "ord_0004", "sup_m01_01", MarketScene.WHOLESALE.name(),
                List.of(new FulfillmentDispatch.DispatchLine("ln_1", "lst_1", "衬衫", "SKU-RR", 4, 500L)),
                "李四", "13900002222", "杭州市西湖区", Map.of(),
                FulfillmentDispatchState.PENDING.name(), BASE, Map.of());
        dispatchRepo.insert(initial);

        var txASnapshotTaken = new CountDownLatch(1);
        var txBCommitted = new CountDownLatch(1);
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<Void> txBFuture = executor.submit(() -> {
                assertTrue(txASnapshotTaken.await(10, TimeUnit.SECONDS));
                FulfillmentDispatch loaded = dispatchRepo.findById(dispatchId).orElseThrow();
                FulfillmentDispatch shipped = loaded.recordShipped(Map.of("ln_1", 2));
                dispatchRepo.updateWithOptimisticLock(shipped, 0L);
                txBCommitted.countDown();
                return null;
            });

            FulfillmentSessionContext.inTransaction(sessionFactory, () -> {
                FulfillmentDispatch snap1 = dispatchRepo.findById(dispatchId).orElseThrow();
                assertEquals(0L, snap1.version());
                assertTrue(snap1.shipped().isEmpty());
                txASnapshotTaken.countDown();
                awaitQuietly(txBCommitted);

                FulfillmentDispatch current = dispatchRepo.findByIdForUpdate(dispatchId).orElseThrow();
                assertEquals(1L, current.version());
                assertEquals(Map.of("ln_1", 2), current.shipped());
                return null;
            });
            txBFuture.get(10, TimeUnit.SECONDS);
        } finally {
            executor.shutdownNow();
        }
    }

    private static void assertOneWinSevenFail(
            List<Runnable> tasks, ErrorCode expectedFailureCode, String label) throws Exception {
        assertEquals(CONCURRENCY, tasks.size());
        var barrier = new CyclicBarrier(CONCURRENCY);
        ExecutorService executor = Executors.newFixedThreadPool(CONCURRENCY);
        try {
            List<Future<Throwable>> futures = new ArrayList<>(CONCURRENCY);
            for (Runnable task : tasks) {
                futures.add(executor.submit(executeAtBarrier(barrier, task)));
            }
            int wins = 0;
            int expectedFails = 0;
            for (Future<Throwable> future : futures) {
                Throwable outcome = future.get(20, TimeUnit.SECONDS);
                if (outcome == null) {
                    wins++;
                } else {
                    BusinessException business = assertInstanceOf(
                            BusinessException.class, outcome, label + " 冲突必须翻译为受控 BusinessException，实际为: " + outcome);
                    assertEquals(expectedFailureCode.code(), business.code(), label + " 错误码不匹配");
                    expectedFails++;
                }
            }
            assertEquals(1, wins, label + " 8 线程并发唯一约束必须精确 1 胜");
            assertEquals(CONCURRENCY - 1, expectedFails, label + " 8 线程并发唯一约束必须精确 7 败");
        } finally {
            executor.shutdownNow();
        }
    }

    private static Callable<Throwable> executeAtBarrier(CyclicBarrier barrier, Runnable action) {
        return () -> {
            barrier.await(15, TimeUnit.SECONDS);
            try {
                action.run();
                return null;
            } catch (Throwable ex) {
                return ex;
            }
        };
    }

    private static void awaitQuietly(CountDownLatch latch) {
        try {
            assertTrue(latch.await(10, TimeUnit.SECONDS), "等待并发事务 B 提交超时");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(ex);
        }
    }
}
