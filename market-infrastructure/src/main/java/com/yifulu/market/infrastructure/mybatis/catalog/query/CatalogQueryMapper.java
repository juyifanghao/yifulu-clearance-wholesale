package com.yifulu.market.infrastructure.mybatis.catalog.query;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.SelectProvider;

/**
 * 公开商品目录直查读侧受控 MyBatis Mapper（全量通过 {@code MyBatisExplainGate} 验证零 {@code ALL}、零 {@code index}）。
 */
public interface CatalogQueryMapper {

    /** 公开清仓目录直查（clearance_lot + merchant）。 */
    @SelectProvider(type = CatalogQuerySqlProvider.class, method = "searchClearanceCatalogIds")
    List<String> searchClearanceCatalogIds(
            @Param("activeAt") LocalDateTime activeAt,
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("saleMode") String saleMode,
            @Param("keywordLike") String keywordLike,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 公开批发目录直查（wholesale_offer + merchant）。 */
    @SelectProvider(type = CatalogQuerySqlProvider.class, method = "searchWholesaleCatalogIds")
    List<String> searchWholesaleCatalogIds(
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("spuId") String spuId,
            @Param("keywordLike") String keywordLike,
            @Param("afterId") String afterId,
            @Param("limit") int limit);
}
