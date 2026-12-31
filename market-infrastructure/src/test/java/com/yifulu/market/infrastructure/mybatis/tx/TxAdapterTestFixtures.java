package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.mybatis.catalog.query.CatalogQueryAdapter;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.util.HexFormat;
import java.util.List;
import javax.sql.DataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactory;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;

/** 供单元测试构造 MyBatis 子域适配器与目录查询适配器的最小桩底座。 */
public final class TxAdapterTestFixtures {
    private static final String AES_KEY_HEX = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    private static final String HMAC_KEY_HEX = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

    private TxAdapterTestFixtures() {
    }

    public static CatalogQueryAdapter newStubCatalogQueryAdapter() {
        FieldCryptoSupport crypto = newCryptoSupport();
        SpringMyBatisTx tx = newStubTx();
        var batchHydrator = new RelationalBatchHydrator(crypto);
        Clock clock = Clock.systemUTC();

        var identityMerchant = new IdentityMerchantAggregateAdapter(tx, crypto, clock, batchHydrator);
        var catalogInventory = new CatalogInventoryAggregateAdapter(batchHydrator);
        var tradePayment = new TradePaymentAggregateAdapter(tx, crypto, clock, batchHydrator);
        var fulfillmentInvoice = new FulfillmentInvoiceAggregateAdapter(tx, crypto, batchHydrator);
        var operationsInfrastructure = new OperationsInfrastructureAdapter(tx, crypto, batchHydrator);
        var registry = new AggregateAdapterRegistry(List.of(
                identityMerchant,
                catalogInventory,
                tradePayment,
                fulfillmentInvoice,
                operationsInfrastructure));
        return new CatalogQueryAdapter(registry, identityMerchant);
    }

    static TradePaymentAggregateAdapter newStubTradePaymentAggregateAdapter() {
        FieldCryptoSupport crypto = newCryptoSupport();
        SpringMyBatisTx tx = newStubTx();
        var batchHydrator = new RelationalBatchHydrator(crypto);
        return new TradePaymentAggregateAdapter(tx, crypto, Clock.systemUTC(), batchHydrator);
    }

    private static FieldCryptoSupport newCryptoSupport() {
        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + AES_KEY_HEX, "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
        return new FieldCryptoSupport(cipher, hasher);
    }

    private static SpringMyBatisTx newStubTx() {
        DataSource dummyDataSource = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return switch (method.getName()) {
                            case "equals" -> proxy == args[0];
                            case "hashCode" -> System.identityHashCode(proxy);
                            case "toString" -> "StubDataSource";
                            default -> throw new UnsupportedOperationException(method.getName());
                        };
                    }
                    throw new UnsupportedOperationException("Unexpected DataSource call: " + method.getName());
                });
        Configuration config = new Configuration(
                new Environment("unit-test", new SpringManagedTransactionFactory(), dummyDataSource));
        MyBatisConfigurationGuard.enforceDefaults(config);
        SqlSessionFactory stubFactory = (SqlSessionFactory) Proxy.newProxyInstance(
                SqlSessionFactory.class.getClassLoader(),
                new Class<?>[]{SqlSessionFactory.class},
                (proxy, method, args) -> {
                    if ("getConfiguration".equals(method.getName())) {
                        return config;
                    }
                    throw new UnsupportedOperationException("Unexpected SqlSessionFactory call: " + method.getName());
                });
        return SpringMyBatisTx.of(stubFactory);
    }
}
