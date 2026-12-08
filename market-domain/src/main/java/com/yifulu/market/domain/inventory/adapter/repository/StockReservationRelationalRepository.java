package com.yifulu.market.domain.inventory.adapter.repository;

import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * 库存预占单及其明细子表关系型仓储接口（纯领域契约，零框架依赖）。
 *
 * <p>彻底剔除历史 {@code stocktakeCandidates} 兼容字段，并强制状态机单向迁移
 * （{@code RESERVED -> CONFIRMED | RELEASED}，终态不可逆、禁止重复确认或重复释放）。
 */
public interface StockReservationRelationalRepository {
    /** 按预占主键查询（含明细行）。 */
    Optional<StockReservation> findById(String reservationId);

    /** 按预占主键悲观行锁查询（{@code SELECT ... FOR UPDATE}，含明细行）。 */
    Optional<StockReservation> findByIdForUpdate(String reservationId);

    /** 按订单 ID 查询关联预占单（与预占主键一一对应，含明细行）。 */
    Optional<StockReservation> findByOrderId(String orderId);

    /** 新增预占单主表与明细子表。 */
    StockReservation insert(StockReservation reservation);

    /**
     * 按乐观锁版本号更新未终结（{@code RESERVED}）预占单；
     * 若当前已处于终态则抛 {@code RESERVATION_NOT_ACTIVE}，若版本冲突则抛 {@code VERSION_CONFLICT}。
     */
    StockReservation updateWithOptimisticLock(StockReservation reservation, long expectedVersion);

    /**
     * 扫描已超时且仍处于活动预占状态（{@code RESERVED}）的预占单，
     * 命中 {@code ix_stock_reservation_state_expires(state, expires_at, id)} 索引。
     */
    List<StockReservation> listExpiredActiveReservations(Instant now, int limit);
}
