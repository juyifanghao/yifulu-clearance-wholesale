package com.yifulu.market.domain.shared;
import java.time.Instant;
import java.util.*;
/** 聚合仓储契约。Query 对应 owner/merchant/state 索引；CatalogQuery 对应同步目录投影索引；禁止跨库写其他系统。 */
public interface Repository extends ReadRepository {
    record Query(String ownerId, String merchantId, String state, String afterId, int limit) {
        public Query {
            if (limit < 1 || limit > 500)
                throw new IllegalArgumentException("limit");
        }
        public static Query all() {
            return new Query(null, null, null, null, 500);
        }
    }
    record CatalogQuery(String scene, String category, String merchantId, String spuId, String saleMode, String keyword,
            Instant activeAt, String afterId, int limit) {
        public CatalogQuery {
            if (limit < 1 || limit > 200)
                throw new IllegalArgumentException("limit");
            Objects.requireNonNull(activeAt, "activeAt");
        }
    }
    /** 显式行级排他锁读取（仅用于高竞争热写聚合，如库存/订单/资金/购物车）；禁止对共享基础资料滥用锁读。 */
    default <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
        return find(type, id);
    }
    default <T extends Aggregate> T getForUpdate(Class<T> type, String id) {
        return findForUpdate(type, id)
                .orElseThrow(() -> new com.yifulu.market.types.BusinessException("NOT_FOUND"));
    }
    /** -1 表示插入；其他值表示已读版本。新版本必须大于旧版，SQL 写新版本而非自行 +1。 */
    void save(Aggregate aggregate, long expectedVersion);
    /** 持久化唯一认领，例如外部支付流水、物理资产、报价单使用权。 */
    void claim(String namespace, String key, String ownerId);
    /** 释放仅归属于指定主体的唯一认领（如账号注销释放登录名与微信 openId 占用，不影响审计快照）。 */
    default void releaseClaim(String namespace, String key, String ownerId) {
        throw new UnsupportedOperationException("RELEASE_CLAIM_UNSUPPORTED");
    }
}
