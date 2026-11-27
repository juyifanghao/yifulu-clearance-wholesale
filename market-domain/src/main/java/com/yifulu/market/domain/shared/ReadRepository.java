package com.yifulu.market.domain.shared;

import java.util.*;

/** 只读仓储能力；查询代码不得依赖写方法或唯一认领。 */
public interface ReadRepository {
    <T extends Aggregate> Optional<T> find(Class<T> type, String id);

    default <T extends Aggregate> T get(Class<T> type, String id) {
        return find(type, id).orElseThrow(() -> new com.yifulu.market.types.BusinessException("NOT_FOUND"));
    }

    default <T extends Aggregate> Map<String, T> findAll(Class<T> type, Collection<String> ids) {
        if (ids == null || ids.isEmpty())
            return Map.of();
        var out = new LinkedHashMap<String, T>();
        for (String id : ids) {
            if (id != null && !id.isBlank() && !out.containsKey(id))
                find(type, id).ifPresent(val -> out.put(id, val));
        }
        return Collections.unmodifiableMap(out);
    }

    <T extends Aggregate> List<T> query(Class<T> type, Repository.Query query);

    default <T extends Aggregate> List<T> queryNewest(Class<T> type, Repository.Query query) {
        return query(type, query);
    }

    default Optional<String> claimOwner(String namespace, String key) {
        throw new UnsupportedOperationException("CLAIM_OWNER_UNSUPPORTED");
    }

    default List<String> searchCatalogIds(Repository.CatalogQuery query) {
        throw new UnsupportedOperationException("CATALOG_SEARCH_UNSUPPORTED");
    }
}
