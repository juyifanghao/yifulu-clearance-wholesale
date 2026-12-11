package com.yifulu.market.infrastructure.mybatis.catalog.query;

import java.util.Map;

/**
 * 公开清仓/批发商品目录受控动态 SQL 生成器（配合 {@link CatalogQueryMapper}）。
 *
 * <p>严格直查 {@code clearance_lot}/{@code wholesale_offer} + {@code merchant} 状态/商家/主键索引（零 ALL / 零 index）。
 */
public final class CatalogQuerySqlProvider {
    private CatalogQuerySqlProvider() {
    }

    /** 公开清仓目录关系表直查（clearance_lot + merchant，命中状态/商家/主键索引）。 */
    public static String searchClearanceCatalogIds(Map<String, Object> params) {
        var sql = new StringBuilder();
        sql.append("SELECT cl.id FROM clearance_lot cl")
                .append(" INNER JOIN merchant m ON m.id = cl.merchant_id")
                .append(" WHERE cl.state = 'PUBLISHED'")
                .append(" AND m.state = 'ACTIVE'")
                .append(" AND cl.expires_at > #{activeAt}")
                .append(" AND cl.id > #{afterId}");
        if (params.get("category") != null) {
            sql.append(" AND cl.category_code = #{category}");
        }
        if (params.get("merchantId") != null) {
            sql.append(" AND cl.merchant_id = #{merchantId}");
        }
        if (params.get("saleMode") != null) {
            sql.append(" AND cl.sale_mode = #{saleMode}");
        }
        if (params.get("keywordLike") != null) {
            sql.append(" AND cl.title LIKE #{keywordLike} ESCAPE '!'");
        }
        sql.append(" ORDER BY cl.id ASC LIMIT #{limit}");
        return sql.toString();
    }

    /** 公开批发目录关系表直查（wholesale_offer + merchant，命中状态/商家/SPU/主键索引）。 */
    public static String searchWholesaleCatalogIds(Map<String, Object> params) {
        var sql = new StringBuilder();
        sql.append("SELECT wo.id FROM wholesale_offer wo")
                .append(" INNER JOIN merchant m ON m.id = wo.merchant_id")
                .append(" WHERE wo.state = 'PUBLISHED'")
                .append(" AND m.state = 'ACTIVE'")
                .append(" AND wo.id > #{afterId}");
        if (params.get("category") != null) {
            sql.append(" AND wo.category_code = #{category}");
        }
        if (params.get("merchantId") != null) {
            sql.append(" AND wo.merchant_id = #{merchantId}");
        }
        if (params.get("spuId") != null) {
            sql.append(" AND wo.spu_id = #{spuId}");
        }
        if (params.get("keywordLike") != null) {
            sql.append(" AND (wo.title LIKE #{keywordLike} ESCAPE '!'")
                    .append(" OR wo.sku_code LIKE #{keywordLike} ESCAPE '!')");
        }
        sql.append(" ORDER BY wo.id ASC LIMIT #{limit}");
        return sql.toString();
    }
}
