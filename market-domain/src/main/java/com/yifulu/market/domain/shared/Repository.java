package com.yifulu.market.domain.shared;
import java.time.Instant;
import java.util.*;
/** 聚合仓储契约。Query 对应 owner/merchant/state 索引；CatalogQuery 对应同步目录投影索引；禁止跨库写其他系统。 */
public interface Repository {
    record Query(String ownerId,String merchantId,String state,String afterId,int limit) {
        public Query { if(limit<1||limit>500)throw new IllegalArgumentException("limit"); }
        public static Query all(){return new Query(null,null,null,null,500);}
    }
    record CatalogQuery(String scene,String category,String merchantId,String spuId,String saleMode,String keyword,Instant activeAt,String afterId,int limit) {
        public CatalogQuery { if(limit<1||limit>200)throw new IllegalArgumentException("limit"); Objects.requireNonNull(activeAt,"activeAt"); }
    }
    <T extends Aggregate> Optional<T> find(Class<T> type,String id);
    default <T extends Aggregate> T get(Class<T> type,String id){return find(type,id).orElseThrow(()->new com.yifulu.market.types.BusinessException("NOT_FOUND"));}
    <T extends Aggregate> List<T> query(Class<T> type,Query query);
    default List<String> searchCatalogIds(CatalogQuery query){throw new UnsupportedOperationException("CATALOG_SEARCH_UNSUPPORTED");}
    /** -1 表示插入；其他值表示已读版本。新版本必须大于旧版，SQL 写新版本而非自行 +1。 */
    void save(Aggregate aggregate,long expectedVersion);
    /** 持久化唯一认领，例如外部支付流水、物理资产、报价单使用权。返回已有认领者。 */
    Optional<String> claimOwner(String namespace,String key);
    void claim(String namespace,String key,String ownerId);
}
