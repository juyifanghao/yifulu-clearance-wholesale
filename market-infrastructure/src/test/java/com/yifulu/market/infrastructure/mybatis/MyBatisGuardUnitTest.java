package com.yifulu.market.infrastructure.mybatis;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.crypto.FieldCryptoErrorCode;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.mybatis.catalog.query.CatalogQueryMapper;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderMapper;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderRow;
import com.yifulu.market.infrastructure.mybatis.tx.MyBatisMapperRegistry;
import com.yifulu.market.infrastructure.mybatis.tx.RelationalBatchMapper;
import java.lang.reflect.Method;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Proxy;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import javax.sql.DataSource;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.mapping.ResultMap;
import org.apache.ibatis.plugin.Interceptor;
import org.apache.ibatis.plugin.Invocation;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.LocalCacheScope;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;

/** MyBatis 安全配置守卫、显式字段加解密支撑与 EXPLAIN JSON 解析单元测试。 */
class MyBatisGuardUnitTest {
    private static final String AES_KEY_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String HMAC_KEY_HEX = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";

    @Test
    void configurationGuardEnforcesDefaultsAndBlocksForbiddenOrUnknownPlugins() {
        Configuration cleanConfig = new Configuration();
        MyBatisConfigurationGuard.enforceDefaults(cleanConfig);
        assertEquals(LocalCacheScope.STATEMENT, cleanConfig.getLocalCacheScope());
        assertDoesNotThrow(() -> MyBatisConfigurationGuard.verify(cleanConfig));

        // 禁止开启二级缓存
        Configuration cachedConfig = new Configuration();
        MyBatisConfigurationGuard.enforceDefaults(cachedConfig);
        cachedConfig.setCacheEnabled(true);
        MyBatisGuardException cacheEx = assertThrows(
                MyBatisGuardException.class,
                () -> MyBatisConfigurationGuard.verify(cachedConfig));
        assertTrue(cacheEx.getMessage().contains("cacheEnabled"));

        // 必须将一级缓存锁死为 STATEMENT，拒绝默认或显式 LocalCacheScope.SESSION
        Configuration rawSessionDefaultConfig = new Configuration();
        rawSessionDefaultConfig.setCacheEnabled(false);
        rawSessionDefaultConfig.setMapUnderscoreToCamelCase(true);
        assertEquals(LocalCacheScope.SESSION, rawSessionDefaultConfig.getLocalCacheScope());
        MyBatisGuardException rawLocalCacheEx = assertThrows(
                MyBatisGuardException.class,
                () -> MyBatisConfigurationGuard.verify(rawSessionDefaultConfig));
        assertTrue(rawLocalCacheEx.getMessage().contains("localCacheScope"));

        Configuration sessionCacheConfig = new Configuration();
        MyBatisConfigurationGuard.enforceDefaults(sessionCacheConfig);
        sessionCacheConfig.setLocalCacheScope(LocalCacheScope.SESSION);
        MyBatisGuardException localCacheEx = assertThrows(
                MyBatisGuardException.class,
                () -> MyBatisConfigurationGuard.verify(sessionCacheConfig));
        assertTrue(localCacheEx.getMessage().contains("localCacheScope"));

        // 必须开启下划线转驼峰
        Configuration noCamelConfig = new Configuration();
        MyBatisConfigurationGuard.enforceDefaults(noCamelConfig);
        noCamelConfig.setMapUnderscoreToCamelCase(false);
        MyBatisGuardException camelEx = assertThrows(
                MyBatisGuardException.class,
                () -> MyBatisConfigurationGuard.verify(noCamelConfig));
        assertTrue(camelEx.getMessage().contains("mapUnderscoreToCamelCase"));

        // 黑名单隐式插件（即使强行放入白名单也必须被拦截）
        List<Interceptor> forbiddenPlugins = List.of(
                new FakeTenantLineInterceptor(),
                new FakeLogicDeleteInterceptor(),
                new FakePaginationInnerInterceptor(),
                new FakePageHelperInterceptor(),
                new FakeMybatisPlusInterceptor());
        for (Interceptor forbidden : forbiddenPlugins) {
            Configuration pluginConfig = new Configuration();
            MyBatisConfigurationGuard.enforceDefaults(pluginConfig);
            pluginConfig.addInterceptor(forbidden);
            MyBatisGuardException ex = assertThrows(
                    MyBatisGuardException.class,
                    () -> MyBatisConfigurationGuard.verify(pluginConfig, Set.of(forbidden.getClass())));
            assertTrue(ex.getMessage().contains("禁止挂载黑名单隐式插件"), ex.getMessage());
        }

        // 未登记在白名单的自定义拦截器必须拦截；显式登记的非黑名单观察拦截器放行
        Configuration customConfig = new Configuration();
        MyBatisConfigurationGuard.enforceDefaults(customConfig);
        customConfig.addInterceptor(new AllowlistedDiagnosticInterceptor());
        assertThrows(MyBatisGuardException.class, () -> MyBatisConfigurationGuard.verify(customConfig));
        assertDoesNotThrow(() -> MyBatisConfigurationGuard.verify(
                customConfig, Set.of(AllowlistedDiagnosticInterceptor.class)));
    }

    @Test
    void fieldCryptoSupportBindsExplicitPrimaryKeyAad() {
        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + AES_KEY_HEX, "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
        var support = new FieldCryptoSupport(cipher, hasher);

        FieldCryptoSupport.EncryptedField encrypted = support.encryptWithBlindIndex(
                "trade_order", "ord_1001", "phone_enc", BlindIndexScope.PHONE, "139-0000-1111");
        assertEquals("139-0000-1111",
                support.decryptField("trade_order", "ord_1001", "phone_enc", encrypted.ciphertext()));
        assertEquals(support.blindIndex(BlindIndexScope.PHONE, "13900001111"), encrypted.blindIndex());

        FieldCryptoException mismatch = assertThrows(
                FieldCryptoException.class,
                () -> support.decryptField("trade_order", "ord_1002", "phone_enc", encrypted.ciphertext()));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, mismatch.errorCode());
    }

    @Test
    void explainJsonParserExtractsNestedLoopTables() {
        String sampleExplainJson = """
                {
                  "query_block": {
                    "select_id": 1,
                    "ordering_operation": {
                      "using_filesort": false,
                      "nested_loop": [
                        {
                          "table": {
                            "table_name": "rb",
                            "access_type": "ref",
                            "key": "ix_role_binding_user_enabled_scope",
                            "rows_examined_per_scan": 2,
                            "using_index": true
                          }
                        },
                        {
                          "table": {
                            "table_name": "rd",
                            "access_type": "eq_ref",
                            "key": "PRIMARY",
                            "rows_examined_per_scan": 1
                          }
                        }
                      ]
                    }
                  }
                }
                """;
        List<MyBatisExplainGate.TableAccessPlan> plans = MyBatisExplainGate.extractTablePlans(sampleExplainJson);
        assertEquals(2, plans.size());
        assertEquals("rb", plans.get(0).tableName());
        assertEquals("ref", plans.get(0).accessType());
        assertEquals("ix_role_binding_user_enabled_scope", plans.get(0).key());
        assertTrue(plans.get(0).usingIndex());
        assertEquals("rd", plans.get(1).tableName());
        assertEquals("PRIMARY", plans.get(1).key());
    }

    @Test
    void explainJsonParserRecursesIntoMaterializedAndAttachedSubqueriesInsideTableNodes() {
        String nestedSubqueryExplainJson = """
                {
                  "query_block": {
                    "select_id": 1,
                    "nested_loop": [
                      {
                        "table": {
                          "table_name": "trade_order",
                          "access_type": "ref",
                          "key": "ix_trade_order_merchant_state_created",
                          "rows_examined_per_scan": 12,
                          "attached_subqueries": [
                            {
                              "dependent": true,
                              "cacheable": false,
                              "query_block": {
                                "select_id": 3,
                                "table": {
                                  "table_name": "attached_tbl",
                                  "access_type": "ALL",
                                  "rows_examined_per_scan": 40
                                }
                              }
                            }
                          ]
                        }
                      },
                      {
                        "table": {
                          "table_name": "<subquery2>",
                          "access_type": "eq_ref",
                          "key": "<auto_distinct_key>",
                          "rows_examined_per_scan": 1,
                          "materialized_from_subquery": {
                            "using_temporary_table": true,
                            "query_block": {
                              "select_id": 2,
                              "table": {
                                "table_name": "m2",
                                "access_type": "ALL",
                                "rows_examined_per_scan": 20
                              }
                            }
                          }
                        }
                      }
                    ]
                  }
                }
                """;
        List<MyBatisExplainGate.TableAccessPlan> plans = MyBatisExplainGate
                .extractTablePlans(nestedSubqueryExplainJson);
        assertEquals(4, plans.size(), "必须递归提取外层表以及 table 内部嵌套的 attached_subqueries 与 materialized_from_subquery");
        assertEquals("trade_order", plans.get(0).tableName());
        assertEquals("attached_tbl", plans.get(1).tableName());
        assertEquals("ALL", plans.get(1).accessType());
        assertEquals("<subquery2>", plans.get(2).tableName());
        assertEquals("m2", plans.get(3).tableName());
        assertEquals("ALL", plans.get(3).accessType());
        assertEquals(20L, plans.get(3).rowsExaminedPerScan());
    }

    @Test
    void tradeOrderRowSelectStatementsProjectEveryRecordComponent() {
        DataSource stubDataSource = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> null);
        Configuration config = MyBatisConfigurationGuard
                .buildGuardedSessionFactory(stubDataSource,
                        List.of(TradeOrderMapper.class, RelationalBatchMapper.class))
                .getConfiguration();
        List<String> expectedColumns = java.util.Arrays.stream(TradeOrderRow.class.getRecordComponents())
                .map(RecordComponent::getName)
                .map(MyBatisGuardUnitTest::camelToSnake)
                .toList();
        int checkedStatements = 0;
        for (Class<?> mapper : List.of(TradeOrderMapper.class, RelationalBatchMapper.class)) {
            for (Method method : mapper.getDeclaredMethods()) {
                if (!returnsTradeOrderRow(method)) {
                    continue;
                }
                String statementId = mapper.getName() + "." + method.getName();
                if (!config.hasStatement(statementId)) {
                    continue;
                }
                checkedStatements++;
                var params = new java.util.HashMap<String, Object>();
                params.put("ids", List.of("id_1"));
                String sql = config.getMappedStatement(statementId)
                        .getBoundSql(params)
                        .getSql()
                        .toLowerCase(Locale.ROOT);
                for (String column : expectedColumns) {
                    assertTrue(
                            sql.contains(column),
                            () -> mapper.getSimpleName() + "." + method.getName()
                                    + " 缺少 TradeOrderRow 列投影: " + column);
                }
            }
        }
        assertTrue(checkedStatements >= 17, "必须覆盖全部 TradeOrderRow 查询语句，实际=" + checkedStatements);
    }

    @Test
    void configurationGuardLoadsRegisteredXmlAndSkipsUnregisteredDomains() {
        DataSource stubDataSource = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> null);

        List<SqlSessionFactory> factories = List.of(
                MyBatisConfigurationGuard.buildGuardedSessionFactory(
                        stubDataSource, List.of(CatalogQueryMapper.class)),
                MyBatisConfigurationGuard.buildSpringSessionFactory(
                        stubDataSource, List.of(CatalogQueryMapper.class)));

        String registeredStmt = CatalogQueryMapper.class.getName() + ".searchClearanceCatalogIds";
        String unregisteredStmt = "com.yifulu.market.infrastructure.mybatis.test.UnregisteredDummyMapper.findGhost";
        for (SqlSessionFactory factory : factories) {
            Configuration config = factory.getConfiguration();
            assertFalse(config.isCacheEnabled());
            assertEquals(LocalCacheScope.STATEMENT, config.getLocalCacheScope());
            assertTrue(config.hasMapper(CatalogQueryMapper.class));
            assertTrue(config.hasStatement(registeredStmt), "应加载已注册接口对应的 XML 语句: " + registeredStmt);
            assertFalse(config.hasStatement(unregisteredStmt), "禁止误加载未注册域的 XML 语句: " + unregisteredStmt);
        }
    }

    private static boolean returnsTradeOrderRow(Method method) {
        if (method.getReturnType() == TradeOrderRow.class) {
            return true;
        }
        Type generic = method.getGenericReturnType();
        if (generic instanceof ParameterizedType pt) {
            for (Type arg : pt.getActualTypeArguments()) {
                if (arg == TradeOrderRow.class) {
                    return true;
                }
            }
        }
        return false;
    }

    @Test
    void recordOptimizedConfigurationPrecompilesConstructorResultMapsForAllCoreRecordSelects() {
        DataSource dummy = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> null);
        SqlSessionFactory factory = MyBatisConfigurationGuard.buildGuardedSessionFactory(
                dummy, MyBatisMapperRegistry.allMappers());
        Configuration config = factory.getConfiguration();
        assertInstanceOf(MyBatisConfigurationGuard.CachedRecordObjectFactory.class, config.getObjectFactory());

        int optimizedRecordStatements = 0;
        for (Object rawStatement : config.getMappedStatements()) {
            if (!(rawStatement instanceof MappedStatement ms)) {
                continue;
            }
            for (ResultMap rm : ms.getResultMaps()) {
                Class<?> type = rm.getType();
                if (type != null && type.isRecord()) {
                    assertEquals(
                            type.getRecordComponents().length,
                            rm.getConstructorResultMappings().size(),
                            () -> "Record statement must precompile constructor ResultMappings: " + ms.getId());
                    optimizedRecordStatements++;
                }
            }
        }
        assertTrue(optimizedRecordStatements >= 250,
                "Expected >= 250 precompiled record MappedStatements, got " + optimizedRecordStatements);

        // 验证 CachedRecordObjectFactory 缓存构造器可直接构造典型 Record
        var objectFactory = new MyBatisConfigurationGuard.CachedRecordObjectFactory();
        record SampleRow(String id, long version, String fileSha256) {}
        SampleRow row = objectFactory.create(
                SampleRow.class,
                List.of(String.class, long.class, String.class),
                List.of("row_1", 7L, "abc"));
        assertEquals(new SampleRow("row_1", 7L, "abc"), row);
        assertEquals("file_sha256", MyBatisConfigurationGuard.toSnakeCase("fileSha256"));
    }

    private static String camelToSnake(String name) {
        var sb = new StringBuilder(name.length() + 8);
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            if (Character.isUpperCase(c)) {
                if (i > 0) {
                    sb.append('_');
                }
                sb.append(Character.toLowerCase(c));
            } else {
                sb.append(c);
            }
        }
        return sb.toString();
    }

    private static final class FakeTenantLineInterceptor implements Interceptor {
        @Override
        public Object intercept(Invocation invocation) throws Throwable {
            return invocation.proceed();
        }
    }

    private static final class FakeLogicDeleteInterceptor implements Interceptor {
        @Override
        public Object intercept(Invocation invocation) throws Throwable {
            return invocation.proceed();
        }
    }

    private static final class FakePaginationInnerInterceptor implements Interceptor {
        @Override
        public Object intercept(Invocation invocation) throws Throwable {
            return invocation.proceed();
        }
    }

    private static final class FakePageHelperInterceptor implements Interceptor {
        @Override
        public Object intercept(Invocation invocation) throws Throwable {
            return invocation.proceed();
        }
    }

    private static final class FakeMybatisPlusInterceptor implements Interceptor {
        @Override
        public Object intercept(Invocation invocation) throws Throwable {
            return invocation.proceed();
        }
    }

    private static final class AllowlistedDiagnosticInterceptor implements Interceptor {
        @Override
        public Object intercept(Invocation invocation) throws Throwable {
            return invocation.proceed();
        }
    }
}
