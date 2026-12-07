package com.yifulu.market.domain.fulfillment.adapter.repository;

import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.fulfillment.model.valobj.WechatShippingSyncState;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * 微信小程序发货信息同步状态（{@link WechatShippingSync}）关系型仓储端口。
 *
 * <p>落实按 {@code shipment_id} 唯一幂等约束（{@code uk_wx_ship_sync_shipment}）以及
 * 基于 {@code ix_wx_ship_sync_poll(state, next_attempt_at, id)} 的有序待发队列轮询。
 */
public interface WechatShippingSyncRelationalRepository {

    /** 按主键查询微信发货同步记录。 */
    Optional<WechatShippingSync> findById(String syncId);

    /** 按主键执行悲观当前读锁定（{@code FOR UPDATE}）。 */
    Optional<WechatShippingSync> findByIdForUpdate(String syncId);

    /** 按包裹 ID 唯一反查（命中 {@code uk_wx_ship_sync_shipment}）。 */
    Optional<WechatShippingSync> findByShipmentId(String shipmentId);

    /** 按订单 ID 查询全部关联同步任务（命中 {@code ix_wx_ship_sync_order}）。 */
    List<WechatShippingSync> listByOrderId(String orderId);

    /**
     * 按状态与当前时间轮询到期可执行任务（命中 {@code ix_wx_ship_sync_poll}）。
     *
     * <p>筛选 {@code state = #{state} AND next_attempt_at <= #{now}}，按 {@code next_attempt_at ASC, id ASC}
     * 顺序返回，支持 {@code PENDING} 与 {@code FAILED} 队列消费。
     */
    List<WechatShippingSync> listDueForSync(WechatShippingSyncState state, Instant now, int limit);

    /** 写入新微信发货同步记录；{@code uk_wx_ship_sync_shipment} 冲突映射为受控业务错误码。 */
    void insert(WechatShippingSync sync);

    /** 基于显式预期版本号执行乐观锁更新。 */
    void updateWithOptimisticLock(WechatShippingSync sync, long expectedVersion);
}
