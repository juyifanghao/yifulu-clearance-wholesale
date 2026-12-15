package com.yifulu.market.infrastructure.mybatis.catalog.query;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.SelectProvider;

/**
 * 公开商品目录直查读侧受控 MyBatis Mapper（全量通过 {@code MyBatisExplainGate} 验证零 {@code ALL}、零 {@code index}）。
 */
public interface CatalogQueryMapper {

    /** 公开清仓目录按主键升序直查（clearance_lot + merchant [+ inventory_item]）。 */
    @SelectProvider(type = CatalogQuerySqlProvider.class, method = "searchClearanceCatalogIds")
    List<String> searchClearanceCatalogIds(
            @Param("activeAt") LocalDateTime activeAt,
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("saleMode") String saleMode,
            @Param("keywordLike") String keywordLike,
            @Param("keywordTerms") List<List<List<String>>> keywordTerms,
            @Param("keywordPatterns") List<String> keywordPatterns,
            @Param("matchAnyTerm") boolean matchAnyTerm,
            @Param("inStockOnly") boolean inStockOnly,
            @Param("singleUnitOnly") boolean singleUnitOnly,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 公开批发目录按主键升序直查（wholesale_offer + merchant [+ inventory_item]）。 */
    @SelectProvider(type = CatalogQuerySqlProvider.class, method = "searchWholesaleCatalogIds")
    List<String> searchWholesaleCatalogIds(
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("spuId") String spuId,
            @Param("keywordLike") String keywordLike,
            @Param("keywordTerms") List<List<List<String>>> keywordTerms,
            @Param("keywordPatterns") List<String> keywordPatterns,
            @Param("matchAnyTerm") boolean matchAnyTerm,
            @Param("inStockOnly") boolean inStockOnly,
            @Param("singleUnitOnly") boolean singleUnitOnly,
            @Param("sampleOnly") boolean sampleOnly,
            @Param("mixedBatchOnly") boolean mixedBatchOnly,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 公开清仓目录按有效单价排序与复合游标直查（命中 ix_clearance_lot_public_price / 商家索引 + 主键连接）。 */
    @SelectProvider(type = CatalogQuerySqlProvider.class, method = "searchClearanceCatalogByPrice")
    List<CatalogPriceIdRow> searchClearanceCatalogByPrice(
            @Param("activeAt") LocalDateTime activeAt,
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("saleMode") String saleMode,
            @Param("keywordLike") String keywordLike,
            @Param("keywordTerms") List<List<List<String>>> keywordTerms,
            @Param("keywordPatterns") List<String> keywordPatterns,
            @Param("matchAnyTerm") boolean matchAnyTerm,
            @Param("inStockOnly") boolean inStockOnly,
            @Param("singleUnitOnly") boolean singleUnitOnly,
            @Param("ascending") boolean ascending,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorPrice") long cursorPrice,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 公开批发目录按起批单价排序与复合游标直查（命中 ix_wholesale_offer_public_price / 商家索引 + 主键连接）。 */
    @SelectProvider(type = CatalogQuerySqlProvider.class, method = "searchWholesaleCatalogByPrice")
    List<CatalogPriceIdRow> searchWholesaleCatalogByPrice(
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("spuId") String spuId,
            @Param("keywordLike") String keywordLike,
            @Param("keywordTerms") List<List<List<String>>> keywordTerms,
            @Param("keywordPatterns") List<String> keywordPatterns,
            @Param("matchAnyTerm") boolean matchAnyTerm,
            @Param("inStockOnly") boolean inStockOnly,
            @Param("singleUnitOnly") boolean singleUnitOnly,
            @Param("sampleOnly") boolean sampleOnly,
            @Param("mixedBatchOnly") boolean mixedBatchOnly,
            @Param("ascending") boolean ascending,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorPrice") long cursorPrice,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);
}
