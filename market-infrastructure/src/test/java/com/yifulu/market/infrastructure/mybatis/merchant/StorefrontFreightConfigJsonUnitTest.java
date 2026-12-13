package com.yifulu.market.infrastructure.mybatis.merchant;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.trade.model.valobj.FreightMode;
import com.yifulu.market.domain.trade.model.valobj.FreightPolicy;
import com.yifulu.market.domain.trade.model.valobj.StorefrontFreightConfig;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** 验证店铺运费策略 JSON 持久化往返不泄漏派生 isEmpty 属性且兼容历史遗留字段。 */
class StorefrontFreightConfigJsonUnitTest {

    @Test
    void serializeAndDeserializeAllModesWithoutLeakingDerivedEmptyProperty() {
        StorefrontFreightConfig config = new StorefrontFreightConfig(
                FreightPolicy.negotiatedFreight("整车发运，买方自备叉车卸货"),
                Map.of(
                        "off_free", FreightPolicy.free(),
                        "off_fixed", FreightPolicy.fixed(1_800L),
                        "off_unit", FreightPolicy.perUnit(10, 1_200L, 5, 500L),
                        "off_weight", FreightPolicy.byWeight(500, 1_000, 1_500L, 500, 400L),
                        "off_collect", FreightPolicy.freightCollect(5_000L, 12_000L, "专线物流到付")));

        String json = MyBatisStorefrontRelationalRepository.serializeFreightConfig(config);
        assertNotNull(json);
        assertFalse(json.contains("\"empty\""), "序列化结果不得包含派生属性 empty: " + json);

        StorefrontFreightConfig restored = MyBatisStorefrontRelationalRepository.deserializeFreightConfig(json);
        assertEquals(config, restored);
        assertEquals(FreightMode.NEGOTIATED_FREIGHT, restored.defaultPolicy().mode());
        assertEquals(5, restored.listingPolicies().size());
        assertNull(MyBatisStorefrontRelationalRepository.serializeFreightConfig(StorefrontFreightConfig.empty()));
        assertTrue(MyBatisStorefrontRelationalRepository.deserializeFreightConfig(null).isEmpty());
    }

    @Test
    void deserializeToleratesLegacyEmptyFieldWrittenBeforeFix() {
        String legacyJson = """
                {
                  "defaultPolicy": {
                    "mode": "NEGOTIATED_FREIGHT",
                    "fixedFeeCents": null,
                    "firstUnits": null,
                    "firstFeeCents": null,
                    "nextUnits": null,
                    "nextFeeCents": null,
                    "firstWeightGrams": null,
                    "nextWeightGrams": null,
                    "estimatedMinCents": null,
                    "estimatedMaxCents": null,
                    "handlingTerms": "买方自备吊装"
                  },
                  "listingPolicies": {},
                  "empty": false
                }
                """;

        StorefrontFreightConfig restored = MyBatisStorefrontRelationalRepository.deserializeFreightConfig(legacyJson);
        assertNotNull(restored.defaultPolicy());
        assertEquals(FreightMode.NEGOTIATED_FREIGHT, restored.defaultPolicy().mode());
        assertEquals("买方自备吊装", restored.defaultPolicy().handlingTerms());
    }
}
