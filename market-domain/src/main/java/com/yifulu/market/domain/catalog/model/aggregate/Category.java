package com.yifulu.market.domain.catalog.model.aggregate;

import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.types.Checks;
import java.util.Map;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 服务端受控商品类目字典；统一前后端类目编码、中文名称与适用市场场景。 */
@AggregateCode("Category")
public record Category(
        String id,
        long version,
        String code,
        String name,
        String parentCode,
        Set<MarketScene> scenes,
        int sortOrder,
        boolean enabled) implements Aggregate {
    private static final Map<String, String> DEFAULT_LABELS = Map.of(
            "GENERAL", "日用百货",
            "EQUIPMENT", "商用设备",
            "PACKAGING", "包装耗材",
            "FURNITURE", "商用家具",
            "CATERING", "餐饮耗材",
            "DISPLAY", "展示陈列");

    public Category {
        Checks.text(code, "CATEGORY_CODE", 40);
        require(code.matches("[A-Z][A-Z0-9_]{1,39}"), CatalogErrorCode.INVALID_CATEGORY_CODE);
        require(id != null && id.equals(code), CatalogErrorCode.CATEGORY_ID_MISMATCH);
        Checks.text(name, "CATEGORY_NAME", 80);
        parentCode = parentCode == null ? "" : parentCode.strip();
        if (!parentCode.isEmpty()) {
            require(parentCode.matches("[A-Z][A-Z0-9_]{1,39}") && !parentCode.equals(code),
                    CatalogErrorCode.INVALID_PARENT_CATEGORY);
        }
        require(scenes != null && !scenes.isEmpty(), CatalogErrorCode.INVALID_CATEGORY_SCENE);
        scenes = Set.copyOf(scenes);
        require(sortOrder >= 0 && sortOrder <= 100_000, CatalogErrorCode.INVALID_SORT_ORDER);
    }

    @Override
    public String state() {
        return enabled ? "ACTIVE" : "DISABLED";
    }

    public boolean supportsScene(MarketScene scene) {
        return enabled && scene != null && scenes.contains(scene);
    }

    public boolean supportsScene(String scene) {
        if (!enabled || scene == null || scene.isBlank())
            return false;
        try {
            return scenes.contains(MarketScene.parse(scene));
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    public Category update(String nextName, String nextParent, Set<MarketScene> nextScenes, int nextSort,
            boolean nextEnabled) {
        return new Category(id, version + 1, code, nextName, nextParent, nextScenes, nextSort, nextEnabled);
    }

    public static Category builtin(String code, int index) {
        return new Category(code, 0, code, DEFAULT_LABELS.getOrDefault(code, code), "",
                Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), (index + 1) * 10, true);
    }
}
