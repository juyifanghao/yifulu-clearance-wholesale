package com.yifulu.market.infrastructure.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

/** {@link MyBatisExplainGate} 基于 Jackson 的严格 EXPLAIN JSON 解析与 RFC 8259 边界测试。 */
class MyBatisExplainGateTest {
    @Test
    void extractsNestedMysql8ExplainTreeWithTrailingWhitespace() {
        String explainJson = """
                {
                  "query_block": {
                    "select_id": 1,
                    "cost_info": {
                      "query_cost": "1.35"
                    },
                    "nested_loop": [
                      {
                        "table": {
                          "table_name": "trade_order",
                          "access_type": "ref",
                          "key": "ix_trade_order_buyer_created",
                          "rows_examined_per_scan": 3,
                          "using_index": true,
                          "attached_subqueries": [
                            {
                              "query_block": {
                                "select_id": 2,
                                "table": {
                                  "table_name": "order_line",
                                  "access_type": "eq_ref",
                                  "key": null,
                                  "rows_examined_per_scan": 1,
                                  "using_index": false
                                }
                              }
                            }
                          ]
                        }
                      },
                      {
                        "table": {
                          "table_name": "merchant_profile",
                          "access_type": "eq_ref",
                          "key": "PRIMARY",
                          "rows_examined_per_scan": 1,
                          "materialized_from_subquery": {
                            "query_block": {
                              "select_id": 3,
                              "table": {
                                "table_name": "sub_tbl",
                                "access_type": "ALL"
                              }
                            }
                          }
                        }
                      }
                    ]
                  }
                }
                   \t\r\n""";

        List<MyBatisExplainGate.TableAccessPlan> plans = MyBatisExplainGate.extractTablePlans(explainJson);
        assertEquals(4, plans.size());

        assertEquals("trade_order", plans.get(0).tableName());
        assertEquals("ref", plans.get(0).accessType());
        assertEquals("ix_trade_order_buyer_created", plans.get(0).key());
        assertEquals(3L, plans.get(0).rowsExaminedPerScan());
        assertTrue(plans.get(0).usingIndex());

        assertEquals("order_line", plans.get(1).tableName());
        assertNull(plans.get(1).key());
        assertFalse(plans.get(1).usingIndex());

        assertEquals("merchant_profile", plans.get(2).tableName());
        assertEquals("PRIMARY", plans.get(2).key());

        assertEquals("sub_tbl", plans.get(3).tableName());
        assertEquals("ALL", plans.get(3).accessType());
        assertEquals(-1L, plans.get(3).rowsExaminedPerScan());
        assertFalse(plans.get(3).usingIndex());
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {
            "   \t\n  ",
            "{} trailing",
            "{\"query_block\":{}} {}",
            "{\"query_block\":{}} 123",
            "{\"query_block\":{\"note\":\"bad\u0007ctrl\"}}",
            "{\"query_block\":{\"select_id\":01}}",
            "{\"query_block\":{\"select_id\":1-2}}",
            "1-2",
            "{\"query_block\":{\"select_id\":NaN}}",
            "{\"query_block\":{\"a\":1,}}",
            "{\"query_block\":",
            "{\"query_block\":\"unclosed}",
            "{single_unquoted: 1}"
    })
    void rejectsBlankInvalidOrNonRfc8259Json(String invalidJson) {
        assertThrows(MyBatisGuardException.class, () -> MyBatisExplainGate.extractTablePlans(invalidJson));
    }

    @Test
    void rejectsExcessivelyDeeplyNestedJson() {
        int depth = 128;
        String deeplyNested = "{\"a\":".repeat(depth) + "1" + "}".repeat(depth);
        MyBatisGuardException ex = assertThrows(
                MyBatisGuardException.class,
                () -> MyBatisExplainGate.extractTablePlans(deeplyNested));
        assertTrue(ex.getMessage().contains("EXPLAIN JSON"), ex.getMessage());
    }

    @Test
    void returnsEmptyPlansForValidEmptyObjectAndScalarJson() {
        assertTrue(MyBatisExplainGate.extractTablePlans("{}").isEmpty());
        assertTrue(MyBatisExplainGate.extractTablePlans("null").isEmpty());
    }
}
