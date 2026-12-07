package com.yifulu.market.domain.fulfillment.adapter.repository;

import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentDispatchState;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * 供应商代发派单（{@link FulfillmentDispatch}）关系型仓储端口。
 *
 * <p>维护 {@code fulfillment_dispatch} 主表与 {@code fulfillment_dispatch_line} 明细子表原子一致性，
 * 落实 {@code (order_id, supplier_id)} 数据库级唯一约束（{@code CONS-FUL-03}）与跨商家/跨供应商隔离读取。
 */
public interface FulfillmentDispatchRelationalRepository {

    /** 按派单主键查询完整聚合（单快照读取主表与明细子表）。 */
    Optional<FulfillmentDispatch> findById(String dispatchId);

    /** 按派单主键执行悲观当前读锁定（主表与 {@code fulfillment_dispatch_line} 同为 {@code FOR UPDATE}）。 */
    Optional<FulfillmentDispatch> findByIdForUpdate(String dispatchId);

    /** 按派单主键与所属商家联合点查，跨商家访问显式返回空结果。 */
    Optional<FulfillmentDispatch> findByIdAndMerchantId(String dispatchId, String merchantId);

    /** 按派单主键与代发供应商联合点查，跨供应商访问显式返回空结果。 */
    Optional<FulfillmentDispatch> findByIdAndSupplierId(String dispatchId, String supplierId);

    /** 按订单 ID 与供应商 ID 精确反查（命中 {@code uk_dispatch_order_supplier}）。 */
    Optional<FulfillmentDispatch> findByOrderIdAndSupplierId(String orderId, String supplierId);

    /** 写入新代发派单及其明细子表；唯一键 {@code uk_dispatch_order_supplier} 冲突映射为受控业务错误码。 */
    void insert(FulfillmentDispatch dispatch);

    /** 基于显式预期版本号执行乐观锁更新，并同事务同步明细子表发货/退款进度。 */
    void updateWithOptimisticLock(FulfillmentDispatch dispatch, long expectedVersion);

    /**
     * 按供应商视角游标分页查询派单（命中 {@code ix_dispatch_supplier_state_updated}）。
     *
     * @param supplierId 供应商 ID（必填）
     * @param state 派单状态过滤（可空；为空时查询该供应商全部状态）
     * @param cursorUpdatedAt 上一页最后一条记录的更新时间游标（首页传 {@code null}）
     * @param cursorId 上一页最后一条记录的主键游标（首页传 {@code null}）
     * @param limit 每页最大条数
     */
    KeysetPage listBySupplierKeyset(
            String supplierId,
            FulfillmentDispatchState state,
            Instant cursorUpdatedAt,
            String cursorId,
            int limit);

    /**
     * 按商家视角游标分页查询派单（命中 {@code ix_dispatch_merchant_state_created}）。
     *
     * @param merchantId 商家 ID（必填）
     * @param state 派单状态过滤（可空；为空时查询该商家全部状态）
     * @param cursorCreatedAt 上一页最后一条记录的创建时间游标（首页传 {@code null}）
     * @param cursorId 上一页最后一条记录的主键游标（首页传 {@code null}）
     * @param limit 每页最大条数
     */
    KeysetPage listByMerchantKeyset(
            String merchantId,
            FulfillmentDispatchState state,
            Instant cursorCreatedAt,
            String cursorId,
            int limit);

    /** 基于 {@code (timestamp DESC, id DESC)} 复合游标的稳定分页结果。 */
    record KeysetPage(
            List<FulfillmentDispatch> items,
            Instant nextCursorTime,
            String nextCursorId,
            boolean hasMore) {
        public KeysetPage {
            Objects.requireNonNull(items, "items");
            items = List.copyOf(items);
            if (hasMore && (nextCursorTime == null || nextCursorId == null || nextCursorId.isBlank())) {
                throw new IllegalArgumentException("存在下一页时游标时间与游标主键均不能为空");
            }
            if (!hasMore) {
                nextCursorTime = null;
                nextCursorId = null;
            }
        }

        /** 构造空分页结果。 */
        public static KeysetPage empty() {
            return new KeysetPage(List.of(), null, null, false);
        }
    }
}
