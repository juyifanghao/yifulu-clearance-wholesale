package com.yifulu.market.domain.catalog.adapter.repository;

import com.yifulu.market.domain.shared.ReadRepository;
import java.time.Instant;
import java.util.List;
import java.util.Objects;

/** 目录投影和组装商品所需的聚合共享同一只读快照。 */
public interface CatalogReadRepository extends ReadRepository {
    record CatalogQuery(String scene, String category, String merchantId, String spuId, String saleMode, String keyword,
            Instant activeAt, String afterId, int limit) {
        public CatalogQuery {
            if (limit < 1 || limit > 200)
                throw new IllegalArgumentException("limit");
            Objects.requireNonNull(activeAt, "activeAt");
        }
    }

    List<String> searchCatalogIds(CatalogQuery query);
}
