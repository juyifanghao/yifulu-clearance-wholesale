package com.yifulu.market.infrastructure.mybatis.catalog.query;

import com.yifulu.market.domain.catalog.service.CatalogKeywordSearch.SubGroupClause;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/**
 * 公开商品目录直查读侧受控 MyBatis Mapper（全量通过 {@code MyBatisExplainGate} 验证零 {@code ALL}、零 {@code index}）。
 */
public interface CatalogQueryMapper {

    /** 公开清仓目录按主键升序直查（clearance_lot + merchant [+ inventory_item]）。 */
    List<String> searchClearanceCatalogIds(
            @Param("activeAt") LocalDateTime activeAt,
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("merchantIds") List<String> merchantIds,
            @Param("saleMode") String saleMode,
            @Param("keywordTerms") List<List<SubGroupClause>> keywordTerms,
            @Param("matchAnyTerm") boolean matchAnyTerm,
            @Param("inStockOnly") boolean inStockOnly,
            @Param("singleUnitOnly") boolean singleUnitOnly,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 公开批发目录按主键升序直查（wholesale_offer + merchant [+ inventory_item]）。 */
    List<String> searchWholesaleCatalogIds(
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("merchantIds") List<String> merchantIds,
            @Param("spuId") String spuId,
            @Param("keywordTerms") List<List<SubGroupClause>> keywordTerms,
            @Param("matchAnyTerm") boolean matchAnyTerm,
            @Param("inStockOnly") boolean inStockOnly,
            @Param("singleUnitOnly") boolean singleUnitOnly,
            @Param("sampleOnly") boolean sampleOnly,
            @Param("mixedBatchOnly") boolean mixedBatchOnly,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 公开清仓目录按有效单价排序与复合游标直查（命中 ix_clearance_lot_public_price / 全文 / 商家索引 + 主键连接）。 */
    List<CatalogPriceIdRow> searchClearanceCatalogByPrice(
            @Param("activeAt") LocalDateTime activeAt,
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("merchantIds") List<String> merchantIds,
            @Param("saleMode") String saleMode,
            @Param("keywordTerms") List<List<SubGroupClause>> keywordTerms,
            @Param("matchAnyTerm") boolean matchAnyTerm,
            @Param("inStockOnly") boolean inStockOnly,
            @Param("singleUnitOnly") boolean singleUnitOnly,
            @Param("ascending") boolean ascending,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorPrice") long cursorPrice,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 公开批发目录按起批单价排序与复合游标直查（命中 ix_wholesale_offer_public_price / 全文 / 商家索引 + 主键连接）。 */
    List<CatalogPriceIdRow> searchWholesaleCatalogByPrice(
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("merchantIds") List<String> merchantIds,
            @Param("spuId") String spuId,
            @Param("keywordTerms") List<List<SubGroupClause>> keywordTerms,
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

    /** 店内检索单商家主键点查（O(1)），获取在营商家的法定名称与店铺公开名。 */
    MerchantSearchNamesRow selectActiveMerchantNamesById(@Param("merchantId") String merchantId);

    /** 按店铺公开名 ngram 全文索引检索在营商家 ID。 */
    List<String> findActiveMerchantIdsByShopNameFulltext(
            @Param("ftQuery") String ftQuery,
            @Param("likePattern") String likePattern);

    /** 按企业法定名称 ngram 全文索引检索在营商家 ID。 */
    List<String> findActiveMerchantIdsByLegalNameFulltext(
            @Param("ftQuery") String ftQuery,
            @Param("likePattern") String likePattern);

    /** 单字或纯符号回退：以 merchant.ix_merchant_state_updated 驱动、主键连接 storefront，避免全表扫描。 */
    List<String> findActiveMerchantIdsByNameLikeFallback(@Param("pat") String pat);
}
