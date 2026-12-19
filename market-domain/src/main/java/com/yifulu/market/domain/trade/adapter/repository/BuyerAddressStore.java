package com.yifulu.market.domain.trade.adapter.repository;

import com.yifulu.market.domain.trade.model.valobj.BuyerAddress;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/** 买家云端收货地址簿持久化端口（手机号字段在基础设施层强制 AES-256-GCM + AAD 加密落盘）。 */
public interface BuyerAddressStore {

    /** 按默认优先、更新时间倒序返回指定买家的全部收货地址。 */
    List<BuyerAddress> listByOwner(String ownerId);

    /** 按主键与归属买家联合点查。 */
    Optional<BuyerAddress> findByIdAndOwner(String id, String ownerId);

    /** 统计当前买家已保存的地址数量。 */
    int countByOwner(String ownerId);

    /** 新增收货地址。 */
    void insert(BuyerAddress address);

    /** 乐观锁更新已有收货地址（归属买家与版本号必须匹配）。 */
    boolean updateOptimistic(BuyerAddress address, long expectedVersion);

    /** 将该买家除 {@code excludeId} 外的所有地址默认标记置 0。 */
    void clearDefaultByOwner(String ownerId, String excludeId);

    /** 将该买家指定地址设为默认（仅在默认地址被删除后晋升最新地址时调用）。 */
    void markDefaultByIdAndOwner(String id, String ownerId, Instant updatedAt);

    /** 删除指定买家的收货地址，实际删除返回 {@code true}。 */
    boolean deleteByIdAndOwner(String id, String ownerId);

    /** 清空指定买家的全部收货地址（账号注销 PII 擦除），返回实际删除条数。 */
    int deleteAllByOwner(String ownerId);
}
