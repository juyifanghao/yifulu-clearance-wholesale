package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.payment.PaymentMysqlTestFixtures;
import com.yifulu.market.app.mybatis.payment.PaymentMysqlTestFixtures.MysqlTarget;
import com.yifulu.market.app.mybatis.payment.PaymentMysqlTestFixtures.PaymentSqlCountingDataSource;
import com.yifulu.market.app.mybatis.payment.PaymentMysqlTestFixtures.WindowExpectation;
import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetCursor;
import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetPage;
import com.yifulu.market.domain.payment.adapter.repository.PaymentOrderRelationalRepository;
import com.yifulu.market.domain.payment.adapter.repository.PaymentVoucherRelationalRepository;
import com.yifulu.market.domain.payment.adapter.repository.PaymentWindowSummary;
import com.yifulu.market.domain.payment.adapter.repository.RefundOrderRelationalRepository;
import com.yifulu.market.domain.payment.adapter.repository.RefundWindowSummary;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.shared.adapter.repository.UniqueClaimRelationalRepository;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCryptoErrorCode;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate.ExplainReport;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate.StatementExplainResult;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate.TableAccessPlan;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentVoucherRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisRefundOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisUniqueClaimRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderMapper;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentVoucherMapper;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderMapper;
import com.yifulu.market.infrastructure.mybatis.payment.UniqueClaimMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.SQLIntegrityConstraintViolationException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;

/**
 * 业务域 #5（支付单、对公水单、退款单与通用唯一占位）真实 MySQL 8.0.31 集成测试。
 *
 * <p>自动创建并在 {@code finally} 清理专属临时库 {@code yifulu_phase2_payment_<uuid>_test}，覆盖：
 * <ol>
 *   <li>Flyway V1–V4 建表与 {@link MyBatisConfigurationGuard#verify(SqlSessionFactory)} 守卫；</li>
 *   <li>全部 4 类仓储全字段往返（中文满长密文、空值边界、跨行/跨列 AAD 搬运拒抛 {@code DECRYPTION_FAILED}、
 *       大小写严格主键校验、盲索引查询、跨租户/跨买家隔离、{@code UNKNOWN} 禁换外部退款单号）；</li>
 *   <li>8 线程 {@code CyclicBarrier} 并发防超退压测（精确 3 胜 5 败，零超退零死锁）+ {@code ck_payment_amounts} 校验；</li>
 *   <li>8 线程 {@code CyclicBarrier} 并发唯一占位防重付/防重退压测（精确 1 胜 7 败，零原始 SQL 约束异常泄漏）；</li>
 *   <li>{@code PaymentVoucher} {@code REPEATABLE READ} 主子表双 {@code FOR UPDATE} 当前读一致回归；</li>
 *   <li>高基数游标分页、覆盖索引 7 日看板汇总与全量 {@link MyBatisExplainGate} 门禁（0 {@code ALL}、0 {@code index}）。</li>
 * </ol>
 */
class PaymentRefundVoucherRelationalMySqlIT {

    @Test
    void paymentVoucherRefundUniqueClaimConcurrencyDashboardAndExplainGateOnRealMysql() throws Exception {
        MysqlTarget target = PaymentMysqlTestFixtures.resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = PaymentMysqlTestFixtures.TEMP_DB_PREFIX + suffix + "_test";
        String tempJdbcUrl = target.prefixUrl() + tempDb + target.querySuffix();

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            PaymentMysqlTestFixtures.recreateTempDatabase(admin, tempDb);
            try (HikariDataSource rawPool = PaymentMysqlTestFixtures.createPool(
                    tempJdbcUrl, target.user(), target.password())) {
                // 1) Flyway V1-V4 建表与受控 MyBatis 配置守卫
                MigrateResult migrateResult = Flyway.configure()
                        .dataSource(rawPool)
                        .locations("classpath:db/migration-v2")
                        .load()
                        .migrate();
                assertEquals(5, migrateResult.migrationsExecuted);
                assertEquals("5", migrateResult.targetSchemaVersion);

                FieldCryptoSupport cryptoSupport = PaymentMysqlTestFixtures.createCryptoSupport();
                var countingDataSource = new PaymentSqlCountingDataSource(rawPool);
                SqlSessionFactory sessionFactory = PaymentMyBatisMappers
                        .buildGuardedSessionFactory(countingDataSource);
                MyBatisConfigurationGuard.verify(sessionFactory);

                var paymentRepo = new MyBatisPaymentOrderRelationalRepository(sessionFactory, cryptoSupport);
                var voucherRepo = new MyBatisPaymentVoucherRelationalRepository(sessionFactory, cryptoSupport);
                var refundRepo = new MyBatisRefundOrderRelationalRepository(sessionFactory, cryptoSupport);
                var uniqueClaimRepo = new MyBatisUniqueClaimRelationalRepository(sessionFactory);

                // 2) 预置外键依赖（6 买家、6 商家、280 交易订单）
                PaymentMysqlTestFixtures.seedBaseReferences(rawPool, cryptoSupport, 6, 6, 280);

                // 3) 四大仓储全字段往返、满长中文密文、跨行/跨列 AAD 拒抛、盲索引、隔离与 UNKNOWN 防换号
                verifyPaymentOrderRoundTripAadIsolationAndClaims(rawPool, paymentRepo);
                verifyPaymentVoucherRoundTripChineseMaxAadAndIsolation(rawPool, paymentRepo, voucherRepo);
                verifyRefundOrderRoundTripUnknownGuardClaimsAndIsolation(paymentRepo, refundRepo);
                verifyUniqueClaimLifecycleCaseSensitivityAndRelease(uniqueClaimRepo);
                verifyWrongCaseOptimisticUpdateAndUpdateClaimConflicts(rawPool, paymentRepo, voucherRepo, refundRepo);
                verifyUtcTimestampsAndCursorAlignment(rawPool, paymentRepo, voucherRepo, refundRepo);

                // 4) 8 线程 CyclicBarrier 并发防超退压测 + 数据库 ck_payment_amounts 约束验证
                verifyConcurrentRefundAntiOverRefundAndCheckConstraint(rawPool, sessionFactory, paymentRepo);

                // 5) 8 线程 CyclicBarrier 并发唯一占位防重付 / 防重退 / 通用 unique_claim 压测
                verifyConcurrentUniqueClaimRaces(paymentRepo, refundRepo, uniqueClaimRepo);

                // 6) PaymentVoucher REPEATABLE READ 主子表双 FOR UPDATE 当前读一致回归
                verifyVoucherRepeatableReadMasterChildCurrentRead(sessionFactory, paymentRepo, voucherRepo);

                // 7) 高基数多商家种子 + ANALYZE TABLE + 游标分页 + 覆盖索引 7 日看板 + 全量 MyBatisExplainGate
                Instant windowFrom = PaymentMysqlTestFixtures.BASE_TIME.minus(7, ChronoUnit.DAYS);
                Instant windowTo = PaymentMysqlTestFixtures.BASE_TIME.plus(7, ChronoUnit.DAYS);
                WindowExpectation expected = PaymentMysqlTestFixtures.seedHighCardinalityForDashboardAndExplain(
                        rawPool, cryptoSupport, windowFrom, windowTo);
                PaymentMysqlTestFixtures.analyzePaymentTables(rawPool);

                verifyKeysetPaginationAndCoveringDashboard(
                        countingDataSource, paymentRepo, voucherRepo, refundRepo, windowFrom, windowTo, expected);
                verifyDashboardBlankEscalationWrongCaseAndEmptyWindow(paymentRepo, refundRepo, windowFrom, windowTo);
                verifySameMillisecondTieBreakKeysetPagination(rawPool, paymentRepo);
                verifyFullExplainGate(sessionFactory, rawPool, cryptoSupport, windowFrom, windowTo);
            } finally {
                PaymentMysqlTestFixtures.dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private static void verifyPaymentOrderRoundTripAadIsolationAndClaims(
            DataSource rawPool, MyBatisPaymentOrderRelationalRepository paymentRepo) throws SQLException {
        Instant t0 = PaymentMysqlTestFixtures.BASE_TIME;
        String maxChinesePayee = PaymentMysqlTestFixtures.repeatChinese("易富路对公专户结算账户", 120);
        PaymentOrder wxPending = new PaymentOrder(
                "pay_core_001",
                0L,
                "usr_pay_01",
                "mch_pay_01",
                "ord_core_001",
                PaymentChannel.WECHAT.name(),
                "MCH_WX_001",
                25_000L,
                PaymentOrderState.PENDING.name(),
                null,
                null,
                0L,
                null,
                null,
                t0,
                "wx_openId_CaseSensitive_01");
        paymentRepo.insert(wxPending, "wx_out_trade_core_001");

        PaymentOrder loadedPending = paymentRepo.findById("pay_core_001").orElseThrow();
        assertEquals(wxPending, loadedPending);
        assertTrue(paymentRepo.findById("PAY_CORE_001").isEmpty(), "MySQL utf8mb4_unicode_ci 下大小写错配主键必须拒返回");
        assertEquals(wxPending, paymentRepo.findByOrderId("ord_core_001").orElseThrow());
        assertEquals(wxPending, paymentRepo.findByWxOutTradeNo("wx_out_trade_core_001").orElseThrow());
        assertTrue(paymentRepo.findByWxOutTradeNo("WX_OUT_TRADE_CORE_001").isEmpty());
        assertTrue(paymentRepo.findByIdAndMerchantId("pay_core_001", "mch_pay_01").isPresent());
        assertTrue(paymentRepo.findByIdAndMerchantId("pay_core_001", "mch_pay_02").isEmpty());
        assertTrue(paymentRepo.findByIdAndOwnerId("pay_core_001", "usr_pay_01").isPresent());
        assertTrue(paymentRepo.findByIdAndOwnerId("pay_core_001", "usr_pay_02").isEmpty());

        // 确认实收 + 乐观锁冲突 + 已绑定 wx_out_trade_no 禁止篡改
        PaymentOrder wxPaid = loadedPending.confirm(25_000L, "MCH_WX_001", "WxTx_AbCd_001", t0.plusSeconds(30));
        paymentRepo.updateWithOptimisticLock(wxPaid, 0L);
        assertEquals(wxPaid, paymentRepo.findById("pay_core_001").orElseThrow());
        assertEquals(
                wxPaid,
                paymentRepo.findByProviderClaim(PaymentChannel.WECHAT, "mch_wx_001", "WxTx_AbCd_001").orElseThrow());
        assertTrue(
                paymentRepo.findByProviderClaim(PaymentChannel.WECHAT, "MCH_WX_001", "wxtx_abcd_001").isEmpty(),
                "微信外部交易号必须区分大小写");

        BusinessException versionEx = assertThrows(
                BusinessException.class,
                () -> paymentRepo.updateWithOptimisticLock(loadedPending.close(), 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), versionEx.code());

        BusinessException wxTamperEx = assertThrows(
                BusinessException.class,
                () -> paymentRepo.updateWithOptimisticLock(wxPaid.refund(1_000L), 1L, "wx_out_trade_tampered"));
        assertEquals(PaymentErrorCode.PAYMENT_FACT_MISMATCH.code(), wxTamperEx.code());

        // 对公银行渠道中文满长收款方密文 + 空 OpenID 边界 + 不区分大小写银行流水号
        PaymentOrder bankPending = new PaymentOrder(
                "pay_core_002",
                0L,
                "usr_pay_02",
                "mch_pay_02",
                "ord_core_002",
                PaymentChannel.BANK.name(),
                maxChinesePayee,
                88_800L,
                PaymentOrderState.PENDING.name(),
                null,
                null,
                0L,
                t0.plusSeconds(3600),
                t0.plusSeconds(7200),
                null,
                "");
        paymentRepo.insert(bankPending);
        PaymentOrder bankPaid = bankPending.confirm(88_800L, maxChinesePayee, "Bank-Slip-002", t0.plusSeconds(60));
        paymentRepo.updateWithOptimisticLock(bankPaid, 0L);
        assertEquals(bankPaid, paymentRepo.findById("pay_core_002").orElseThrow());
        assertEquals(
                bankPaid,
                paymentRepo.findByProviderClaim(PaymentChannel.BANK, maxChinesePayee, "bank-slip-002").orElseThrow());

        // 跨行密文搬运与跨列密文搬运必须触发 DECRYPTION_FAILED
        String rawPayee001 = PaymentMysqlTestFixtures.readRawStringColumn(
                rawPool, "payment_order", "id", "pay_core_001", "payee_ref_enc");
        String rawPayee002 = PaymentMysqlTestFixtures.readRawStringColumn(
                rawPool, "payment_order", "id", "pay_core_002", "payee_ref_enc");
        String rawOpenId001 = PaymentMysqlTestFixtures.readRawStringColumn(
                rawPool, "payment_order", "id", "pay_core_001", "payer_open_id_enc");
        assertFalse(rawPayee002.contains("易富路"));

        PaymentMysqlTestFixtures.updateRawStringColumn(
                rawPool, "payment_order", "id", "pay_core_002", "payee_ref_enc", rawPayee001);
        FieldCryptoException crossRowEx = assertThrows(
                FieldCryptoException.class, () -> paymentRepo.findById("pay_core_002"));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, crossRowEx.errorCode());
        PaymentMysqlTestFixtures.updateRawStringColumn(
                rawPool, "payment_order", "id", "pay_core_002", "payee_ref_enc", rawPayee002);

        PaymentMysqlTestFixtures.updateRawStringColumn(
                rawPool, "payment_order", "id", "pay_core_001", "payer_open_id_enc", rawPayee001);
        FieldCryptoException crossColEx = assertThrows(
                FieldCryptoException.class, () -> paymentRepo.findById("pay_core_001"));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, crossColEx.errorCode());
        PaymentMysqlTestFixtures.updateRawStringColumn(
                rawPool, "payment_order", "id", "pay_core_001", "payer_open_id_enc", rawOpenId001);
        assertEquals(wxPaid, paymentRepo.findById("pay_core_001").orElseThrow());
    }

    private static void verifyPaymentVoucherRoundTripChineseMaxAadAndIsolation(
            DataSource rawPool,
            PaymentOrderRelationalRepository paymentRepo,
            PaymentVoucherRelationalRepository voucherRepo)
            throws SQLException {
        Instant t0 = PaymentMysqlTestFixtures.BASE_TIME;
        PaymentOrder bankPay = new PaymentOrder(
                "pay_core_003",
                0L,
                "usr_pay_03",
                "mch_pay_03",
                "ord_core_003",
                PaymentChannel.BANK.name(),
                "PAYEE_MCH_03",
                50_000L,
                PaymentOrderState.PENDING.name(),
                null,
                null,
                0L);
        paymentRepo.insert(bankPay);

        String maxNote = PaymentMysqlTestFixtures.repeatChinese("浙江义乌对公转账货款回单备注", 500);
        String maxBankRef = PaymentMysqlTestFixtures.repeatChinese("银行回单流水号", 160);
        PaymentVoucher submitted = new PaymentVoucher(
                "vch_core_001",
                0L,
                "usr_pay_03",
                "mch_pay_03",
                "pay_core_003",
                List.of("ev_001", "ev_002", "ev_003"),
                maxNote,
                PaymentVoucherState.SUBMITTED.name(),
                null,
                null,
                t0);
        voucherRepo.insert(submitted);

        assertEquals(submitted, voucherRepo.findById("vch_core_001").orElseThrow());
        assertTrue(voucherRepo.findById("VCH_CORE_001").isEmpty());
        assertTrue(voucherRepo.findByIdAndMerchantId("vch_core_001", "mch_pay_03").isPresent());
        assertTrue(voucherRepo.findByIdAndMerchantId("vch_core_001", "mch_pay_01").isEmpty());
        assertTrue(voucherRepo.findByIdAndOwnerId("vch_core_001", "usr_pay_03").isPresent());
        assertTrue(voucherRepo.findByIdAndOwnerId("vch_core_001", "usr_pay_01").isEmpty());

        // 财务核验通过 + 更新附件集合 + 盲索引按银行流水号精准检索
        PaymentVoucher verified = submitted.review("fin_checker_01", maxBankRef, true);
        PaymentVoucher verifiedWithUpdatedEvidences = new PaymentVoucher(
                verified.id(),
                verified.version(),
                verified.ownerId(),
                verified.merchantId(),
                verified.paymentId(),
                List.of("ev_001", "ev_002", "ev_003", "ev_004"),
                verified.payerNote(),
                verified.state(),
                verified.reviewedBy(),
                verified.bankReference(),
                verified.submittedAt());
        voucherRepo.updateWithOptimisticLock(verifiedWithUpdatedEvidences, 0L);

        assertEquals(verifiedWithUpdatedEvidences, voucherRepo.findById("vch_core_001").orElseThrow());
        assertEquals(List.of(verifiedWithUpdatedEvidences), voucherRepo.listByPaymentId("pay_core_003"));
        assertEquals(List.of(verifiedWithUpdatedEvidences), voucherRepo.findByBankReference(maxBankRef));
        assertTrue(voucherRepo.findByBankReference("OTHER_BANK_REF").isEmpty());

        // 跨列密文搬运（将 payer_note_enc 覆盖 bank_reference_enc）必须触发 DECRYPTION_FAILED
        String rawNote = PaymentMysqlTestFixtures.readRawStringColumn(
                rawPool, "payment_voucher", "id", "vch_core_001", "payer_note_enc");
        String rawRef = PaymentMysqlTestFixtures.readRawStringColumn(
                rawPool, "payment_voucher", "id", "vch_core_001", "bank_reference_enc");
        assertFalse(rawNote.contains("义乌"));
        assertFalse(rawRef.contains("银行"));

        PaymentMysqlTestFixtures.updateRawStringColumn(
                rawPool, "payment_voucher", "id", "vch_core_001", "bank_reference_enc",
                rawRef.substring(0, 20) + "X" + rawRef.substring(21));
        FieldCryptoException tamperEx = assertThrows(
                FieldCryptoException.class, () -> voucherRepo.findById("vch_core_001"));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, tamperEx.errorCode());
        PaymentMysqlTestFixtures.updateRawStringColumn(
                rawPool, "payment_voucher", "id", "vch_core_001", "bank_reference_enc", rawRef);
        assertEquals(verifiedWithUpdatedEvidences, voucherRepo.findById("vch_core_001").orElseThrow());
    }

    private static void verifyRefundOrderRoundTripUnknownGuardClaimsAndIsolation(
            PaymentOrderRelationalRepository paymentRepo,
            MyBatisRefundOrderRelationalRepository refundRepo) {
        Instant t0 = PaymentMysqlTestFixtures.BASE_TIME;
        PaymentOrder paid = new PaymentOrder(
                "pay_core_004",
                0L,
                "usr_pay_04",
                "mch_pay_04",
                "ord_core_004",
                PaymentChannel.WECHAT.name(),
                "PAYEE_MCH_04",
                40_000L,
                PaymentOrderState.SUCCEEDED.name(),
                "WX_PAY_CORE_004",
                t0,
                0L);
        paymentRepo.insert(paid, "wx_out_pay_core_004");

        RefundOrder requested = RefundOrder.requested(
                "ref_core_001", "usr_pay_04", "mch_pay_04", "ord_core_004", "pay_core_004", "as_core_001", 12_000L,
                "maker_04");
        refundRepo.insert(requested);
        assertEquals(requested, refundRepo.findById("ref_core_001").orElseThrow());
        assertTrue(refundRepo.findById("REF_CORE_001").isEmpty());
        assertTrue(refundRepo.findByIdAndMerchantId("ref_core_001", "mch_pay_04").isPresent());
        assertTrue(refundRepo.findByIdAndMerchantId("ref_core_001", "mch_pay_01").isEmpty());
        assertTrue(refundRepo.findByIdAndOwnerId("ref_core_001", "usr_pay_04").isPresent());
        assertTrue(refundRepo.findByIdAndOwnerId("ref_core_001", "usr_pay_01").isEmpty());

        // 财务授权 -> EXECUTING 并绑定唯一 wx_out_refund_no
        RefundOrder executing = requested.authorize("checker_04", t0.plusSeconds(10));
        refundRepo.updateWithOptimisticLock(executing, 0L, "wx_out_ref_core_001", null);
        assertEquals(executing, refundRepo.findByWxOutRefundNo("wx_out_ref_core_001").orElseThrow());
        assertTrue(refundRepo.findByWxOutRefundNo("WX_OUT_REF_CORE_001").isEmpty());

        // EXECUTING 下尝试篡改已绑定 wx_out_refund_no 必须拒绝
        RefundOrder executingToUnknown = executing.unknown();
        BusinessException executingSwapEx = assertThrows(
                BusinessException.class,
                () -> refundRepo.updateWithOptimisticLock(executingToUnknown, 1L, "wx_out_ref_swapped", null));
        assertEquals(PaymentErrorCode.WECHAT_REFUND_STATE_UNKNOWN.code(), executingSwapEx.code());

        // 正常推进到 UNKNOWN（保持原 wx_out_refund_no 不变）
        refundRepo.updateWithOptimisticLock(executingToUnknown, 1L);
        assertEquals(List.of(executingToUnknown),
                refundRepo.listByPaymentIdAndState("pay_core_004", RefundOrderState.UNKNOWN));

        // UNKNOWN 状态下严禁换 wx_out_refund_no 重退
        RefundOrder confirmedFromUnknown = executingToUnknown.confirmChannel(
                "WX_REF_TX_CORE_001", 12_000L, t0.plusSeconds(40), t0.plusSeconds(39));
        BusinessException unknownSwapEx = assertThrows(
                BusinessException.class,
                () -> refundRepo.updateWithOptimisticLock(
                        confirmedFromUnknown, 2L, "wx_out_ref_another_no", null));
        assertEquals(PaymentErrorCode.WECHAT_REFUND_STATE_UNKNOWN.code(), unknownSwapEx.code());

        // 原单号查单收敛到 SUCCEEDED 并绑定 provider_claim_bidx
        String claimBidx = refundRepo.computeProviderClaimBlindIndex(
                PaymentChannel.WECHAT, "PAYEE_MCH_04", "WX_REF_TX_CORE_001");
        refundRepo.updateWithOptimisticLock(confirmedFromUnknown, 2L, "wx_out_ref_core_001", claimBidx);
        assertEquals(confirmedFromUnknown, refundRepo.findByProviderClaim(claimBidx).orElseThrow());
        assertEquals(List.of(confirmedFromUnknown), refundRepo.listByOrderId("ord_core_004"));

        // 验证数据库层 UNKNOWN 态即使原 wx_out_refund_no 为空也不允许新绑外部单号
        RefundOrder orphanUnknown = new RefundOrder(
                "ref_core_002",
                0L,
                "usr_pay_04",
                "mch_pay_04",
                "ord_core_004",
                "pay_core_004",
                null,
                5_000L,
                RefundOrderState.UNKNOWN.name(),
                null,
                null,
                "maker_04",
                "checker_04",
                t0,
                null,
                PaymentChannel.WECHAT.name(),
                "UNKNOWN");
        refundRepo.insert(orphanUnknown);
        RefundOrder abnormalNext = orphanUnknown.abnormal("CLOSED");
        BusinessException unknownBindEx = assertThrows(
                BusinessException.class,
                () -> refundRepo.updateWithOptimisticLock(abnormalNext, 0L, "wx_out_ref_forbidden_bind", null));
        assertEquals(PaymentErrorCode.WECHAT_REFUND_STATE_UNKNOWN.code(), unknownBindEx.code());
    }

    private static void verifyUniqueClaimLifecycleCaseSensitivityAndRelease(
            UniqueClaimRelationalRepository uniqueClaimRepo) {
        Instant t0 = PaymentMysqlTestFixtures.BASE_TIME;
        assertTrue(uniqueClaimRepo.acquire("wxPayment", "Key_Case_01", "pay_owner_A", t0));
        assertFalse(
                uniqueClaimRepo.acquire("wxPayment", "Key_Case_01", "pay_owner_A", t0.plusSeconds(5)),
                "同一归属对象且键大小写完全一致时应幂等返回 false");
        BusinessException diffOwnerEx = assertThrows(
                BusinessException.class,
                () -> uniqueClaimRepo.acquire("wxPayment", "Key_Case_01", "pay_owner_B", t0));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), diffOwnerEx.code());
        BusinessException caseCollisionEx = assertThrows(
                BusinessException.class,
                () -> uniqueClaimRepo.acquire("wxPayment", "key_case_01", "pay_owner_A", t0));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), caseCollisionEx.code());

        assertEquals(Optional.of("pay_owner_A"), uniqueClaimRepo.findOwner("wxPayment", "Key_Case_01"));
        assertTrue(uniqueClaimRepo.findOwner("wxPayment", "key_case_01").isEmpty());
        assertTrue(uniqueClaimRepo.acquire("wxPayment", "Key_Case_02", "pay_owner_A", t0));
        assertEquals(List.of("Key_Case_01", "Key_Case_02"),
                uniqueClaimRepo.listKeysByOwner("wxPayment", "pay_owner_A"));
        assertTrue(uniqueClaimRepo.listKeysByOwner("wxPayment", "PAY_OWNER_A").isEmpty());

        assertFalse(uniqueClaimRepo.releaseByPrimaryKey("wxPayment", "Key_Case_01", "pay_owner_B"));
        assertFalse(uniqueClaimRepo.releaseByPrimaryKey("wxPayment", "key_case_01", "pay_owner_A"));
        assertTrue(uniqueClaimRepo.releaseByPrimaryKey("wxPayment", "Key_Case_01", "pay_owner_A"));
        assertTrue(uniqueClaimRepo.findOwner("wxPayment", "Key_Case_01").isEmpty());
        assertTrue(uniqueClaimRepo.acquire("wxPayment", "Key_Case_01", "pay_owner_B", t0.plusSeconds(10)));
    }

    private static void verifyWrongCaseOptimisticUpdateAndUpdateClaimConflicts(
            DataSource rawPool,
            MyBatisPaymentOrderRelationalRepository paymentRepo,
            MyBatisPaymentVoucherRelationalRepository voucherRepo,
            MyBatisRefundOrderRelationalRepository refundRepo)
            throws SQLException {
        Instant t0 = PaymentMysqlTestFixtures.BASE_TIME;
        // 1) PaymentOrder 跨大小写主键乐观锁更新（普通 + 带微信单号）必须拒抛 VERSION_CONFLICT 且密文完好
        PaymentOrder wxPaid = paymentRepo.findById("pay_core_001").orElseThrow();
        PaymentOrder upperPay = new PaymentOrder(
                "PAY_CORE_001",
                wxPaid.version() + 1L,
                wxPaid.ownerId(),
                wxPaid.merchantId(),
                wxPaid.orderId(),
                wxPaid.channel(),
                wxPaid.payeeRef(),
                wxPaid.amountCents(),
                wxPaid.state(),
                wxPaid.providerTradeNo(),
                wxPaid.paidAt(),
                1_000L,
                wxPaid.voucherDeadlineAt(),
                wxPaid.verificationDeadlineAt(),
                wxPaid.prepayRequestedAt(),
                wxPaid.payerOpenId());
        assertEquals(
                CommonErrorCode.VERSION_CONFLICT.code(),
                assertThrows(BusinessException.class, () -> paymentRepo.updateWithOptimisticLock(upperPay, 1L)).code());
        assertEquals(
                CommonErrorCode.VERSION_CONFLICT.code(),
                assertThrows(
                        BusinessException.class,
                        () -> paymentRepo.updateWithOptimisticLock(upperPay, 1L, "wx_out_trade_core_001"))
                        .code());
        assertEquals(wxPaid, paymentRepo.findById("pay_core_001").orElseThrow());

        // 2) PaymentVoucher 跨大小写主键乐观锁更新必须拒抛 VERSION_CONFLICT 且主子表完好
        PaymentVoucher vch = voucherRepo.findById("vch_core_001").orElseThrow();
        PaymentVoucher upperVch = new PaymentVoucher(
                "VCH_CORE_001",
                vch.version() + 1L,
                vch.ownerId(),
                vch.merchantId(),
                vch.paymentId(),
                List.of("ev_tampered"),
                vch.payerNote(),
                vch.state(),
                vch.reviewedBy(),
                vch.bankReference(),
                vch.submittedAt());
        assertEquals(
                CommonErrorCode.VERSION_CONFLICT.code(),
                assertThrows(BusinessException.class, () -> voucherRepo.updateWithOptimisticLock(upperVch, 1L)).code());
        assertEquals(vch, voucherRepo.findById("vch_core_001").orElseThrow());
        assertEquals(4, PaymentMysqlTestFixtures.countRawExactCaseRows(rawPool, "payment_voucher_evidence",
                "voucher_id", "vch_core_001"));
        assertEquals(0, PaymentMysqlTestFixtures.countRawExactCaseRows(rawPool, "payment_voucher_evidence",
                "voucher_id", "VCH_CORE_001"));

        // 3) RefundOrder 跨大小写主键更新（普通 + 带微信单号）拒抛 VERSION_CONFLICT + EXECUTING 迁入 UNKNOWN 禁新绑单号
        RefundOrder refCase = RefundOrder.requested(
                "ref_case_001", "usr_pay_04", "mch_pay_04", "ord_core_004", "pay_core_004", null, 2_000L, "maker_04");
        refundRepo.insert(refCase);
        RefundOrder upperRef = new RefundOrder(
                "REF_CASE_001", 1L, "usr_pay_04", "mch_pay_04", "ord_core_004", "pay_core_004", null, 2_000L,
                RefundOrderState.EXECUTING.name(), null, null, "maker_04", "checker_04", t0, null, "WECHAT", "PROC");
        assertEquals(
                CommonErrorCode.VERSION_CONFLICT.code(),
                assertThrows(BusinessException.class, () -> refundRepo.updateWithOptimisticLock(upperRef, 0L)).code());
        assertEquals(
                CommonErrorCode.VERSION_CONFLICT.code(),
                assertThrows(
                        BusinessException.class,
                        () -> refundRepo.updateWithOptimisticLock(upperRef, 0L, "wx_ref_case_001", null))
                        .code());
        assertEquals(refCase, refundRepo.findById("ref_case_001").orElseThrow());

        RefundOrder executingNoWx = refCase.authorize("checker_04", t0.plusSeconds(5));
        refundRepo.updateWithOptimisticLock(executingNoWx, 0L);
        BusinessException bindOnUnknownEx = assertThrows(
                BusinessException.class,
                () -> refundRepo.updateWithOptimisticLock(
                        executingNoWx.unknown(), 1L, "wx_out_ref_bind_on_unknown", null));
        assertEquals(PaymentErrorCode.WECHAT_REFUND_STATE_UNKNOWN.code(), bindOnUnknownEx.code());
        assertEquals(executingNoWx, refundRepo.findById("ref_case_001").orElseThrow());

        // 4) updateWithOptimisticLock 路径触发 uk_payment_provider_claim / uk_refund_provider_claim 唯一冲突映射
        PaymentOrder dupPay = new PaymentOrder(
                "pay_dup_upd_01", 0L, "usr_pay_05", "mch_pay_05", "ord_core_005",
                PaymentChannel.WECHAT.name(), "MCH_WX_001", 25_000L, PaymentOrderState.PENDING.name(), null, null, 0L);
        paymentRepo.insert(dupPay);
        BusinessException payDupUpdEx = assertThrows(
                BusinessException.class,
                () -> paymentRepo.updateWithOptimisticLock(
                        dupPay.confirm(25_000L, "MCH_WX_001", "WxTx_AbCd_001", t0.plusSeconds(31)), 0L));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), payDupUpdEx.code());
        assertFalse(hasRawSqlIntegrityException(payDupUpdEx));

        String existingRefundClaim = refundRepo.computeProviderClaimBlindIndex(
                PaymentChannel.WECHAT, "PAYEE_MCH_04", "WX_REF_TX_CORE_001");
        RefundOrder dupRefConfirm = executingNoWx.confirmChannel(
                "WX_REF_TX_CORE_001", 2_000L, t0.plusSeconds(45), t0.plusSeconds(44));
        BusinessException refDupUpdEx = assertThrows(
                BusinessException.class,
                () -> refundRepo.updateWithOptimisticLock(dupRefConfirm, 1L, null, existingRefundClaim));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), refDupUpdEx.code());
        assertFalse(hasRawSqlIntegrityException(refDupUpdEx));
    }

    private static void verifyUtcTimestampsAndCursorAlignment(
            DataSource rawPool,
            PaymentOrderRelationalRepository paymentRepo,
            PaymentVoucherRelationalRepository voucherRepo,
            RefundOrderRelationalRepository refundRepo)
            throws SQLException {
        Instant now = Instant.now();
        assertUtcWithinSeconds(
                PaymentMysqlTestFixtures.readRawUtcInstant(rawPool, "payment_order", "id", "pay_core_001",
                        "created_at"),
                now,
                "payment_order.created_at");
        assertUtcWithinSeconds(
                PaymentMysqlTestFixtures.readRawUtcInstant(rawPool, "refund_order", "id", "ref_core_001", "created_at"),
                now,
                "refund_order.created_at");
        assertUtcWithinSeconds(
                PaymentMysqlTestFixtures.readRawUtcInstant(rawPool, "refund_order", "id", "ref_core_001", "updated_at"),
                now,
                "refund_order.updated_at");

        PaymentOrder utcPay1 = new PaymentOrder(
                "pay_utc_01", 0L, "usr_pay_05", "mch_pay_05", "ord_core_006",
                PaymentChannel.BANK.name(), "PAYEE_UTC_05", 10_000L, PaymentOrderState.PENDING.name(), null, null, 0L);
        paymentRepo.insert(utcPay1);
        assertUtcWithinSeconds(
                PaymentMysqlTestFixtures.readRawUtcInstant(rawPool, "payment_order", "id", "pay_utc_01", "updated_at"),
                Instant.now(),
                "payment_order.updated_at(insert)");
        paymentRepo.updateWithOptimisticLock(utcPay1.close(), 0L);
        assertUtcWithinSeconds(
                PaymentMysqlTestFixtures.readRawUtcInstant(rawPool, "payment_order", "id", "pay_utc_01", "updated_at"),
                Instant.now(),
                "payment_order.updated_at(update)");

        PaymentVoucher utcVch = new PaymentVoucher(
                "vch_utc_01", 0L, "usr_pay_05", "mch_pay_05", "pay_utc_01",
                List.of("ev_utc_01"), "UTC水单备注", PaymentVoucherState.SUBMITTED.name(), null, null, now);
        voucherRepo.insert(utcVch);
        assertUtcWithinSeconds(
                PaymentMysqlTestFixtures.readRawUtcInstant(rawPool, "payment_voucher", "id", "vch_utc_01",
                        "updated_at"),
                Instant.now(),
                "payment_voucher.updated_at(insert)");
        voucherRepo.updateWithOptimisticLock(utcVch.review("fin_utc_01", "BANK_UTC_01", true), 0L);
        assertUtcWithinSeconds(
                PaymentMysqlTestFixtures.readRawUtcInstant(rawPool, "payment_voucher", "id", "vch_utc_01",
                        "updated_at"),
                Instant.now(),
                "payment_voucher.updated_at(update)");

        paymentRepo.insert(new PaymentOrder(
                "pay_utc_02", 0L, "usr_pay_05", "mch_pay_05", "ord_core_007",
                PaymentChannel.BANK.name(), "PAYEE_UTC_05", 10_000L, PaymentOrderState.PENDING.name(), null, null, 0L));
        paymentRepo.insert(new PaymentOrder(
                "pay_utc_03", 0L, "usr_pay_05", "mch_pay_05", "ord_core_008",
                PaymentChannel.BANK.name(), "PAYEE_UTC_05", 10_000L, PaymentOrderState.PENDING.name(), null, null, 0L));
        PaymentKeysetPage<PaymentOrder> payPage = paymentRepo.listByMerchantKeyset(
                "mch_pay_05", PaymentOrderState.PENDING, null, 1);
        assertNotNull(payPage.nextCursor());
        assertUtcWithinSeconds(payPage.nextCursor().timestamp(), Instant.now(), "payment cursor.timestamp");

        refundRepo.insert(RefundOrder.requested(
                "ref_utc_01", "usr_pay_04", "mch_pay_04", "ord_core_004", "pay_core_004", null, 1_000L, "maker_04"));
        refundRepo.insert(RefundOrder.requested(
                "ref_utc_02", "usr_pay_04", "mch_pay_04", "ord_core_004", "pay_core_004", null, 1_000L, "maker_04"));
        PaymentKeysetPage<RefundOrder> refPage = refundRepo.listByMerchantKeyset(
                "mch_pay_04", RefundOrderState.REQUESTED, null, 1);
        assertNotNull(refPage.nextCursor());
        assertUtcWithinSeconds(refPage.nextCursor().timestamp(), Instant.now(), "refund cursor.timestamp");
    }

    private static void assertUtcWithinSeconds(Instant actual, Instant referenceNow, String label) {
        long diffSeconds = Math.abs(Duration.between(actual, referenceNow).toSeconds());
        assertTrue(
                diffSeconds < 60L,
                label + " 必须按 UTC 落库，偏差应 < 60s，实际=" + actual + "，参考=" + referenceNow + "，差=" + diffSeconds + "s");
    }

    private static void verifyConcurrentRefundAntiOverRefundAndCheckConstraint(
            DataSource rawPool,
            SqlSessionFactory sessionFactory,
            PaymentOrderRelationalRepository paymentRepo)
            throws Exception {
        Instant t0 = PaymentMysqlTestFixtures.BASE_TIME;
        PaymentOrder target = new PaymentOrder(
                "pay_conc_refund_01",
                0L,
                "usr_pay_05",
                "mch_pay_05",
                "ord_core_010",
                PaymentChannel.WECHAT.name(),
                "PAYEE_MCH_05",
                10_000L,
                PaymentOrderState.SUCCEEDED.name(),
                "WX_CONC_REFUND_01",
                t0,
                0L);
        paymentRepo.insert(target, "wx_out_conc_refund_01");

        int threads = 8;
        var barrier = new CyclicBarrier(threads);
        ExecutorService executor = Executors.newFixedThreadPool(threads);
        try {
            var futures = new ArrayList<Future<String>>(threads);
            for (int i = 0; i < threads; i++) {
                futures.add(executor.submit(() -> {
                    barrier.await(15, TimeUnit.SECONDS);
                    try {
                        return SpringMyBatisTx.of(sessionFactory).executeInRepeatableReadTransaction(() -> {
                            PaymentOrder locked = paymentRepo.findByIdForUpdate("pay_conc_refund_01").orElseThrow();
                            PaymentOrder updated = locked.refund(3_000L);
                            paymentRepo.updateWithOptimisticLock(updated, locked.version());
                            return "WIN";
                        });
                    } catch (BusinessException ex) {
                        return "BIZ:" + ex.code();
                    }
                }));
            }
            int wins = 0;
            int exceeded = 0;
            var unexpected = new ArrayList<String>();
            for (Future<String> future : futures) {
                String outcome = future.get(30, TimeUnit.SECONDS);
                if ("WIN".equals(outcome)) {
                    wins++;
                } else if (("BIZ:" + SharedDomainErrorCode.REFUND_AMOUNT_EXCEEDED.code()).equals(outcome)) {
                    exceeded++;
                } else {
                    unexpected.add(outcome);
                }
            }
            assertTrue(unexpected.isEmpty(), "并发防超退出现非预期结果: " + unexpected);
            assertEquals(3, wins, "10000 分每次退 3000 分必须精确 3 胜");
            assertEquals(5, exceeded, "10000 分每次退 3000 分必须精确 5 败");
        } finally {
            executor.shutdownNow();
            executor.awaitTermination(10, TimeUnit.SECONDS);
        }

        PaymentOrder finalState = paymentRepo.findById("pay_conc_refund_01").orElseThrow();
        assertEquals(9_000L, finalState.refundedCents());
        assertEquals(3L, finalState.version());

        // 验证数据库 CHECK 约束 ck_payment_amounts 拒绝非法超退与负退款直写
        SQLException overCheckEx = assertThrows(
                SQLException.class,
                () -> PaymentMysqlTestFixtures.updateRawLongColumn(
                        rawPool, "payment_order", "id", "pay_conc_refund_01", "refunded_cents", 10_001L));
        assertEquals(3819, overCheckEx.getErrorCode(), "ck_payment_amounts 必须拦截超退直写");
        SQLException negCheckEx = assertThrows(
                SQLException.class,
                () -> PaymentMysqlTestFixtures.updateRawLongColumn(
                        rawPool, "payment_order", "id", "pay_conc_refund_01", "refunded_cents", -1L));
        assertEquals(3819, negCheckEx.getErrorCode(), "ck_payment_amounts 必须拦截负退款直写");
    }

    private static void verifyConcurrentUniqueClaimRaces(
            PaymentOrderRelationalRepository paymentRepo,
            RefundOrderRelationalRepository refundRepo,
            UniqueClaimRelationalRepository uniqueClaimRepo)
            throws Exception {
        Instant t0 = PaymentMysqlTestFixtures.BASE_TIME;
        // A) 8 线程并发抢占同一 uk_payment_provider_claim
        runUniqueRace(8, idx -> {
            PaymentOrder order = new PaymentOrder(
                    "pay_race_prov_" + idx,
                    0L,
                    "usr_pay_01",
                    "mch_pay_01",
                    String.format("ord_core_%03d", 11 + idx),
                    PaymentChannel.WECHAT.name(),
                    "PAYEE_RACE_01",
                    10_000L,
                    PaymentOrderState.SUCCEEDED.name(),
                    "SHARED_WX_TRADE_NO_RACE",
                    t0,
                    0L);
            paymentRepo.insert(order, "wx_out_race_pay_" + idx);
        });

        // B) 8 线程并发抢占同一 uk_refund_wx_out_refund_no
        PaymentOrder basePay = paymentRepo.findById("pay_core_004").orElseThrow();
        runUniqueRace(8, idx -> {
            RefundOrder refund = RefundOrder.requested(
                    "ref_race_wx_" + idx,
                    basePay.ownerId(),
                    basePay.merchantId(),
                    basePay.orderId(),
                    basePay.id(),
                    null,
                    1_000L,
                    "maker_race");
            refundRepo.insert(refund, "SHARED_WX_OUT_REFUND_NO_RACE", null);
        });

        // C) 8 线程并发抢占同一 unique_claim（异归属对象：1 胜 7 冲突）
        runUniqueRace(8, idx -> {
            boolean acquired = uniqueClaimRepo.acquire(
                    "wxRefundRace", "SHARED_CLAIM_KEY_RACE", "owner_race_" + idx, t0);
            assertTrue(acquired);
        });

        // D) 8 线程同 ownerId 并发幂等抢占同一 unique_claim（精确 1 true + 7 false + 0 异常）
        var barrier = new CyclicBarrier(8);
        ExecutorService executor = Executors.newFixedThreadPool(8);
        try {
            var futures = new ArrayList<Future<Boolean>>(8);
            for (int i = 0; i < 8; i++) {
                futures.add(executor.submit(() -> {
                    barrier.await(15, TimeUnit.SECONDS);
                    return uniqueClaimRepo.acquire("wxIdempotentRace", "SAME_OWNER_KEY", "same_owner_01", t0);
                }));
            }
            int trueCount = 0;
            int falseCount = 0;
            for (Future<Boolean> future : futures) {
                if (Boolean.TRUE.equals(future.get(30, TimeUnit.SECONDS))) {
                    trueCount++;
                } else {
                    falseCount++;
                }
            }
            assertEquals(1, trueCount, "同 ownerId 8 线程并发 acquire 必须精确 1 次返回 true");
            assertEquals(7, falseCount, "同 ownerId 8 线程并发 acquire 其余 7 次必须幂等返回 false");
        } finally {
            executor.shutdownNow();
            executor.awaitTermination(10, TimeUnit.SECONDS);
        }
    }

    private static void runUniqueRace(int threads, IntThrowingConsumer task) throws Exception {
        var barrier = new CyclicBarrier(threads);
        ExecutorService executor = Executors.newFixedThreadPool(threads);
        try {
            var futures = new ArrayList<Future<String>>(threads);
            for (int i = 0; i < threads; i++) {
                final int workerIdx = i;
                futures.add(executor.submit((Callable<String>) () -> {
                    barrier.await(15, TimeUnit.SECONDS);
                    try {
                        task.accept(workerIdx);
                        return "WIN";
                    } catch (BusinessException ex) {
                        assertFalse(
                                hasRawSqlIntegrityException(ex),
                                "禁止泄漏原始 SQLIntegrityConstraintViolationException");
                        return "BIZ:" + ex.code();
                    }
                }));
            }
            int wins = 0;
            int conflicts = 0;
            var unexpected = new ArrayList<String>();
            for (Future<String> future : futures) {
                String result = future.get(30, TimeUnit.SECONDS);
                if ("WIN".equals(result)) {
                    wins++;
                } else if (("BIZ:" + CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code()).equals(result)) {
                    conflicts++;
                } else {
                    unexpected.add(result);
                }
            }
            assertTrue(unexpected.isEmpty(), "并发唯一占位出现非预期异常: " + unexpected);
            assertEquals(1, wins, "并发唯一占位必须精确 1 胜");
            assertEquals(threads - 1, conflicts, "并发唯一占位其余线程必须全部映射 UNIQUE_CLAIM_CONFLICT");
        } finally {
            executor.shutdownNow();
            executor.awaitTermination(10, TimeUnit.SECONDS);
        }
    }

    private static boolean hasRawSqlIntegrityException(Throwable failure) {
        Throwable cursor = failure;
        while (cursor != null) {
            if (cursor instanceof SQLIntegrityConstraintViolationException) {
                return true;
            }
            cursor = cursor.getCause();
        }
        return false;
    }

    private static void verifyVoucherRepeatableReadMasterChildCurrentRead(
            SqlSessionFactory sessionFactory,
            PaymentOrderRelationalRepository paymentRepo,
            PaymentVoucherRelationalRepository voucherRepo)
            throws Exception {
        Instant t0 = PaymentMysqlTestFixtures.BASE_TIME;
        PaymentOrder pay = new PaymentOrder(
                "pay_rr_vch_01",
                0L,
                "usr_pay_06",
                "mch_pay_06",
                "ord_core_025",
                PaymentChannel.BANK.name(),
                "PAYEE_MCH_06",
                30_000L,
                PaymentOrderState.PENDING.name(),
                null,
                null,
                0L);
        paymentRepo.insert(pay);

        PaymentVoucher anchor = new PaymentVoucher(
                "vch_rr_anchor",
                0L,
                "usr_pay_06",
                "mch_pay_06",
                "pay_rr_vch_01",
                List.of("ev_rr_anchor_1"),
                "初始水单锚点",
                PaymentVoucherState.SUBMITTED.name(),
                null,
                null,
                t0);
        voucherRepo.insert(anchor);

        var txASnapshotReady = new CountDownLatch(1);
        var txBCommitted = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<PaymentVoucher> txAFuture = executor
                    .submit(() -> SpringMyBatisTx.of(sessionFactory).executeInRepeatableReadTransaction(() -> {
                        // 1) 普通读建立 REPEATABLE READ MVCC 快照
                        assertTrue(voucherRepo.findById("vch_rr_anchor").isPresent());
                        txASnapshotReady.countDown();
                        try {
                            assertTrue(txBCommitted.await(15, TimeUnit.SECONDS));
                        } catch (InterruptedException ex) {
                            Thread.currentThread().interrupt();
                            throw new IllegalStateException(ex);
                        }
                        // 2) 同快照普通读看不到事务 B 事后提交的新水单
                        assertTrue(
                                voucherRepo.findById("vch_rr_new").isEmpty(),
                                "验证事务 A 确实持有事务 B 提交前的 REPEATABLE READ 快照");
                        // 3) findByIdForUpdate 主子表双 FOR UPDATE 当前读必须完整读到全部附件
                        return voucherRepo.findByIdForUpdate("vch_rr_new").orElseThrow();
                    }));

            Future<?> txBFuture = executor.submit(() -> {
                try {
                    assertTrue(txASnapshotReady.await(15, TimeUnit.SECONDS));
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(ex);
                }
                PaymentVoucher concurrentNew = new PaymentVoucher(
                        "vch_rr_new",
                        0L,
                        "usr_pay_06",
                        "mch_pay_06",
                        "pay_rr_vch_01",
                        List.of("ev_rr_new_1", "ev_rr_new_2", "ev_rr_new_3"),
                        "并发提交水单附言",
                        PaymentVoucherState.SUBMITTED.name(),
                        null,
                        null,
                        t0.plusSeconds(5));
                voucherRepo.insert(concurrentNew);
                txBCommitted.countDown();
                return null;
            });

            txBFuture.get(30, TimeUnit.SECONDS);
            PaymentVoucher lockedNew = txAFuture.get(30, TimeUnit.SECONDS);
            assertEquals("vch_rr_new", lockedNew.id());
            assertEquals(List.of("ev_rr_new_1", "ev_rr_new_2", "ev_rr_new_3"), lockedNew.evidenceIds());
        } finally {
            executor.shutdownNow();
            executor.awaitTermination(10, TimeUnit.SECONDS);
        }
    }

    private static void verifyKeysetPaginationAndCoveringDashboard(
            PaymentSqlCountingDataSource countingDataSource,
            PaymentOrderRelationalRepository paymentRepo,
            PaymentVoucherRelationalRepository voucherRepo,
            RefundOrderRelationalRepository refundRepo,
            Instant windowFrom,
            Instant windowTo,
            WindowExpectation expected) {
        // 1) 支付单游标分页（商家视角）：每页仅 1 条 SQL、无漏无重
        Set<String> seenPayIds = new LinkedHashSet<>();
        PaymentKeysetCursor payCursor = null;
        int payPages = 0;
        do {
            countingDataSource.resetCount();
            PaymentKeysetPage<PaymentOrder> page = paymentRepo.listByMerchantKeyset(
                    "mch_pay_01", PaymentOrderState.SUCCEEDED, payCursor, 5);
            assertEquals(1, countingDataSource.executedSqlCount(), "支付单单页游标分页必须仅执行 1 条 SQL");
            for (PaymentOrder item : page.items()) {
                assertTrue(seenPayIds.add(item.id()), "支付单游标分页出现重复记录: " + item.id());
                assertEquals("mch_pay_01", item.merchantId());
                assertEquals(PaymentOrderState.SUCCEEDED.name(), item.state());
            }
            payCursor = page.nextCursor();
            payPages++;
        } while (payCursor != null);
        assertTrue(payPages >= 2 && seenPayIds.size() >= 10);

        // 2) 支付单游标分页（买家视角）
        PaymentKeysetPage<PaymentOrder> ownerPayPage = paymentRepo.listByOwnerKeyset(
                "usr_pay_01", PaymentOrderState.SUCCEEDED, null, 5);
        assertFalse(ownerPayPage.items().isEmpty());

        // 3) 水单游标分页（商家视角）
        PaymentKeysetPage<PaymentVoucher> vchPage1 = voucherRepo.listByMerchantKeyset(
                "mch_pay_01", PaymentVoucherState.VERIFIED, null, 3);
        assertFalse(vchPage1.items().isEmpty());
        if (vchPage1.hasMore()) {
            PaymentKeysetPage<PaymentVoucher> vchPage2 = voucherRepo.listByMerchantKeyset(
                    "mch_pay_01", PaymentVoucherState.VERIFIED, vchPage1.nextCursor(), 3);
            assertFalse(vchPage2.items().isEmpty());
        }

        // 4) 退款单游标分页（商家与买家视角）
        countingDataSource.resetCount();
        PaymentKeysetPage<RefundOrder> refPage1 = refundRepo.listByMerchantKeyset(
                "mch_pay_01", RefundOrderState.SUCCEEDED, null, 3);
        assertEquals(1, countingDataSource.executedSqlCount(), "退款单单页游标分页必须仅执行 1 条 SQL");
        assertFalse(refPage1.items().isEmpty());
        assertFalse(refundRepo.listByOwnerKeyset("usr_pay_01", RefundOrderState.SUCCEEDED, null, 3).items().isEmpty());

        // 5) 覆盖索引 7 日看板聚合（单条 SQL，精确核对高基数期望值 + 此前核心往返记录贡献）
        countingDataSource.resetCount();
        PaymentWindowSummary mchPaySummary = paymentRepo.summarizeSucceededPaymentsByWindow(
                "mch_pay_01", windowFrom, windowTo);
        assertEquals(1, countingDataSource.executedSqlCount(), "商家 7 日支付看板必须仅执行 1 条 SQL");
        assertTrue(mchPaySummary.paymentCount() >= expected.merchantPaidCount());
        assertTrue(mchPaySummary.totalPaidAmountCents() >= expected.merchantPaidCents());
        assertTrue(mchPaySummary.totalRefundedAmountCents() >= expected.merchantRefundedCents());

        countingDataSource.resetCount();
        PaymentWindowSummary platPaySummary = paymentRepo.summarizeSucceededPaymentsByWindow(
                null, windowFrom, windowTo);
        assertEquals(1, countingDataSource.executedSqlCount(), "平台 7 日支付看板必须仅执行 1 条 SQL");
        assertTrue(platPaySummary.paymentCount() >= expected.platformPaidCount());
        assertTrue(platPaySummary.totalPaidAmountCents() >= expected.platformPaidCents());

        countingDataSource.resetCount();
        RefundWindowSummary mchRefSummary = refundRepo.summarizeSucceededRefundsByWindow(
                "mch_pay_01", windowFrom, windowTo);
        assertEquals(1, countingDataSource.executedSqlCount(), "商家 7 日退款看板必须仅执行 1 条 SQL");
        assertEquals(expected.merchantRefundCount(), mchRefSummary.refundCount());
        assertEquals(expected.merchantRefundAmountCents(), mchRefSummary.totalRefundedAmountCents());

        countingDataSource.resetCount();
        RefundWindowSummary platRefSummary = refundRepo.summarizeSucceededRefundsByWindow(
                null, windowFrom, windowTo);
        assertEquals(1, countingDataSource.executedSqlCount(), "平台 7 日退款看板必须仅执行 1 条 SQL");
        assertTrue(platRefSummary.refundCount() >= expected.platformRefundCount());
        assertTrue(platRefSummary.totalRefundedAmountCents() >= expected.platformRefundAmountCents());
    }

    private static void verifyDashboardBlankEscalationWrongCaseAndEmptyWindow(
            PaymentOrderRelationalRepository paymentRepo,
            RefundOrderRelationalRepository refundRepo,
            Instant windowFrom,
            Instant windowTo) {
        // 1) 非空空白 merchantId 必须抛 IllegalArgumentException，严禁静默提权为全平台汇总
        assertThrows(
                IllegalArgumentException.class,
                () -> paymentRepo.summarizeSucceededPaymentsByWindow("", windowFrom, windowTo));
        assertThrows(
                IllegalArgumentException.class,
                () -> paymentRepo.summarizeSucceededPaymentsByWindow("   ", windowFrom, windowTo));
        assertThrows(
                IllegalArgumentException.class,
                () -> refundRepo.summarizeSucceededRefundsByWindow("", windowFrom, windowTo));
        assertThrows(
                IllegalArgumentException.class,
                () -> refundRepo.summarizeSucceededRefundsByWindow("   ", windowFrom, windowTo));

        // 2) 大小写错配商家 ID 必须严格隔离返回零汇总
        assertEquals(
                PaymentWindowSummary.zero(),
                paymentRepo.summarizeSucceededPaymentsByWindow("MCH_PAY_01", windowFrom, windowTo));
        assertEquals(
                RefundWindowSummary.zero(),
                refundRepo.summarizeSucceededRefundsByWindow("MCH_PAY_01", windowFrom, windowTo));

        // 3) 空时间窗汇总返回零对象（无空拆箱 NPE）
        Instant emptyFrom = windowTo.plus(30, ChronoUnit.DAYS);
        Instant emptyTo = windowTo.plus(37, ChronoUnit.DAYS);
        assertEquals(
                PaymentWindowSummary.zero(),
                paymentRepo.summarizeSucceededPaymentsByWindow("mch_pay_01", emptyFrom, emptyTo));
        assertEquals(
                PaymentWindowSummary.zero(),
                paymentRepo.summarizeSucceededPaymentsByWindow(null, emptyFrom, emptyTo));
        assertEquals(
                RefundWindowSummary.zero(),
                refundRepo.summarizeSucceededRefundsByWindow("mch_pay_01", emptyFrom, emptyTo));
        assertEquals(
                RefundWindowSummary.zero(),
                refundRepo.summarizeSucceededRefundsByWindow(null, emptyFrom, emptyTo));
    }

    private static void verifySameMillisecondTieBreakKeysetPagination(
            DataSource rawPool, PaymentOrderRelationalRepository paymentRepo) throws SQLException {
        Instant sameMs = PaymentMysqlTestFixtures.BASE_TIME.plusMillis(321);
        var expectedIds = new ArrayList<String>(14);
        for (int i = 1; i <= 14; i++) {
            String payId = String.format("pay_tie_%02d", i);
            String orderId = String.format("ord_core_%03d", 25 + i);
            paymentRepo.insert(new PaymentOrder(
                    payId, 0L, "usr_pay_06", "mch_pay_06", orderId,
                    PaymentChannel.BANK.name(), "PAYEE_TIE_06", 10_000L, PaymentOrderState.CLOSED.name(), null, null,
                    0L));
            PaymentMysqlTestFixtures.updateRawUtcInstant(rawPool, "payment_order", "id", payId, "created_at", sameMs);
            expectedIds.add(payId);
        }
        Set<String> seen = new LinkedHashSet<>();
        PaymentKeysetCursor cursor = null;
        int pages = 0;
        do {
            PaymentKeysetPage<PaymentOrder> page = paymentRepo.listByMerchantKeyset(
                    "mch_pay_06", PaymentOrderState.CLOSED, cursor, 3);
            for (PaymentOrder item : page.items()) {
                assertTrue(seen.add(item.id()), "同毫秒游标翻页出现重复: " + item.id());
            }
            cursor = page.nextCursor();
            pages++;
        } while (cursor != null);
        assertTrue(pages >= 5, "14 条同毫秒记录按每页 3 条至少应翻 5 页");
        for (String expectedId : expectedIds) {
            assertTrue(seen.contains(expectedId), "同毫秒游标翻页遗漏记录: " + expectedId);
        }
    }

    private static void verifyFullExplainGate(
            SqlSessionFactory sessionFactory,
            DataSource rawPool,
            FieldCryptoSupport cryptoSupport,
            Instant windowFrom,
            Instant windowTo) {
        LocalDateTime fromUtc = PaymentMysqlTestFixtures.utc(windowFrom);
        LocalDateTime toUtc = PaymentMysqlTestFixtures.utc(windowTo);
        LocalDateTime cursorUtc = PaymentMysqlTestFixtures.utc(PaymentMysqlTestFixtures.BASE_TIME);

        String payPrefix = PaymentOrderMapper.class.getName() + ".";
        String vchPrefix = PaymentVoucherMapper.class.getName() + ".";
        String refPrefix = RefundOrderMapper.class.getName() + ".";
        String clmPrefix = UniqueClaimMapper.class.getName() + ".";

        String samplePayClaimBidx = cryptoSupport.blindIndex(
                BlindIndexScope.PROVIDER_CLAIM, "BANK:PAYEE_MCH_PAY_01:HC_TX_pay_hc_0001");
        String sampleVchBankRefBidx = cryptoSupport.blindIndex(
                BlindIndexScope.BANK_REFERENCE, "HC_BANK_REF_2");
        String sampleRefClaimBidx = cryptoSupport.blindIndex(
                BlindIndexScope.PROVIDER_CLAIM, "REFUND:WECHAT:HC_REF_TX_4");

        Map<String, Object> sampleParams = new LinkedHashMap<>();
        // PaymentOrderMapper (15 非 INSERT 语句)
        sampleParams.put(payPrefix + "selectById", Map.of("id", "pay_hc_0001"));
        sampleParams.put(payPrefix + "selectByIdForUpdate", Map.of("id", "pay_hc_0001"));
        sampleParams.put(payPrefix + "selectByIdAndMerchantId",
                Map.of("id", "pay_hc_0001", "merchantId", "mch_pay_01"));
        sampleParams.put(payPrefix + "selectByIdAndOwnerId", Map.of("id", "pay_hc_0001", "ownerId", "usr_pay_01"));
        sampleParams.put(payPrefix + "selectByOrderId", Map.of("orderId", "ord_hc_0001"));
        sampleParams.put(payPrefix + "selectByProviderClaimBidx", Map.of("providerClaimBidx", samplePayClaimBidx));
        sampleParams.put(payPrefix + "selectByWxOutTradeNo", Map.of("wxOutTradeNo", "wx_out_pay_hc_0002"));
        sampleParams.put(
                payPrefix + "selectByMerchantFirstPage",
                Map.of("merchantId", "mch_pay_01", "state", "SUCCEEDED", "limit", 20));
        sampleParams.put(
                payPrefix + "selectByMerchantAfterCursor",
                Map.of(
                        "merchantId", "mch_pay_01",
                        "state", "SUCCEEDED",
                        "cursorCreatedAt", cursorUtc,
                        "cursorId", "pay_hc_0100",
                        "limit", 20));
        sampleParams.put(
                payPrefix + "selectByOwnerFirstPage",
                Map.of("ownerId", "usr_pay_01", "state", "SUCCEEDED", "limit", 20));
        sampleParams.put(
                payPrefix + "selectByOwnerAfterCursor",
                Map.of(
                        "ownerId", "usr_pay_01",
                        "state", "SUCCEEDED",
                        "cursorCreatedAt", cursorUtc,
                        "cursorId", "pay_hc_0100",
                        "limit", 20));
        sampleParams.put(
                payPrefix + "summarizeMerchantSucceededByWindow",
                Map.of("merchantId", "mch_pay_01", "state", "SUCCEEDED", "fromInclusive", fromUtc, "toExclusive",
                        toUtc));
        sampleParams.put(
                payPrefix + "summarizePlatformSucceededByWindow",
                Map.of("state", "SUCCEEDED", "fromInclusive", fromUtc, "toExclusive", toUtc));
        Map<String, Object> payUpdateParams = new LinkedHashMap<>();
        payUpdateParams.put("id", "pay_hc_0001");
        payUpdateParams.put("channel", "BANK");
        payUpdateParams.put("payeeRefEnc", "enc");
        payUpdateParams.put("payeeRefBidx", "0".repeat(64));
        payUpdateParams.put("refundedCents", 0L);
        payUpdateParams.put("state", "SUCCEEDED");
        payUpdateParams.put("providerTradeNo", "HC_TX_pay_hc_0001");
        payUpdateParams.put("providerClaimBidx", samplePayClaimBidx);
        payUpdateParams.put("wxOutTradeNo", "wx_out_pay_hc_0001");
        payUpdateParams.put("paidAt", cursorUtc);
        payUpdateParams.put("voucherDeadlineAt", null);
        payUpdateParams.put("verificationDeadlineAt", null);
        payUpdateParams.put("prepayRequestedAt", null);
        payUpdateParams.put("payerOpenIdEnc", null);
        payUpdateParams.put("payerOpenIdBidx", null);
        payUpdateParams.put("expectedVersion", 0L);
        sampleParams.put(payPrefix + "updatePaymentOrderOptimistic", payUpdateParams);
        sampleParams.put(payPrefix + "updatePaymentOrderOptimisticWithWxOutTradeNo", payUpdateParams);

        // PaymentVoucherMapper (13 非 INSERT 语句)
        sampleParams.put(vchPrefix + "selectById", Map.of("id", "vch_hc_0001"));
        sampleParams.put(vchPrefix + "selectByIdForUpdate", Map.of("id", "vch_hc_0001"));
        sampleParams.put(vchPrefix + "selectByIdAndMerchantId",
                Map.of("id", "vch_hc_0001", "merchantId", "mch_pay_01"));
        sampleParams.put(vchPrefix + "selectByIdAndOwnerId", Map.of("id", "vch_hc_0001", "ownerId", "usr_pay_01"));
        sampleParams.put(vchPrefix + "selectByPaymentId", Map.of("paymentId", "pay_hc_0001"));
        sampleParams.put(
                vchPrefix + "selectByMerchantFirstPage",
                Map.of("merchantId", "mch_pay_01", "state", "VERIFIED", "limit", 20));
        sampleParams.put(
                vchPrefix + "selectByMerchantAfterCursor",
                Map.of(
                        "merchantId", "mch_pay_01",
                        "state", "VERIFIED",
                        "cursorSubmittedAt", cursorUtc,
                        "cursorId", "vch_hc_0050",
                        "limit", 20));
        sampleParams.put(vchPrefix + "selectByBankReferenceBidx", Map.of("bankReferenceBidx", sampleVchBankRefBidx));
        Map<String, Object> vchUpdateParams = new LinkedHashMap<>();
        vchUpdateParams.put("id", "vch_hc_0001");
        vchUpdateParams.put("payerNoteEnc", "enc");
        vchUpdateParams.put("state", "VERIFIED");
        vchUpdateParams.put("reviewedBy", "fin_01");
        vchUpdateParams.put("bankReferenceEnc", "enc");
        vchUpdateParams.put("bankReferenceBidx", sampleVchBankRefBidx);
        vchUpdateParams.put("expectedVersion", 0L);
        sampleParams.put(vchPrefix + "updateVoucherOptimistic", vchUpdateParams);
        sampleParams.put(vchPrefix + "selectEvidenceIdsByVoucherId", Map.of("voucherId", "vch_hc_0001"));
        sampleParams.put(vchPrefix + "selectEvidenceIdsByVoucherIdForUpdate", Map.of("voucherId", "vch_hc_0001"));
        sampleParams.put(
                vchPrefix + "selectEvidencesByVoucherIds",
                Map.of("voucherIds", List.of("vch_hc_0001", "vch_hc_0002")));
        sampleParams.put(vchPrefix + "deleteEvidencesByVoucherId", Map.of("voucherId", "vch_hc_0001"));

        // RefundOrderMapper (16 非 INSERT 语句)
        sampleParams.put(refPrefix + "selectById", Map.of("id", "ref_hc_0001"));
        sampleParams.put(refPrefix + "selectByIdForUpdate", Map.of("id", "ref_hc_0001"));
        sampleParams.put(refPrefix + "selectByIdAndMerchantId",
                Map.of("id", "ref_hc_0001", "merchantId", "mch_pay_01"));
        sampleParams.put(refPrefix + "selectByIdAndOwnerId", Map.of("id", "ref_hc_0001", "ownerId", "usr_pay_01"));
        sampleParams.put(refPrefix + "selectByOrderId", Map.of("orderId", "ord_hc_0001"));
        sampleParams.put(
                refPrefix + "selectByPaymentIdAndState",
                Map.of("paymentId", "pay_hc_0001", "state", "EXECUTING"));
        sampleParams.put(refPrefix + "selectByWxOutRefundNo", Map.of("wxOutRefundNo", "wx_ref_hc_1"));
        sampleParams.put(refPrefix + "selectByProviderClaimBidx", Map.of("providerClaimBidx", sampleRefClaimBidx));
        sampleParams.put(
                refPrefix + "selectByMerchantFirstPage",
                Map.of("merchantId", "mch_pay_01", "state", "SUCCEEDED", "limit", 20));
        sampleParams.put(
                refPrefix + "selectByMerchantAfterCursor",
                Map.of(
                        "merchantId", "mch_pay_01",
                        "state", "SUCCEEDED",
                        "cursorCreatedAt", cursorUtc,
                        "cursorId", "ref_hc_0080",
                        "limit", 20));
        sampleParams.put(
                refPrefix + "selectByOwnerFirstPage",
                Map.of("ownerId", "usr_pay_01", "state", "SUCCEEDED", "limit", 20));
        sampleParams.put(
                refPrefix + "selectByOwnerAfterCursor",
                Map.of(
                        "ownerId", "usr_pay_01",
                        "state", "SUCCEEDED",
                        "cursorCreatedAt", cursorUtc,
                        "cursorId", "ref_hc_0080",
                        "limit", 20));
        sampleParams.put(
                refPrefix + "summarizeMerchantSucceededByWindow",
                Map.of("merchantId", "mch_pay_01", "state", "SUCCEEDED", "fromInclusive", fromUtc, "toExclusive",
                        toUtc));
        sampleParams.put(
                refPrefix + "summarizePlatformSucceededByWindow",
                Map.of("state", "SUCCEEDED", "fromInclusive", fromUtc, "toExclusive", toUtc));
        Map<String, Object> refUpdateParams = new LinkedHashMap<>();
        refUpdateParams.put("id", "ref_hc_0001");
        refUpdateParams.put("state", "EXECUTING");
        refUpdateParams.put("providerRefundNo", null);
        refUpdateParams.put("providerClaimBidx", null);
        refUpdateParams.put("wxOutRefundNo", "wx_ref_hc_1");
        refUpdateParams.put("confirmedAt", null);
        refUpdateParams.put("authorizedBy", "checker_01");
        refUpdateParams.put("authorizedAt", cursorUtc);
        refUpdateParams.put("providerRefundedAt", null);
        refUpdateParams.put("settlementChannel", "WECHAT");
        refUpdateParams.put("providerStatus", "EXECUTING");
        refUpdateParams.put("expectedVersion", 0L);
        sampleParams.put(refPrefix + "updateRefundOrderOptimistic", refUpdateParams);
        sampleParams.put(refPrefix + "updateRefundOrderOptimisticWithWxOutRefundNo", refUpdateParams);

        // UniqueClaimMapper (5 非 INSERT 语句)
        sampleParams.put(clmPrefix + "selectByPrimaryKey", Map.of("namespace", "hcScope_0", "claimKey", "hc_key_0001"));
        sampleParams.put(
                clmPrefix + "selectByPrimaryKeyForShare",
                Map.of("namespace", "hcScope_0", "claimKey", "hc_key_0001"));
        sampleParams.put(
                clmPrefix + "selectByPrimaryKeyForUpdate",
                Map.of("namespace", "hcScope_0", "claimKey", "hc_key_0001"));
        sampleParams.put(clmPrefix + "selectByOwner", Map.of("namespace", "hcScope_0", "ownerId", "owner_hc_0"));
        sampleParams.put(
                clmPrefix + "deleteByPrimaryKeyAndOwner",
                Map.of("namespace", "hcScope_0", "claimKey", "hc_key_0001", "ownerId", "owner_hc_0"));

        ExplainReport report = MyBatisExplainGate.verifyAll(sessionFactory, rawPool, sampleParams);
        assertEquals(49, report.statements().size(), "资金域全部 49 条非 INSERT 语句必须全量纳入 EXPLAIN 门禁");

        // 强制断言 7 日支付/退款看板与唯一占位列举命中覆盖索引（Using index，零回表）
        assertCoveringIndex(
                report, payPrefix + "summarizeMerchantSucceededByWindow", "ix_payment_order_merchant_state_paid");
        assertCoveringIndex(
                report, payPrefix + "summarizePlatformSucceededByWindow", "ix_payment_order_state_paid");
        assertCoveringIndex(
                report, refPrefix + "summarizeMerchantSucceededByWindow", "ix_refund_order_merchant_state_confirmed");
        assertCoveringIndex(
                report, refPrefix + "summarizePlatformSucceededByWindow", "ix_refund_order_state_confirmed");
        assertCoveringIndex(report, clmPrefix + "selectByOwner", "ix_unique_claim_owner");
    }

    private static void assertCoveringIndex(ExplainReport report, String statementId, String expectedKey) {
        StatementExplainResult result = report.requireStatement(statementId);
        assertEquals(1, result.tablePlans().size(), statementId + " 应只访问单表");
        TableAccessPlan plan = result.tablePlans().get(0);
        assertNotNull(plan.key(), statementId + " 未命中索引");
        assertEquals(expectedKey, plan.key(), statementId + " 未命中预期覆盖索引");
        assertTrue(plan.usingIndex(), statementId + " 必须命中覆盖索引（using_index=true，零回表）");
    }

    @FunctionalInterface
    private interface IntThrowingConsumer {
        void accept(int index) throws Exception;
    }
}
