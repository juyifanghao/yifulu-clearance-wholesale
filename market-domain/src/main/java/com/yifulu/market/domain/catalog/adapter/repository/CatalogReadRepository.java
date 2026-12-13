package com.yifulu.market.domain.catalog.adapter.repository;

import com.yifulu.market.domain.catalog.model.valobj.CatalogSort;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.List;
import java.util.Objects;

/** 目录投影和组装商品所需的聚合共享同一只读快照。 */
public interface CatalogReadRepository extends ReadRepository {
    record PriceCursor(long priceCents, String id) {
        public static final String PREFIX = "p:";

        public PriceCursor {
            if (priceCents < 0) {
                throw new BusinessException(CommonErrorCode.INVALID_ARGUMENT);
            }
            if (id == null || id.isBlank()) {
                throw new BusinessException(CommonErrorCode.INVALID_ARGUMENT);
            }
        }

        public String encode() {
            return PREFIX + priceCents + ":" + id;
        }

        public static PriceCursor parse(String raw) {
            if (raw == null || !raw.startsWith(PREFIX)) {
                throw new BusinessException(CommonErrorCode.INVALID_ARGUMENT);
            }
            int sep = raw.indexOf(':', PREFIX.length());
            if (sep <= PREFIX.length() || sep + 1 >= raw.length()) {
                throw new BusinessException(CommonErrorCode.INVALID_ARGUMENT);
            }
            long parsedPrice;
            try {
                parsedPrice = Long.parseLong(raw.substring(PREFIX.length(), sep));
            } catch (NumberFormatException ex) {
                throw new BusinessException(CommonErrorCode.INVALID_ARGUMENT);
            }
            String parsedId = raw.substring(sep + 1);
            if (parsedId.isBlank()) {
                throw new BusinessException(CommonErrorCode.INVALID_ARGUMENT);
            }
            return new PriceCursor(parsedPrice, parsedId);
        }
    }

    record CatalogCandidate(String id, long sortPriceCents) {
        public CatalogCandidate {
            Objects.requireNonNull(id, "id");
        }

        public String cursorFor(CatalogSort sortBy) {
            return sortBy != null && sortBy.isPriceSorted()
                    ? new PriceCursor(sortPriceCents, id).encode()
                    : id;
        }
    }

    record CatalogQuery(
            String scene,
            String category,
            String merchantId,
            String spuId,
            String saleMode,
            String keyword,
            Instant activeAt,
            String afterId,
            PriceCursor afterPriceCursor,
            CatalogSort sortBy,
            boolean inStockOnly,
            boolean singleUnitOnly,
            boolean sampleOnly,
            boolean mixedBatchOnly,
            boolean inspectionOnly,
            int limit) {
        public CatalogQuery {
            if (limit < 1 || limit > 200) {
                throw new IllegalArgumentException("limit");
            }
            Objects.requireNonNull(activeAt, "activeAt");
            sortBy = sortBy == null ? CatalogSort.DEFAULT : sortBy;
        }

        public CatalogQuery(
                String scene,
                String category,
                String merchantId,
                String spuId,
                String saleMode,
                String keyword,
                Instant activeAt,
                String afterId,
                PriceCursor afterPriceCursor,
                CatalogSort sortBy,
                boolean inStockOnly,
                int limit) {
            this(
                    scene,
                    category,
                    merchantId,
                    spuId,
                    saleMode,
                    keyword,
                    activeAt,
                    afterId,
                    afterPriceCursor,
                    sortBy,
                    inStockOnly,
                    false,
                    false,
                    false,
                    false,
                    limit);
        }

        public CatalogQuery(
                String scene,
                String category,
                String merchantId,
                String spuId,
                String saleMode,
                String keyword,
                Instant activeAt,
                String afterId,
                int limit) {
            this(
                    scene,
                    category,
                    merchantId,
                    spuId,
                    saleMode,
                    keyword,
                    activeAt,
                    afterId,
                    null,
                    CatalogSort.DEFAULT,
                    false,
                    false,
                    false,
                    false,
                    false,
                    limit);
        }
    }

    List<String> searchCatalogIds(CatalogQuery query);

    default List<CatalogCandidate> searchCatalogCandidates(CatalogQuery query) {
        return searchCatalogIds(query).stream()
                .map(id -> new CatalogCandidate(id, 0L))
                .toList();
    }
}
