package com.yifulu.market.infrastructure.mybatis.catalog.query;

import java.util.List;
import java.util.Map;

/**
 * 公开清仓/批发商品目录受控动态 SQL 生成器（配合 {@link CatalogQueryMapper}）。
 *
 * <p>严格直查 {@code clearance_lot}/{@code wholesale_offer} + {@code merchant}（可选主键连接 {@code inventory_item}）
 * 状态/价格/商家/主键索引（零 ALL / 零 index）。
 */
public final class CatalogQuerySqlProvider {
    private CatalogQuerySqlProvider() {
    }

    /** 公开清仓目录关系表按 ID 升序直查（clearance_lot + merchant [+ inventory_item] [+ storefront]）。 */
    public static String searchClearanceCatalogIds(Map<String, Object> params) {
        boolean inStockOnly = Boolean.TRUE.equals(params.get("inStockOnly"));
        boolean hasKeyword = hasAnyKeyword(params);
        var sql = new StringBuilder();
        sql.append("SELECT cl.id FROM clearance_lot cl")
                .append(" INNER JOIN merchant m ON m.id = cl.merchant_id");
        if (hasKeyword) {
            sql.append(" LEFT JOIN storefront sf ON sf.merchant_id = cl.merchant_id");
        }
        if (inStockOnly) {
            sql.append(" INNER JOIN inventory_item inv USE INDEX (PRIMARY) ON inv.id = cl.stock_id");
        }
        sql.append(" WHERE cl.state = 'PUBLISHED'")
                .append(" AND m.state = 'ACTIVE'")
                .append(" AND cl.expires_at > #{activeAt}")
                .append(" AND cl.id > #{afterId}");
        if (inStockOnly) {
            sql.append(" AND inv.on_hand > inv.reserved");
        }
        appendClearanceFilters(sql, params);
        sql.append(" ORDER BY cl.id ASC LIMIT #{limit}");
        return sql.toString();
    }

    /** 公开批发目录关系表按 ID 升序直查（wholesale_offer + merchant [+ inventory_item] [+ storefront]）。 */
    public static String searchWholesaleCatalogIds(Map<String, Object> params) {
        boolean inStockOnly = Boolean.TRUE.equals(params.get("inStockOnly"));
        boolean hasKeyword = hasAnyKeyword(params);
        var sql = new StringBuilder();
        sql.append("SELECT wo.id FROM wholesale_offer wo")
                .append(" INNER JOIN merchant m ON m.id = wo.merchant_id");
        if (hasKeyword) {
            sql.append(" LEFT JOIN storefront sf ON sf.merchant_id = wo.merchant_id");
        }
        if (inStockOnly) {
            sql.append(" INNER JOIN inventory_item inv USE INDEX (PRIMARY) ON inv.id = wo.stock_id");
        }
        sql.append(" WHERE wo.state = 'PUBLISHED'")
                .append(" AND m.state = 'ACTIVE'")
                .append(" AND wo.id > #{afterId}");
        if (inStockOnly) {
            sql.append(" AND inv.on_hand > inv.reserved")
                    .append(" AND (wo.mixed_group_id IS NOT NULL")
                    .append(" OR (inv.on_hand - inv.reserved) >= wo.min_order_qty)");
        }
        appendWholesaleFilters(sql, params);
        sql.append(" ORDER BY wo.id ASC LIMIT #{limit}");
        return sql.toString();
    }

    /** 公开清仓目录按价格复合游标直查（clearance_lot + merchant [+ inventory_item] [+ storefront]）。 */
    public static String searchClearanceCatalogByPrice(Map<String, Object> params) {
        boolean inStockOnly = Boolean.TRUE.equals(params.get("inStockOnly"));
        boolean ascending = Boolean.TRUE.equals(params.get("ascending"));
        boolean hasCursor = Boolean.TRUE.equals(params.get("hasCursor"));
        boolean hasKeyword = hasAnyKeyword(params);
        var sql = new StringBuilder();
        sql.append("SELECT cl.id AS id, cl.unit_or_lot_price_cents AS sort_price_cents")
                .append(" FROM clearance_lot cl")
                .append(" INNER JOIN merchant m ON m.id = cl.merchant_id");
        if (hasKeyword) {
            sql.append(" LEFT JOIN storefront sf ON sf.merchant_id = cl.merchant_id");
        }
        if (inStockOnly) {
            sql.append(" INNER JOIN inventory_item inv USE INDEX (PRIMARY) ON inv.id = cl.stock_id");
        }
        sql.append(" WHERE cl.state = 'PUBLISHED'")
                .append(" AND m.state = 'ACTIVE'")
                .append(" AND cl.expires_at > #{activeAt}");
        if (inStockOnly) {
            sql.append(" AND inv.on_hand > inv.reserved");
        }
        appendClearanceFilters(sql, params);
        appendPriceCursorPredicate(sql, "cl.unit_or_lot_price_cents", "cl.id", ascending, hasCursor);
        sql.append(" ORDER BY cl.unit_or_lot_price_cents ")
                .append(ascending ? "ASC" : "DESC")
                .append(", cl.id ASC LIMIT #{limit}");
        return sql.toString();
    }

    /** 公开批发目录按起批单价复合游标直查（wholesale_offer + merchant [+ inventory_item] [+ storefront]）。 */
    public static String searchWholesaleCatalogByPrice(Map<String, Object> params) {
        boolean inStockOnly = Boolean.TRUE.equals(params.get("inStockOnly"));
        boolean ascending = Boolean.TRUE.equals(params.get("ascending"));
        boolean hasCursor = Boolean.TRUE.equals(params.get("hasCursor"));
        boolean hasKeyword = hasAnyKeyword(params);
        var sql = new StringBuilder();
        sql.append("SELECT wo.id AS id, wo.min_price_cents AS sort_price_cents")
                .append(" FROM wholesale_offer wo")
                .append(" INNER JOIN merchant m ON m.id = wo.merchant_id");
        if (hasKeyword) {
            sql.append(" LEFT JOIN storefront sf ON sf.merchant_id = wo.merchant_id");
        }
        if (inStockOnly) {
            sql.append(" INNER JOIN inventory_item inv USE INDEX (PRIMARY) ON inv.id = wo.stock_id");
        }
        sql.append(" WHERE wo.state = 'PUBLISHED'")
                .append(" AND m.state = 'ACTIVE'");
        if (inStockOnly) {
            sql.append(" AND inv.on_hand > inv.reserved")
                    .append(" AND (wo.mixed_group_id IS NOT NULL")
                    .append(" OR (inv.on_hand - inv.reserved) >= wo.min_order_qty)");
        }
        appendWholesaleFilters(sql, params);
        appendPriceCursorPredicate(sql, "wo.min_price_cents", "wo.id", ascending, hasCursor);
        sql.append(" ORDER BY wo.min_price_cents ")
                .append(ascending ? "ASC" : "DESC")
                .append(", wo.id ASC LIMIT #{limit}");
        return sql.toString();
    }

    private static void appendClearanceFilters(StringBuilder sql, Map<String, Object> params) {
        if (params.get("category") != null) {
            sql.append(" AND cl.category_code = #{category}");
        }
        if (params.get("merchantId") != null) {
            sql.append(" AND cl.merchant_id = #{merchantId}");
        }
        if (params.get("saleMode") != null) {
            sql.append(" AND cl.sale_mode = #{saleMode}");
        }
        if (Boolean.TRUE.equals(params.get("singleUnitOnly"))) {
            sql.append(" AND cl.sale_mode = 'PIECE'");
        }
        appendKeywordFilter(sql, params, new String[]{
                "cl.title", "cl.disclosure_defects", "cl.disclosure_public_location", "sf.shop_name", "m.legal_name"
        }, new String[]{"cl.title", "sf.shop_name", "m.legal_name"});
    }

    private static void appendWholesaleFilters(StringBuilder sql, Map<String, Object> params) {
        if (params.get("category") != null) {
            sql.append(" AND wo.category_code = #{category}");
        }
        if (params.get("merchantId") != null) {
            sql.append(" AND wo.merchant_id = #{merchantId}");
        }
        if (params.get("spuId") != null) {
            sql.append(" AND wo.spu_id = #{spuId}");
        }
        if (Boolean.TRUE.equals(params.get("singleUnitOnly"))) {
            sql.append(" AND wo.min_order_qty = 1");
        }
        if (Boolean.TRUE.equals(params.get("sampleOnly"))) {
            sql.append(" AND wo.max_sample_qty > 0 AND wo.sample_unit_price_cents IS NOT NULL");
        }
        if (Boolean.TRUE.equals(params.get("mixedBatchOnly"))) {
            sql.append(" AND wo.mixed_group_id IS NOT NULL");
        }
        appendKeywordFilter(sql, params, new String[]{
                "wo.title", "wo.sku_code", "wo.description", "sf.shop_name", "m.legal_name"
        }, new String[]{"wo.title", "wo.sku_code", "sf.shop_name", "m.legal_name"});
    }

    @SuppressWarnings("unchecked")
    private static boolean hasAnyKeyword(Map<String, Object> params) {
        if (params.get("keywordLike") != null) {
            return true;
        }
        Object rawTerms = params.get("keywordTerms");
        return rawTerms instanceof List<?> list && !list.isEmpty();
    }

    private static void appendKeywordFilter(
            StringBuilder sql, Map<String, Object> params, String[] expandedCols, String[] legacyCols) {
        Object rawTerms = params.get("keywordTerms");
        if (rawTerms instanceof List<?> terms && !terms.isEmpty()) {
            Object rawPatterns = params.get("keywordPatterns");
            if (!(rawPatterns instanceof List<?> flatPatterns) || flatPatterns.isEmpty()) {
                throw new IllegalArgumentException(
                        "keywordPatterns must be provided alongside non-empty keywordTerms");
            }
            boolean matchAny = Boolean.TRUE.equals(params.get("matchAnyTerm"));
            int flatIndex = 0;
            sql.append(" AND (");
            for (int t = 0; t < terms.size(); t++) {
                if (t > 0) {
                    sql.append(matchAny ? " OR " : " AND ");
                }
                List<?> subGroups = (List<?>) terms.get(t);
                sql.append("(");
                for (int g = 0; g < subGroups.size(); g++) {
                    if (g > 0) {
                        sql.append(" AND ");
                    }
                    List<?> patterns = (List<?>) subGroups.get(g);
                    sql.append("(");
                    for (int p = 0; p < patterns.size(); p++) {
                        if (p > 0) {
                            sql.append(" OR ");
                        }
                        if (flatIndex >= flatPatterns.size()) {
                            throw new IllegalArgumentException(
                                    "keywordPatterns size mismatch with keywordTerms structure");
                        }
                        String paramRef = "#{keywordPatterns[" + flatIndex + "]}";
                        flatIndex++;
                        appendLikeColumns(sql, expandedCols, paramRef);
                    }
                    sql.append(")");
                }
                sql.append(")");
            }
            sql.append(")");
            return;
        }
        if (params.get("keywordLike") != null) {
            sql.append(" AND ");
            appendLikeColumns(sql, legacyCols, "#{keywordLike}");
        }
    }

    private static void appendLikeColumns(StringBuilder sql, String[] columns, String paramRef) {
        sql.append("(");
        for (int i = 0; i < columns.length; i++) {
            if (i > 0) {
                sql.append(" OR ");
            }
            sql.append(columns[i]).append(" LIKE ").append(paramRef).append(" ESCAPE '!'");
        }
        sql.append(")");
    }

    private static void appendPriceCursorPredicate(
            StringBuilder sql,
            String priceCol,
            String idCol,
            boolean ascending,
            boolean hasCursor) {
        if (!hasCursor) {
            return;
        }
        if (ascending) {
            sql.append(" AND ").append(priceCol).append(" >= #{cursorPrice}")
                    .append(" AND (").append(priceCol).append(" > #{cursorPrice}")
                    .append(" OR (").append(priceCol).append(" = #{cursorPrice}")
                    .append(" AND ").append(idCol).append(" > #{cursorId}))");
        } else {
            sql.append(" AND ").append(priceCol).append(" <= #{cursorPrice}")
                    .append(" AND (").append(priceCol).append(" < #{cursorPrice}")
                    .append(" OR (").append(priceCol).append(" = #{cursorPrice}")
                    .append(" AND ").append(idCol).append(" > #{cursorId}))");
        }
    }
}
