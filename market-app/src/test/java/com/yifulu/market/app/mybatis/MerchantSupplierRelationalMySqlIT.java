package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.merchant.SqlCountingDataSource;
import com.yifulu.market.domain.merchant.adapter.repository.KeysetPage;
import com.yifulu.market.domain.merchant.adapter.repository.MerchantRelationalRepository;
import com.yifulu.market.domain.merchant.adapter.repository.PickupPointRelationalRepository;
import com.yifulu.market.domain.merchant.adapter.repository.StorefrontRelationalRepository;
import com.yifulu.market.domain.merchant.adapter.repository.SupplierRelationalRepository;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.crypto.FieldCryptoErrorCode;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisMerchantRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisPickupPointRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisStorefrontRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisSupplierRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.StorefrontMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;

/**
 * 业务域 #2（商家、店铺、自提点与代发供应商）关系型 MyBatis 仓储真实 MySQL 8.0.31 集成测试。
 *
 * <p>自动创建并在 {@code finally} 清理专属临时库 {@code yifulu_phase2_merchant_<uuid>_test}：
 * <ol>
 *   <li>Flyway V1–V4 建表与 {@link MyBatisConfigurationGuard#verify(SqlSessionFactory)} 装配守卫；</li>
 *   <li>四大聚合全字段往返（含中文满长度密文、跨行密文搬运 AAD 拒绝、双线程乐观锁并发冲突、
 *       {@code payeeRef} 盲索引占位防重、{@code merchant_category} 与 {@code supplier_member} 变更、
 *       跨商家隔离 {@code findByIdAndMerchantId}、{@code findActiveByApiKeyHash} 停用/吊销拒绝）；</li>
 *   <li>单商家 2,000 自提点（启用/停用混合）游标分页实测：逐页无漏无重、单次仅 1 条 SQL；</li>
 *   <li>{@link MyBatisExplainGate} 对全部 28 条 {@code merchant/} Mapper 语句执行真实 MySQL EXPLAIN 校验
 *       （0 条 {@code ALL}、0 条 {@code index}，全量命中预期索引）。</li>
 * </ol>
 */
class MerchantSupplierRelationalMySqlIT {
    private static final Pattern JDBC_BASE_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]*)(\\?.*)?$");
    private static final String TEMP_DB_PREFIX = "yifulu_phase2_merchant_";
    private static final String AES_KEY_1_HEX = "202122232425262728292a2b2c2d2e2f101112131415161718191a1b1c1d1e1f";
    private static final String AES_KEY_2_HEX = "e0d1c2b3a495867768594a3b2c1d0e0f1f2e3d4c5b6a798897a6b5c4d3e2f100";
    private static final String HMAC_KEY_HEX = "55aa55aa55aa55aa55aa55aa55aa55aaffeeddccbbaa99887766554433221100";
    private static final Instant BASE_TIME = Instant.parse("2026-12-06T08:30:15.123Z");

    @Test
    void merchantStorefrontPickupSupplierRoundTripPaginationAndExplainGateOnRealMysql() throws Exception {
        MysqlTarget target = resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = TEMP_DB_PREFIX + suffix + "_test";
        String tempJdbcUrl = target.prefixUrl() + tempDb + target.querySuffix();

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            recreateTempDatabase(admin, tempDb);
            try (HikariDataSource rawPool = createPool(tempJdbcUrl, target.user(), target.password())) {
                // 1) Flyway V1-V4 建表
                MigrateResult migrateResult = Flyway.configure()
                        .dataSource(rawPool)
                        .locations("classpath:db/migration-v2")
                        .load()
                        .migrate();
                assertEquals(5, migrateResult.migrationsExecuted);
                assertEquals("5", migrateResult.targetSchemaVersion);

                // 2) 初始化字段级加密器、独立盲索引器与受控 MyBatis SqlSessionFactory
                FieldCipher cipher = FieldCipher.fromKeyringSpec(
                        "k1:" + AES_KEY_1_HEX + ",k2:" + AES_KEY_2_HEX, "k2");
                BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
                var cryptoSupport = new FieldCryptoSupport(cipher, hasher);
                var countingDataSource = new SqlCountingDataSource(rawPool);
                SqlSessionFactory sessionFactory = MerchantMyBatisMappers
                        .buildGuardedSessionFactory(countingDataSource);
                MyBatisConfigurationGuard.verify(sessionFactory);

                MerchantRelationalRepository merchantRepo = new MyBatisMerchantRelationalRepository(sessionFactory,
                        cryptoSupport);
                StorefrontRelationalRepository storefrontRepo = new MyBatisStorefrontRelationalRepository(
                        sessionFactory, cryptoSupport);
                PickupPointRelationalRepository pickupRepo = new MyBatisPickupPointRelationalRepository(sessionFactory,
                        cryptoSupport);
                SupplierRelationalRepository supplierRepo = new MyBatisSupplierRelationalRepository(sessionFactory,
                        cryptoSupport);

                // 3) 预置用户主表记录（满足外键约束）与多状态商家基数数据
                seedUsers(rawPool, cryptoSupport, 50);

                // 4) 四大聚合全字段往返、中文满长密文、AAD 跨行攻击拦截、乐观锁并发、收款主体防重、隔离与鉴权
                verifyMerchantLifecycleCategoriesPayeeUniquenessAndConcurrency(rawPool, merchantRepo);
                verifyStorefrontLifecycleChineseMaxCipherAndAadTamper(rawPool, storefrontRepo);
                verifyPickupPointLifecycleCrossMerchantIsolationAndAadTamper(rawPool, pickupRepo);
                verifySupplierLifecycleMembersIsolationApiKeyAuthAndConcurrency(rawPool, supplierRepo);

                // 5) 2,000 自提点大规模游标分页实测（启用与停用混合，单次仅 1 条 SQL）
                verifyTwoThousandPickupPointsKeysetPagination(rawPool, countingDataSource, cryptoSupport, pickupRepo);

                // 6) 补充多状态商家与供应商基数并执行 ANALYZE TABLE，再跑全量 MyBatisExplainGate
                seedExtraCardinalityForExplain(merchantRepo, storefrontRepo, supplierRepo);
                analyzeMerchantDomainTables(rawPool);
                verifyFullExplainGate(sessionFactory, rawPool, cryptoSupport);
            } finally {
                dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private static void verifyMerchantLifecycleCategoriesPayeeUniquenessAndConcurrency(
            DataSource dataSource, MerchantRelationalRepository merchantRepo) throws Exception {
        String maxLegalName = repeatChinese("易富路商贸有限责任公司", 120);
        String maxQualification = repeatChinese("营业执照资质档案编号", 160);
        String maxPayeeRef = repeatChinese("宁波慈溪对公收款账户", 120);

        Merchant applied = new Merchant(
                "mer_001",
                0L,
                "u_001",
                maxLegalName,
                maxQualification,
                Set.of("CAT_ELEC", "CAT_HOME"),
                Map.of(),
                MerchantState.APPLIED.name(),
                "",
                "",
                false,
                SellerType.MERCHANT);
        merchantRepo.insert(applied);

        Merchant loadedApplied = merchantRepo.findById("mer_001").orElseThrow();
        assertEquals(maxLegalName, loadedApplied.legalName());
        assertEquals(maxQualification, loadedApplied.qualificationRef());
        assertEquals(Set.of("CAT_ELEC", "CAT_HOME"), loadedApplied.categories());
        assertEquals(MerchantState.APPLIED, loadedApplied.stateEnum());
        assertEquals("", loadedApplied.payeeRef());
        assertEquals("mer_001", merchantRepo.findByOwnerUserId("u_001").orElseThrow().id());

        // 审核通过：写入满长中文 payeeRef 并切换自营类型，建立收款主体盲索引唯一占位
        Merchant approved = loadedApplied.review(true, "资质审核通过", maxPayeeRef, SellerType.SELF_OPERATED);
        merchantRepo.updateWithOptimisticLock(approved, 0L);

        Merchant loadedApproved = merchantRepo.findByPayeeRef("  " + maxPayeeRef + "  ").orElseThrow();
        assertEquals("mer_001", loadedApproved.id());
        assertEquals(1L, loadedApproved.version());
        assertEquals(maxPayeeRef, loadedApproved.payeeRef());
        assertTrue(loadedApproved.selfOperated());
        assertEquals(SellerType.SELF_OPERATED, loadedApproved.sellerType());

        // 经营类目子表变更（先驳回再重提改变类目，验证旧类目清除、新类目落库）
        Merchant m2 = new Merchant(
                "mer_002",
                0L,
                "u_002",
                "慈溪厨电工厂",
                "QUAL-M002",
                Set.of("CAT_KITCHEN", "CAT_SMALL"),
                Map.of(),
                MerchantState.APPLIED.name(),
                "",
                "",
                false,
                SellerType.MERCHANT);
        merchantRepo.insert(m2);
        Merchant m2Rejected = m2.review(false, "补充经营许可", "", SellerType.MERCHANT);
        merchantRepo.updateWithOptimisticLock(m2Rejected, 0L);
        Merchant m2Resubmitted = m2Rejected.resubmit("QUAL-M002-V2", Set.of("CAT_APPLIANCE", "CAT_TOOLS"));
        merchantRepo.updateWithOptimisticLock(m2Resubmitted, 1L);

        Merchant m2Reloaded = merchantRepo.findById("mer_002").orElseThrow();
        assertEquals(2L, m2Reloaded.version());
        assertEquals("QUAL-M002-V2", m2Reloaded.qualificationRef());
        assertEquals(Set.of("CAT_APPLIANCE", "CAT_TOOLS"), m2Reloaded.categories());

        // 另一商家复用同一收款主体 payeeRef（大小写/空格差异归一化后）必须被 UNIQUE_CLAIM_CONFLICT 拦截并完整回滚
        Merchant m2DuplicatePayee = m2Reloaded.review(true, "尝试复用收款户", maxPayeeRef, SellerType.FACTORY);
        BusinessException dupPayeeEx = assertThrows(
                BusinessException.class,
                () -> merchantRepo.updateWithOptimisticLock(m2DuplicatePayee, 2L));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), dupPayeeEx.code());
        assertEquals(2L, merchantRepo.findById("mer_002").orElseThrow().version(), "冲突回滚后版本与状态必须保持原样");
        assertEquals(MerchantState.APPLIED, merchantRepo.findById("mer_002").orElseThrow().stateEnum());

        // 正常审核 m2 分配独立收款主体，随后用双线程并发抢占乐观锁更新（1 胜 1 败 VERSION_CONFLICT）
        Merchant m2Active = m2Reloaded.review(true, "独立收款户审核通过", "PAYEE-M002-UNIQUE", SellerType.FACTORY);
        merchantRepo.updateWithOptimisticLock(m2Active, 2L);
        assertConcurrentOptimisticLock(
                () -> merchantRepo.updateWithOptimisticLock(
                        m2Active.changeSellerType(SellerType.MERCHANT, "切换普通商家"), 3L),
                () -> merchantRepo.updateWithOptimisticLock(
                        m2Active.changeSellerType(SellerType.SELF_OPERATED, "切换自营"), 3L));

        // 双线程并发抢占同一个全新 payeeRef：仅 1 个商家成功，另 1 个必须抛 UNIQUE_CLAIM_CONFLICT
        Merchant m3 = new Merchant("mer_003", 0L, "u_003", "并发商家三", "QUAL-M003", Set.of("CAT_A"),
                Map.of(), MerchantState.APPLIED.name(), "", "", false, SellerType.MERCHANT);
        Merchant m4 = new Merchant("mer_004", 0L, "u_004", "并发商家四", "QUAL-M004", Set.of("CAT_A"),
                Map.of(), MerchantState.APPLIED.name(), "", "", false, SellerType.MERCHANT);
        merchantRepo.insert(m3);
        merchantRepo.insert(m4);
        assertConcurrentUniqueClaim(
                () -> merchantRepo.updateWithOptimisticLock(
                        m3.review(true, "并发审核三", "payee-race-999", SellerType.MERCHANT), 0L),
                () -> merchantRepo.updateWithOptimisticLock(
                        m4.review(true, "并发审核四", "  PAYEE-RACE-999  ", SellerType.MERCHANT), 0L));

        // 真实 MySQL 跨行密文搬运攻击：将 mer_001 的 legal_name_enc 挪给 mer_002，读取 mer_002 必须因 AAD 不匹配爆红
        String originalLegalNameEnc = readRawStringColumn(dataSource, "merchant", "id", "mer_002", "legal_name_enc");
        String stolenLegalNameEnc = readRawStringColumn(dataSource, "merchant", "id", "mer_001", "legal_name_enc");
        updateRawStringColumn(dataSource, "merchant", "id", "mer_002", "legal_name_enc", stolenLegalNameEnc);
        try {
            FieldCryptoException aadEx = assertThrows(
                    FieldCryptoException.class,
                    () -> merchantRepo.findById("mer_002"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, aadEx.errorCode());
        } finally {
            updateRawStringColumn(dataSource, "merchant", "id", "mer_002", "legal_name_enc", originalLegalNameEnc);
        }
        assertNotNull(merchantRepo.findById("mer_002").orElseThrow().legalName());
    }

    private static void verifyStorefrontLifecycleChineseMaxCipherAndAadTamper(
            DataSource dataSource, StorefrontRelationalRepository storefrontRepo) throws SQLException {
        String maxPickupAddress = repeatChinese("浙江省宁波市慈溪市易富路批发仓储中心三号门自提点", 300);
        String servicePhone = "400-888-6699转808";
        Storefront sf1 = new Storefront(
                "mer_001",
                0L,
                "u_001",
                "mer_001",
                "易富路自营官方旗舰仓",
                "logo/mer_001.png",
                "专注百货小家电清仓与源头直批",
                servicePhone,
                maxPickupAddress,
                BASE_TIME);
        storefrontRepo.upsertWithOptimisticLock(sf1, -1L);

        // 重复 expectedVersion = -1 创建必须报 VERSION_CONFLICT
        BusinessException dupCreate = assertThrows(
                BusinessException.class,
                () -> storefrontRepo.upsertWithOptimisticLock(sf1, -1L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), dupCreate.code());

        Storefront loaded = storefrontRepo.findByMerchantId("mer_001").orElseThrow();
        assertEquals(maxPickupAddress, loaded.pickupAddress());
        assertEquals(servicePhone, loaded.servicePhone());
        assertEquals(BASE_TIME, loaded.updatedAt());

        Storefront updated = loaded.update(
                "易富路自营旗舰仓升级版",
                "logo/mer_001_v2.png",
                "更新后的店铺介绍",
                "0574-63008899",
                "慈溪市新仓库一号楼",
                BASE_TIME.plusSeconds(60));
        storefrontRepo.upsertWithOptimisticLock(updated, 0L);

        // 陈旧版本号更新必须抛 VERSION_CONFLICT
        BusinessException staleEx = assertThrows(
                BusinessException.class,
                () -> storefrontRepo.upsertWithOptimisticLock(updated, 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), staleEx.code());

        Storefront reloaded = storefrontRepo.findByMerchantId("mer_001").orElseThrow();
        assertEquals(1L, reloaded.version());
        assertEquals("慈溪市新仓库一号楼", reloaded.pickupAddress());

        // 创建 mer_002 店铺并测试跨行密文搬运 AAD 拦截
        Storefront sf2 = new Storefront(
                "mer_002", 0L, "u_002", "mer_002", "慈溪工厂店", "", "", "13800002222", "慈溪观海卫工业区", BASE_TIME);
        storefrontRepo.upsertWithOptimisticLock(sf2, -1L);
        String originalAddrEnc = readRawStringColumn(
                dataSource, "storefront", "merchant_id", "mer_002", "pickup_address_enc");
        String stolenAddrEnc = readRawStringColumn(
                dataSource, "storefront", "merchant_id", "mer_001", "pickup_address_enc");
        updateRawStringColumn(dataSource, "storefront", "merchant_id", "mer_002", "pickup_address_enc", stolenAddrEnc);
        try {
            FieldCryptoException aadEx = assertThrows(
                    FieldCryptoException.class,
                    () -> storefrontRepo.findByMerchantId("mer_002"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, aadEx.errorCode());
        } finally {
            updateRawStringColumn(
                    dataSource, "storefront", "merchant_id", "mer_002", "pickup_address_enc", originalAddrEnc);
        }
    }

    private static void verifyPickupPointLifecycleCrossMerchantIsolationAndAadTamper(
            DataSource dataSource, PickupPointRelationalRepository pickupRepo) throws SQLException {
        String maxAddress = repeatChinese("浙江省慈溪市周巷镇家电产业园自提交付区", 300);
        PickupPoint p1 = new PickupPoint(
                "pp_m1_001",
                0L,
                "mer_001",
                "慈溪中心直营提货点",
                maxAddress,
                "13857401111",
                "每日 08:30-19:30",
                true,
                BASE_TIME);
        PickupPoint p2 = new PickupPoint(
                "pp_m2_001",
                0L,
                "mer_002",
                "工厂二号自提点",
                "浙江省余姚市阳明工业园88号",
                "13857402222",
                "周一至周六 09:00-18:00",
                true,
                BASE_TIME);
        pickupRepo.insert(p1);
        pickupRepo.insert(p2);

        // 全字段往返 + 跨商家隔离验证
        PickupPoint loadedP1 = pickupRepo.findByIdAndMerchantId("pp_m1_001", "mer_001").orElseThrow();
        assertEquals(maxAddress, loadedP1.address());
        assertEquals("13857401111", loadedP1.contactPhone());
        assertEquals(Optional.empty(), pickupRepo.findByIdAndMerchantId("pp_m1_001", "mer_002"),
                "跨商家按 findByIdAndMerchantId 查询必须显式返回 empty");

        // 跨商家篡改更新必须被 AND merchant_id = #{merchantId} 阻断并报 VERSION_CONFLICT
        PickupPoint forgedCrossMerchantUpdate = new PickupPoint(
                "pp_m1_001", 1L, "mer_002", "越权修改名", "越权地址", "13800009999", "", true, BASE_TIME.plusSeconds(30));
        BusinessException crossMerchantUpdate = assertThrows(
                BusinessException.class,
                () -> pickupRepo.updateWithOptimisticLock(forgedCrossMerchantUpdate, 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), crossMerchantUpdate.code());

        // 正常乐观锁更新与版本冲突
        PickupPoint p1Updated = loadedP1.update(
                "慈溪中心直营提货点(东门)", maxAddress, "13857401112", "08:00-20:00", true, BASE_TIME.plusSeconds(120));
        pickupRepo.updateWithOptimisticLock(p1Updated, 0L);
        BusinessException staleEx = assertThrows(
                BusinessException.class,
                () -> pickupRepo.updateWithOptimisticLock(p1Updated, 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), staleEx.code());

        // 跨行密文搬运 AAD 拦截
        String originalAddressEnc = readRawStringColumn(dataSource, "pickup_point", "id", "pp_m2_001", "address_enc");
        String stolenAddressEnc = readRawStringColumn(dataSource, "pickup_point", "id", "pp_m1_001", "address_enc");
        updateRawStringColumn(dataSource, "pickup_point", "id", "pp_m2_001", "address_enc", stolenAddressEnc);
        try {
            FieldCryptoException aadEx = assertThrows(
                    FieldCryptoException.class,
                    () -> pickupRepo.findById("pp_m2_001"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, aadEx.errorCode());
        } finally {
            updateRawStringColumn(dataSource, "pickup_point", "id", "pp_m2_001", "address_enc", originalAddressEnc);
        }
    }

    private static void verifySupplierLifecycleMembersIsolationApiKeyAuthAndConcurrency(
            DataSource dataSource, SupplierRelationalRepository supplierRepo) throws Exception {
        String maxContactName = repeatChinese("林工程调度负责人", 80);
        String maxNote = repeatChinese("支持次日达顺丰电子面单与售后代收核验备注", 500);
        String apiHash1 = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
        String apiHash2 = "09f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a";

        Supplier sup1 = new Supplier(
                "sup_m1_001",
                0L,
                "mer_001",
                "慈溪顺达电器代发仓",
                maxContactName,
                "13957401111",
                SupplierState.ACTIVE.name(),
                Set.of("u_010", "u_011"),
                apiHash1,
                "supk_a1b2c3",
                maxNote);
        Supplier sup2 = new Supplier(
                "sup_m2_001",
                0L,
                "mer_002",
                "余姚精密模具代发仓",
                "王主任",
                "13957402222",
                SupplierState.ACTIVE.name(),
                Set.of("u_010", "u_012"),
                apiHash2,
                "supk_09f8e7",
                "仅发物流大件");
        supplierRepo.insert(sup1);
        supplierRepo.insert(sup2);

        // 全字段往返 + 跨商家隔离
        Supplier loadedSup1 = supplierRepo.findByIdAndMerchantId("sup_m1_001", "mer_001").orElseThrow();
        assertEquals(maxContactName, loadedSup1.contactName());
        assertEquals(maxNote, loadedSup1.note());
        assertEquals(Set.of("u_010", "u_011"), loadedSup1.memberUserIds());
        assertEquals(apiHash1, loadedSup1.apiKeyHash());
        assertEquals(Optional.empty(), supplierRepo.findByIdAndMerchantId("sup_m1_001", "mer_002"),
                "跨商家按 findByIdAndMerchantId 查询供应商必须显式返回 empty");

        // API Key 唯一盲索引冲突验证（不同供应商不得绑定同一 API Key 哈希）
        Supplier dupKeySupplier = new Supplier(
                "sup_m1_dup", 0L, "mer_001", "重复密钥测试", "张工", "13900001234",
                SupplierState.ACTIVE.name(), Set.of(), apiHash1, "supk_dup", "");
        BusinessException dupKeyEx = assertThrows(BusinessException.class, () -> supplierRepo.insert(dupKeySupplier));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), dupKeyEx.code());

        // findActiveByApiKeyHash：ACTIVE 命中且含完整成员，错误哈希返回 empty
        Supplier authMatched = supplierRepo.findActiveByApiKeyHash(apiHash1).orElseThrow();
        assertEquals("sup_m1_001", authMatched.id());
        assertEquals(Set.of("u_010", "u_011"), authMatched.memberUserIds());
        assertEquals(Optional.empty(), supplierRepo.findActiveByApiKeyHash(apiHash1.substring(0, 63) + "f"));

        // 成员子表原子变更 + /api/me 归属启用供应商查询
        Supplier sup1MembersChanged = loadedSup1.withMembers(Set.of("u_011", "u_013"));
        supplierRepo.updateWithOptimisticLock(sup1MembersChanged, 0L);
        assertEquals(Set.of("u_011", "u_013"), supplierRepo.findById("sup_m1_001").orElseThrow().memberUserIds());
        assertEquals(List.of("sup_m2_001"),
                supplierRepo.listActiveByMemberUserId("u_010").stream().map(Supplier::id).toList());
        assertEquals(List.of("sup_m1_001"),
                supplierRepo.listActiveByMemberUserId("u_013").stream().map(Supplier::id).toList());

        // 停用供应商：findActiveByApiKeyHash 与 listActiveByMemberUserId 均必须拒绝返回
        Supplier sup1Disabled = sup1MembersChanged.changeState(SupplierState.DISABLED, "季节性停产");
        supplierRepo.updateWithOptimisticLock(sup1Disabled, 1L);
        assertEquals(Optional.empty(), supplierRepo.findActiveByApiKeyHash(apiHash1),
                "DISABLED 供应商不得通过 findActiveByApiKeyHash 鉴权");
        assertTrue(supplierRepo.listActiveByMemberUserId("u_013").isEmpty(),
                "DISABLED 供应商不得出现在 listActiveByMemberUserId 结果中");

        // 恢复 ACTIVE 后吊销 API Key：findActiveByApiKeyHash 必须拒绝返回
        Supplier sup1Restored = sup1Disabled.changeState(SupplierState.ACTIVE, "恢复代发");
        supplierRepo.updateWithOptimisticLock(sup1Restored, 2L);
        assertTrue(supplierRepo.findActiveByApiKeyHash(apiHash1).isPresent());
        Supplier sup1Revoked = sup1Restored.revokeApiKey();
        supplierRepo.updateWithOptimisticLock(sup1Revoked, 3L);
        assertEquals(Optional.empty(), supplierRepo.findActiveByApiKeyHash(apiHash1),
                "已吊销 API Key 后必须拒绝返回");

        // 双线程并发乐观锁冲突验证
        Supplier sup1Latest = supplierRepo.findById("sup_m1_001").orElseThrow();
        assertConcurrentOptimisticLock(
                () -> supplierRepo.updateWithOptimisticLock(
                        sup1Latest.update("并发名称A", "联系人A", "13911110001", "备注A"), sup1Latest.version()),
                () -> supplierRepo.updateWithOptimisticLock(
                        sup1Latest.update("并发名称B", "联系人B", "13911110002", "备注B"), sup1Latest.version()));

        // 跨行密文搬运 AAD 拦截（把 sup_m2_001 的 contact_phone_enc 复制给 sup_m1_001）
        String originalPhoneEnc = readRawStringColumn(
                dataSource, "supplier", "id", "sup_m1_001", "contact_phone_enc");
        String stolenPhoneEnc = readRawStringColumn(
                dataSource, "supplier", "id", "sup_m2_001", "contact_phone_enc");
        updateRawStringColumn(dataSource, "supplier", "id", "sup_m1_001", "contact_phone_enc", stolenPhoneEnc);
        try {
            FieldCryptoException aadEx = assertThrows(
                    FieldCryptoException.class,
                    () -> supplierRepo.findById("sup_m1_001"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, aadEx.errorCode());
        } finally {
            updateRawStringColumn(dataSource, "supplier", "id", "sup_m1_001", "contact_phone_enc", originalPhoneEnc);
        }
    }

    private static void verifyTwoThousandPickupPointsKeysetPagination(
            DataSource rawPool,
            SqlCountingDataSource countingDataSource,
            FieldCryptoSupport cryptoSupport,
            PickupPointRelationalRepository pickupRepo) throws SQLException {
        String megaMerchantId = "mer_001";
        int batchTotal = 2_000;
        int newlySeededEnabled = 0;
        LocalDateTime nowUtc = LocalDateTime.ofInstant(BASE_TIME, ZoneOffset.UTC);
        Timestamp tsNow = Timestamp.valueOf(nowUtc);

        // 批量写入 2,000 个自提点（启用 1,400 个 + 停用 600 个混合，真实 AES-GCM + AAD 密文）
        try (Connection conn = rawPool.getConnection()) {
            conn.setAutoCommit(false);
            try (PreparedStatement ps = conn.prepareStatement("""
                    INSERT INTO pickup_point (
                        id, version, merchant_id, name, address_enc, contact_phone_enc,
                        business_hours, enabled, updated_at
                    ) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?)
                    """)) {
                for (int idx = 1; idx <= batchTotal; idx++) {
                    String id = String.format(Locale.ROOT, "pp_mega_%04d", idx);
                    boolean enabled = (idx % 10) < 7; // 70% 启用（1,400），30% 停用（600）
                    if (enabled) {
                        newlySeededEnabled++;
                    }
                    ps.setString(1, id);
                    ps.setString(2, megaMerchantId);
                    ps.setString(3, "直营自提点_" + idx);
                    ps.setString(4, cryptoSupport.encryptField("pickup_point", id, "address_enc", "慈溪门店路" + idx + "号"));
                    ps.setString(5, cryptoSupport.encryptField(
                            "pickup_point", id, "contact_phone_enc", String.format(Locale.ROOT, "137%08d", idx)));
                    ps.setString(6, "08:30-19:00");
                    ps.setInt(7, enabled ? 1 : 0);
                    ps.setTimestamp(8, tsNow);
                    ps.addBatch();
                    if (idx % 500 == 0) {
                        ps.executeBatch();
                    }
                }
                ps.executeBatch();
            }
            conn.commit();
        }
        assertEquals(1_400, newlySeededEnabled);

        // 校验覆盖索引计数：前面已插入 1 个启用自提点 pp_m1_001 + 本批 1,400 个 = 1,401
        countingDataSource.resetCount();
        long totalEnabled = pickupRepo.countEnabledByMerchant(megaMerchantId);
        assertEquals(1_401L, totalEnabled);
        assertEquals(1, countingDataSource.executedSqlCount(), "countEnabledByMerchant 必须仅执行 1 条覆盖索引 SQL");

        // 连续游标翻页（每页 20 条）：断言每页严格 1 条 SQL、无漏行、无重行、全为启用且归属 megaMerchantId
        Set<String> seenIds = new LinkedHashSet<>();
        String cursor = null;
        String previousId = "";
        int pageCount = 0;
        while (true) {
            countingDataSource.resetCount();
            KeysetPage<PickupPoint> page = pickupRepo.listEnabledByMerchantKeyset(megaMerchantId, cursor, 20);
            assertEquals(1, countingDataSource.executedSqlCount(),
                    "listEnabledByMerchantKeyset 第 " + (pageCount + 1) + " 页必须严格只执行 1 条 SQL");
            pageCount++;
            assertTrue(page.items().size() <= 20);
            for (PickupPoint item : page.items()) {
                assertEquals(megaMerchantId, item.merchantId(), "不得混入其他商家的自提点");
                assertTrue(item.enabled(), "停用自提点不得出现在公开游标分页结果中");
                assertTrue(item.id().compareTo(previousId) > 0, "游标分页必须严格按 id 升序");
                assertTrue(seenIds.add(item.id()), "游标分页不得出现重复自提点: " + item.id());
                previousId = item.id();
            }
            if (!page.hasMore()) {
                assertNull(page.nextCursorId());
                break;
            }
            assertEquals(20, page.items().size());
            cursor = page.nextCursorId();
            assertNotNull(cursor);
        }

        assertEquals(1_401, seenIds.size(), "全部 1,401 个启用自提点必须完整遍历，零漏行零重行");
        assertEquals(71, pageCount, "1,401 条按每页 20 条应精确翻页 71 次");
    }

    private static void seedExtraCardinalityForExplain(
            MerchantRelationalRepository merchantRepo,
            StorefrontRelationalRepository storefrontRepo,
            SupplierRelationalRepository supplierRepo) {
        // 写入覆盖 4 种状态的商家基数，确保 MySQL 8.0 优化器在 EXPLAIN 时稳定走索引而非小表全扫
        MerchantState[] states = MerchantState.values();
        for (int idx = 5; idx <= 44; idx++) {
            String mid = String.format(Locale.ROOT, "mer_%03d", idx);
            String uid = String.format(Locale.ROOT, "u_%03d", idx);
            MerchantState state = states[idx % states.length];
            String payee = state.reservesPayeeRef() ? "PAYEE-SEED-" + mid : "";
            SellerType sellerType = state == MerchantState.ACTIVE ? SellerType.MERCHANT : SellerType.MERCHANT;
            Merchant m = new Merchant(
                    mid,
                    0L,
                    uid,
                    "基数测试商家_" + idx,
                    "QUAL-SEED-" + mid,
                    Set.of("CAT_ELEC", "CAT_HOME"),
                    Map.of(),
                    state.name(),
                    state == MerchantState.APPLIED ? "" : "初始化状态",
                    payee,
                    false,
                    sellerType);
            merchantRepo.insert(m);
            if (idx <= 20) {
                storefrontRepo.upsertWithOptimisticLock(new Storefront(
                        mid, 0L, uid, mid, "基数店铺_" + idx, "", "介绍", "1380000" + String.format("%04d", idx),
                        "慈溪基数地址" + idx, BASE_TIME), -1L);
            }
            if (idx <= 30) {
                SupplierState supState = idx % 3 == 0 ? SupplierState.DISABLED : SupplierState.ACTIVE;
                String supId = String.format(Locale.ROOT, "sup_seed_%03d", idx);
                String hash = String.format(Locale.ROOT, "%064x", idx + 100);
                supplierRepo.insert(new Supplier(
                        supId,
                        0L,
                        idx % 2 == 0 ? "mer_001" : mid,
                        "基数供应商_" + idx,
                        "联系人_" + idx,
                        "1390000" + String.format("%04d", idx),
                        supState.name(),
                        Set.of(uid),
                        hash,
                        "supk_seed",
                        "基数备注_" + idx));
            }
        }

        // 同步验证 MerchantRelationalRepository.listByState 游标分页无漏无重
        Set<String> seenActive = new LinkedHashSet<>();
        String cursor = null;
        while (true) {
            KeysetPage<Merchant> page = merchantRepo.listByState(MerchantState.ACTIVE, cursor, 5);
            for (Merchant m : page.items()) {
                assertEquals(MerchantState.ACTIVE, m.stateEnum());
                assertFalse(m.categories().isEmpty());
                assertTrue(seenActive.add(m.id()));
            }
            if (!page.hasMore()) {
                break;
            }
            cursor = page.nextCursorId();
        }
        assertTrue(seenActive.contains("mer_001"));
        assertTrue(seenActive.size() >= 12);

        // 同步验证 SupplierRelationalRepository.listByMerchant（指定状态与全状态）
        List<Supplier> activeMerchant1Suppliers = supplierRepo.listByMerchant("mer_001", "ACTIVE", 50);
        assertFalse(activeMerchant1Suppliers.isEmpty());
        assertTrue(activeMerchant1Suppliers.stream().allMatch(Supplier::active));
        List<Supplier> allMerchant1Suppliers = supplierRepo.listByMerchant("mer_001", null, 50);
        assertTrue(allMerchant1Suppliers.size() > activeMerchant1Suppliers.size());
    }

    private static void verifyFullExplainGate(
            SqlSessionFactory sessionFactory, DataSource dataSource, FieldCryptoSupport cryptoSupport) {
        LocalDateTime nowUtc = LocalDateTime.ofInstant(BASE_TIME, ZoneOffset.UTC);
        String merchantPrefix = MerchantMapper.class.getName() + ".";
        String storefrontPrefix = StorefrontMapper.class.getName() + ".";
        String pickupPrefix = PickupPointMapper.class.getName() + ".";
        String supplierPrefix = SupplierMapper.class.getName() + ".";

        String seedPayeeBidx = cryptoSupport.blindIndex(BlindIndexScope.PAYEE_REF, "PAYEE-M002-UNIQUE");
        String seedApiKeyBidx = cryptoSupport.blindIndex(
                BlindIndexScope.API_KEY_HASH,
                "09f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a");

        Map<String, Object> sampleParams = new LinkedHashMap<>();
        // MerchantMapper (11 non-INSERT statements)
        sampleParams.put(merchantPrefix + "selectById", Map.of("id", "mer_001"));
        sampleParams.put(merchantPrefix + "selectByOwnerId", Map.of("ownerId", "u_001"));
        sampleParams.put(merchantPrefix + "selectByPayeeRefBidx", Map.of("payeeRefBidx", seedPayeeBidx));
        sampleParams.put(merchantPrefix + "selectByStateKeyset",
                Map.of("state", MerchantState.ACTIVE.name(), "afterId", "mer_001", "limit", 20));
        sampleParams.put(merchantPrefix + "updateMerchantOptimistic", Map.of(
                "id", "mer_001", "legalNameEnc", "enc", "qualificationRefEnc", "enc",
                "state", MerchantState.ACTIVE.name(), "reason", "ok",
                "payeeRefEnc", "enc", "payeeRefBidx", seedPayeeBidx,
                "sellerType", SellerType.SELF_OPERATED.name(), "expectedVersion", 1L));
        sampleParams.put(merchantPrefix + "selectCategoriesByMerchantId", Map.of("merchantId", "mer_001"));
        sampleParams.put(merchantPrefix + "selectCategoriesByMerchantIds",
                Map.of("merchantIds", List.of("mer_001", "mer_002")));
        sampleParams.put(merchantPrefix + "deleteCategoriesByMerchantId", Map.of("merchantId", "mer_001"));
        sampleParams.put(merchantPrefix + "selectUniqueClaimOwner",
                Map.of("namespace", "merchantPayee", "claimKey", seedPayeeBidx));
        sampleParams.put(merchantPrefix + "selectUniqueClaimKeysByOwner",
                Map.of("namespace", "merchantPayee", "ownerId", "mer_002"));
        sampleParams.put(merchantPrefix + "deleteUniqueClaimByKeyAndOwner",
                Map.of("namespace", "merchantPayee", "claimKey", seedPayeeBidx, "ownerId", "mer_002"));

        // StorefrontMapper (2 non-INSERT statements)
        sampleParams.put(storefrontPrefix + "selectByMerchantId", Map.of("merchantId", "mer_001"));
        sampleParams.put(storefrontPrefix + "updateStorefrontOptimistic", Map.of(
                "merchantId", "mer_001", "shopName", "shop", "logoRef", "", "intro", "",
                "servicePhoneEnc", "enc", "pickupAddressEnc", "enc", "updatedAt", nowUtc, "expectedVersion", 1L));

        // PickupPointMapper (5 non-INSERT statements)
        sampleParams.put(pickupPrefix + "selectById", Map.of("id", "pp_m1_001"));
        sampleParams.put(pickupPrefix + "selectByIdAndMerchantId",
                Map.of("id", "pp_m1_001", "merchantId", "mer_001"));
        sampleParams.put(pickupPrefix + "selectEnabledByMerchantKeyset",
                Map.of("merchantId", "mer_001", "afterId", "pp_mega_0100", "limit", 20));
        sampleParams.put(pickupPrefix + "countEnabledByMerchant", Map.of("merchantId", "mer_001"));
        sampleParams.put(pickupPrefix + "updatePickupPointOptimistic", Map.of(
                "id", "pp_m1_001", "merchantId", "mer_001", "name", "n", "addressEnc", "enc",
                "contactPhoneEnc", "enc", "businessHours", "", "enabled", true,
                "updatedAt", nowUtc, "expectedVersion", 1L));

        // SupplierMapper (10 non-INSERT statements)
        sampleParams.put(supplierPrefix + "selectById", Map.of("id", "sup_m1_001"));
        sampleParams.put(supplierPrefix + "selectByIdAndMerchantId",
                Map.of("id", "sup_m1_001", "merchantId", "mer_001"));
        sampleParams.put(supplierPrefix + "selectActiveByApiKeyHashBidx",
                Map.of("apiKeyHashBidx", seedApiKeyBidx));
        sampleParams.put(supplierPrefix + "selectByMerchantAndState",
                Map.of("merchantId", "mer_001", "state", SupplierState.ACTIVE.name(), "limit", 20));
        sampleParams.put(supplierPrefix + "selectByMerchantAllStates",
                Map.of("merchantId", "mer_001", "limit", 20));
        sampleParams.put(supplierPrefix + "selectActiveByMemberUserId", Map.of("userId", "u_010"));
        sampleParams.put(supplierPrefix + "selectMemberUserIdsBySupplierId", Map.of("supplierId", "sup_m1_001"));
        sampleParams.put(supplierPrefix + "selectMembersBySupplierIds",
                Map.of("supplierIds", List.of("sup_m1_001", "sup_m2_001")));
        sampleParams.put(supplierPrefix + "updateSupplierOptimistic", Map.ofEntries(
                Map.entry("id", "sup_m1_001"),
                Map.entry("merchantId", "mer_001"),
                Map.entry("name", "n"),
                Map.entry("contactNameEnc", "enc"),
                Map.entry("contactPhoneEnc", "enc"),
                Map.entry("state", SupplierState.ACTIVE.name()),
                Map.entry("apiKeyHashEnc", "enc"),
                Map.entry("apiKeyHashBidx", seedApiKeyBidx),
                Map.entry("apiKeyPrefix", "supk_"),
                Map.entry("noteEnc", "enc"),
                Map.entry("expectedVersion", 4L)));
        sampleParams.put(supplierPrefix + "deleteMembersBySupplierId", Map.of("supplierId", "sup_m1_001"));

        MyBatisExplainGate.ExplainReport report = MyBatisExplainGate.verifyAll(
                sessionFactory, dataSource, sampleParams);
        assertEquals(28, report.statements().size(), "全部 28 条 merchant/ 非 INSERT 语句必须逐一通过 EXPLAIN 门禁");

        // 精确断言核心业务索引命中
        assertEquals("ix_merchant_owner_state",
                report.requireStatement(merchantPrefix + "selectByOwnerId").tablePlans().get(0).key());
        assertEquals("ix_merchant_payee_bidx",
                report.requireStatement(merchantPrefix + "selectByPayeeRefBidx").tablePlans().get(0).key());
        var claimKeysByOwnerPlan = report
                .requireStatement(merchantPrefix + "selectUniqueClaimKeysByOwner")
                .tablePlans()
                .get(0);
        assertEquals("ix_unique_claim_owner", claimKeysByOwnerPlan.key());
        assertTrue(claimKeysByOwnerPlan.usingIndex(), "按 owner 反查唯一占位键必须命中覆盖索引");
        assertEquals("PRIMARY",
                report.requireStatement(merchantPrefix + "deleteUniqueClaimByKeyAndOwner").tablePlans().get(0).key());
        assertEquals("ix_pickup_point_merchant_enabled",
                report.requireStatement(pickupPrefix + "selectEnabledByMerchantKeyset").tablePlans().get(0).key());
        var pickupCountPlan = report.requireStatement(pickupPrefix + "countEnabledByMerchant").tablePlans().get(0);
        assertEquals("ix_pickup_point_merchant_enabled", pickupCountPlan.key());
        assertTrue(pickupCountPlan.usingIndex(), "自提点计数必须命中覆盖索引 (Using index)");
        assertEquals("uk_supplier_api_key_bidx",
                report.requireStatement(supplierPrefix + "selectActiveByApiKeyHashBidx").tablePlans().get(0).key());
        assertEquals("ix_supplier_merchant_state",
                report.requireStatement(supplierPrefix + "selectByMerchantAndState").tablePlans().get(0).key());
        var activeByMemberPlans = report.requireStatement(supplierPrefix + "selectActiveByMemberUserId").tablePlans();
        assertEquals(2, activeByMemberPlans.size());
        assertEquals("ix_supplier_member_user", activeByMemberPlans.get(0).key());
        assertEquals("PRIMARY", activeByMemberPlans.get(1).key());
    }

    private static void assertConcurrentOptimisticLock(Runnable taskA, Runnable taskB) throws Exception {
        assertConcurrentOneSuccessOneError(taskA, taskB, CommonErrorCode.VERSION_CONFLICT);
    }

    private static void assertConcurrentUniqueClaim(Runnable taskA, Runnable taskB) throws Exception {
        assertConcurrentOneSuccessOneError(taskA, taskB, CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
    }

    private static void assertConcurrentOneSuccessOneError(
            Runnable taskA, Runnable taskB, CommonErrorCode expectedFailureCode) throws Exception {
        var barrier = new CyclicBarrier(2);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Callable<String> runnerA = () -> executeAtBarrier(barrier, taskA);
            Callable<String> runnerB = () -> executeAtBarrier(barrier, taskB);
            Future<String> fA = executor.submit(runnerA);
            Future<String> fB = executor.submit(runnerB);
            List<String> outcomes = new ArrayList<>(List.of(fA.get(), fB.get()));
            long successCount = outcomes.stream().filter("OK"::equals).count();
            long expectedFailCount = outcomes.stream().filter(expectedFailureCode.code()::equals).count();
            assertEquals(1L, successCount, "并发争抢必须恰好有 1 个线程成功，实际结果: " + outcomes);
            assertEquals(1L, expectedFailCount,
                    "并发争抢失败方必须返回 " + expectedFailureCode.code() + "，实际结果: " + outcomes);
        } finally {
            executor.shutdownNow();
        }
    }

    private static String executeAtBarrier(CyclicBarrier barrier, Runnable action) {
        try {
            barrier.await();
            action.run();
            return "OK";
        } catch (BusinessException ex) {
            return ex.code();
        } catch (Exception ex) {
            throw new IllegalStateException("并发测试线程意外失败", ex);
        }
    }

    private static void seedUsers(DataSource dataSource, FieldCryptoSupport crypto, int count) throws SQLException {
        Timestamp tsNow = Timestamp.valueOf(LocalDateTime.ofInstant(BASE_TIME, ZoneOffset.UTC));
        try (Connection conn = dataSource.getConnection();
                PreparedStatement ps = conn.prepareStatement(
                        """
                                INSERT INTO user_account (id, version, login_enc, login_bidx, password_hash, enabled, created_at, updated_at)
                                VALUES (?, 0, ?, ?, 'pbkdf2-sha256$210000$salt$hash', 1, ?, ?)
                                """)) {
            for (int idx = 1; idx <= count; idx++) {
                String uid = String.format(Locale.ROOT, "u_%03d", idx);
                var enc = crypto.encryptWithBlindIndex(
                        "user_account", uid, "login_enc", BlindIndexScope.LOGIN, "mch_user_" + idx + "@yifulu.cn");
                ps.setString(1, uid);
                ps.setString(2, enc.ciphertext());
                ps.setString(3, enc.blindIndex());
                ps.setTimestamp(4, tsNow);
                ps.setTimestamp(5, tsNow);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private static void analyzeMerchantDomainTables(DataSource dataSource) throws SQLException {
        List<String> tables = List.of(
                "merchant", "merchant_category", "unique_claim", "storefront",
                "pickup_point", "supplier", "supplier_member");
        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            for (String table : tables) {
                stmt.execute("ANALYZE TABLE " + table);
            }
        }
    }

    private static String readRawStringColumn(
            DataSource dataSource, String table, String pkColumn, String pkValue, String targetColumn)
            throws SQLException {
        String sql = "SELECT " + targetColumn + " FROM " + table + " WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, pkValue);
            try (var rs = ps.executeQuery()) {
                assertTrue(rs.next(), "未找到预期记录: " + table + "." + pkValue);
                return rs.getString(1);
            }
        }
    }

    private static void updateRawStringColumn(
            DataSource dataSource, String table, String pkColumn, String pkValue, String targetColumn, String value)
            throws SQLException {
        String sql = "UPDATE " + table + " SET " + targetColumn + " = ? WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, value);
            ps.setString(2, pkValue);
            assertEquals(1, ps.executeUpdate());
        }
    }

    private static String repeatChinese(String unit, int targetChars) {
        var builder = new StringBuilder(targetChars);
        while (builder.length() < targetChars) {
            builder.append(unit);
        }
        return builder.substring(0, targetChars);
    }

    private record MysqlTarget(
            String adminJdbcUrl, String prefixUrl, String querySuffix, String user, String password) {}

    private static MysqlTarget resolveMysqlTarget() {
        String rawUrl = System.getenv("MYSQL_TEST_URL");
        if (rawUrl == null || rawUrl.isBlank()) {
            rawUrl = "jdbc:mysql://127.0.0.1:3306/?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC";
        }
        Matcher matcher = JDBC_BASE_PATTERN.matcher(rawUrl);
        assertTrue(matcher.matches(), "非法 MySQL JDBC URL: " + rawUrl);
        String prefix = matcher.group(1);
        String querySuffix = matcher.group(3) == null
                ? "?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
                : matcher.group(3);
        String user = System.getenv("MYSQL_TEST_USER");
        if (user == null || user.isBlank()) {
            user = "root";
        }
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        if (password == null) {
            password = System.getenv("MYSQL_PWD");
        }
        if (password == null) {
            throw new IllegalStateException("请通过环境变量 MYSQL_TEST_PASSWORD 或 MYSQL_PWD 传入本机 MySQL 密码");
        }
        return new MysqlTarget(prefix + querySuffix, prefix, querySuffix, user, password);
    }

    private static HikariDataSource createPool(String jdbcUrl, String user, String password) {
        var config = new HikariConfig();
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(6);
        config.setMinimumIdle(1);
        return new HikariDataSource(config);
    }

    private static void recreateTempDatabase(Connection admin, String dbName) throws SQLException {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            throw new IllegalArgumentException("拒绝操作非专属临时测试库: " + dbName);
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            stmt.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    private static void dropTempDatabaseQuietly(Connection admin, String dbName) {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            return;
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (SQLException ignored) {
        }
    }
}
