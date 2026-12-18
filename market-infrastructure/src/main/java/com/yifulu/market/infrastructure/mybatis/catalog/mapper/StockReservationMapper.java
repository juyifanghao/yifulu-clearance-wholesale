package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.StockReservationLineRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.StockReservationRow;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 库存预占主子表受控 MyBatis Mapper（显式 FOR UPDATE、乐观锁与单向状态机迁移守卫）。 */
public interface StockReservationMapper {
    StockReservationRow selectById(@Param("id") String id);

    StockReservationRow selectByIdForUpdate(@Param("id") String id);

    List<StockReservationLineRow> selectLinesByReservationId(@Param("reservationId") String reservationId);

    /** 仅在调用方 REPEATABLE READ 旧快照读不到子表行时的当前读回退语句，避免常规路径施加间隙锁。 */
    List<StockReservationLineRow> selectLinesByReservationIdForUpdate(@Param("reservationId") String reservationId);

    List<StockReservationLineRow> selectLinesByReservationIds(@Param("reservationIds") List<String> reservationIds);

    /** 扫描严格超时未终结预占单（expires_at &lt; now），命中 ix_stock_reservation_state_expires(state, expires_at, id)。 */
    List<StockReservationRow> selectExpiredActiveReservations(
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);

    int insertReservation(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("state") String state);

    int insertLines(@Param("lines") List<StockReservationLineRow> lines);

    /**
     * 显式乐观锁 + 单向状态机守卫更新：仅允许从 RESERVED 迁移（至 CONFIRMED / RELEASED 或顺延 expires_at），
     * 终态记录在数据库层严格不可再次变更。
     */
    int updateReservationOptimistic(
            @Param("id") String id,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("state") String state,
            @Param("expectedVersion") long expectedVersion);
}
