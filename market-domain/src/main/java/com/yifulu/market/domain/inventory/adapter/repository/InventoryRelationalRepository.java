package com.yifulu.market.domain.inventory.adapter.repository;

import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import java.time.Instant;
import java.util.Map;

/**
 * 业务域 #3 实物库存与库存预占关系型仓储聚合入口（纯领域契约，零框架/SQL 依赖）。
 *
 * <p>提供底层库存与预占单仓储，以及原子库存预占、付款确认扣减、超时/取消释放闭环方法，
 * 保障库存三量守恒（{@code on_hand >= reserved >= 0}、{@code refund_restock_quota <= sold}）与
 * 预占状态机单向迁移（{@code RESERVED -> CONFIRMED | RELEASED}）。
 */
public interface InventoryRelationalRepository {
    InventoryItemRelationalRepository items();

    StockReservationRelationalRepository reservations();

    /**
     * 原子预占库存闭环：按库存 ID 升序执行行级悲观锁（{@code FOR UPDATE}），
     * 校验归属商家、可用库存量与三量守恒，乐观锁累加 {@code reserved} 并写入预占单主子表。
     */
    StockReservation reserveStock(
            String reservationId,
            String ownerId,
            String merchantId,
            Map<String, Integer> quantities,
            Instant expiresAt);

    /**
     * 原子确认预占闭环：悲观锁预占单确保仅允许 {@code RESERVED -> CONFIRMED} 单向迁移（禁止重复确认），
     * 按库存 ID 升序加锁同步扣减 {@code onHand}、扣减 {@code reserved}、累加 {@code sold}。
     */
    StockReservation confirmReservation(String reservationId);

    /**
     * 原子释放预占闭环：悲观锁预占单确保仅允许 {@code RESERVED -> RELEASED} 单向迁移（禁止重复释放），
     * 按库存 ID 升序加锁归还 {@code reserved}。
     */
    StockReservation releaseReservation(String reservationId);
}
