package com.yifulu.market.app.spring;

import java.net.URL;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

/** Behavior-locking unit tests for {@link MarketFlywayMigrator} V2 packaging rules. */
class MarketFlywayMigratorPrimaryKeyTest {

    @Test
    void resolvesV2MigrationsFromProductionMainClasspathAndExcludesRetiredV1Migrations() {
        String location = MarketFlywayMigrator.resolveDefaultV2Location();
        assertEquals("classpath:db/migration-v2", location, "V2 迁移默认路径必须直接命中生产主类路径而非文件系统回退");
        assertFalse(location.startsWith("filesystem:"), "V2 迁移不得退化为 filesystem 回退路径");

        ClassLoader loader = MarketFlywayMigrator.class.getClassLoader();
        for (String script : List.of(
                "V1__baseline.sql",
                "V2__aftersales_partial_compensation.sql",
                "V3__freight_policy_and_order_lock.sql",
                "V4__merchant_tax_and_invoice_routing.sql",
                "V5__packaging_and_sample_filters.sql",
                "V6__trade_order_tax_policy_snapshot.sql",
                "V7__commercial_round2_top10.sql")) {
            URL resource = loader.getResource("db/migration-v2/" + script);
            assertNotNull(resource, "生产主类路径缺少 V2 迁移脚本: " + script);
            assertFalse(
                    resource.toString().contains("test-classes"),
                    "V2 迁移脚本必须打包进生产主类路径 target/classes，不得仅存在 test-classes: " + resource);
        }
        for (String retired : List.of(
                "V1__identity_and_merchant.sql",
                "V2__catalog_inventory_and_quote.sql",
                "V3__trade_payment_fulfillment_aftersales_invoice.sql",
                "V4__operations_receipt_outbox_audit_claims.sql",
                "V5__query_pushdown_indexes.sql")) {
            assertNull(
                    loader.getResource("db/migration-v2/" + retired),
                    "已合并压平的历史脚本不得残留于类路径: " + retired);
        }
        assertNull(
                loader.getResource("db/migration/V1__market_aggregate_store.sql"),
                "已退役的 V1 aggregate_snapshot 迁移脚本不得再打包进入类路径");
    }
}
