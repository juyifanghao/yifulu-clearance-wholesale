package com.yifulu.market.domain.fulfillment.adapter.repository;

import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * 物流/自提包裹（{@link Shipment}）关系型仓储端口。
 *
 * <p>维护 {@code shipment} 主表与 {@code shipment_line} 明细子表原子一致性，
 * 通过 {@code ix_shipment_supplier_state_updated} 根治供应商视角全库扫包裹瓶颈，
 * 并显式强制商家、买家与代发供应商三方视角隔离。
 */
public interface ShipmentRelationalRepository {

    /** 按包裹主键查询完整聚合（单快照读取主表与明细子表）。 */
    Optional<Shipment> findById(String shipmentId);

    /** 按包裹主键执行悲观当前读锁定（主表与 {@code shipment_line} 同为 {@code FOR UPDATE}）。 */
    Optional<Shipment> findByIdForUpdate(String shipmentId);

    /** 按包裹主键与所属商家联合点查，跨商家访问显式返回空结果。 */
    Optional<Shipment> findByIdAndMerchantId(String shipmentId, String merchantId);

    /** 按包裹主键与买方用户联合点查，跨买家访问显式返回空结果。 */
    Optional<Shipment> findByIdAndOwnerId(String shipmentId, String ownerId);

    /** 按包裹主键与代发供应商联合点查，跨供应商或空供应商入参显式返回空结果。 */
    Optional<Shipment> findByIdAndSupplierId(String shipmentId, String supplierId);

    /** 按订单 ID 查询全部关联包裹（命中 {@code ix_shipment_order_id}）。 */
    List<Shipment> listByOrderId(String orderId);

    /** 按代发派单 ID 查询全部关联包裹（命中 {@code ix_shipment_dispatch_id}）。 */
    List<Shipment> listByDispatchId(String dispatchId);

    /** 按供应商视角游标分页查询包裹（命中 {@code ix_shipment_supplier_state_updated}）。 */
    KeysetPage listBySupplierKeyset(
            String supplierId,
            ShipmentState state,
            Instant cursorUpdatedAt,
            String cursorId,
            int limit);

    /** 按商家视角游标分页查询包裹（命中 {@code ix_shipment_merchant_state_created}）。 */
    KeysetPage listByMerchantKeyset(
            String merchantId,
            ShipmentState state,
            Instant cursorCreatedAt,
            String cursorId,
            int limit);

    /** 按买家视角游标分页查询包裹（命中 {@code ix_shipment_owner_state_created}）。 */
    KeysetPage listByOwnerKeyset(
            String ownerId,
            ShipmentState state,
            Instant cursorCreatedAt,
            String cursorId,
            int limit);

    /** 写入新包裹及其明细子表（满足 {@code ck_shipment_correction} 与 {@code ck_shipment_line_conservation}）。 */
    void insert(Shipment shipment);

    /** 基于显式预期版本号执行乐观锁更新，并同事务同步 {@code shipment_line} 明细子表。 */
    void updateWithOptimisticLock(Shipment shipment, long expectedVersion);

    /** 基于 {@code (timestamp DESC, id DESC)} 复合游标的稳定分页结果。 */
    record KeysetPage(
            List<Shipment> items,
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
