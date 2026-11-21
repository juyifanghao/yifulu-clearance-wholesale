package com.yifulu.market.domain.shared;

import java.util.*;

/** 只读仓储能力；查询代码不得依赖写方法或唯一认领。 */
public interface ReadRepository {
    <T extends Aggregate> Optional<T> find(Class<T> type, String id);

    default <T extends Aggregate> T get(Class<T> type, String id) {
        return find(type, id).orElseThrow(() -> new com.yifulu.market.types.BusinessException("NOT_FOUND"));
    }

    <T extends Aggregate> List<T> query(Class<T> type, Repository.Query query);

    default List<String> searchCatalogIds(Repository.CatalogQuery query) {
        throw new UnsupportedOperationException("CATALOG_SEARCH_UNSUPPORTED");
    }
}

