package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.StockReservationLineRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.StockReservationRow;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 库存预占主子表受控 MyBatis Mapper（显式 FOR UPDATE、乐观锁与单向状态机迁移守卫）。 */
public interface StockReservationMapper {
    @Select("""
            SELECT id, version, owner_id, merchant_id, expires_at, state
            FROM stock_reservation
            WHERE id = #{id}
            """)
    StockReservationRow selectById(@Param("id") String id);

    @Select("""
            SELECT id, version, owner_id, merchant_id, expires_at, state
            FROM stock_reservation
            WHERE id = #{id}
            FOR UPDATE
            """)
    StockReservationRow selectByIdForUpdate(@Param("id") String id);

    @Select("""
            SELECT reservation_id, stock_id, quantity
            FROM stock_reservation_line
            WHERE reservation_id = #{reservationId}
            ORDER BY stock_id ASC
            """)
    List<StockReservationLineRow> selectLinesByReservationId(@Param("reservationId") String reservationId);

    /** 仅在调用方 REPEATABLE READ 旧快照读不到子表行时的当前读回退语句，避免常规路径施加间隙锁。 */
    @Select("""
            SELECT reservation_id, stock_id, quantity
            FROM stock_reservation_line
            WHERE reservation_id = #{reservationId}
            ORDER BY stock_id ASC
            FOR UPDATE
            """)
    List<StockReservationLineRow> selectLinesByReservationIdForUpdate(@Param("reservationId") String reservationId);

    @Select("""
            <script>
            SELECT reservation_id, stock_id, quantity
            FROM stock_reservation_line
            WHERE reservation_id IN
            <foreach collection="reservationIds" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            ORDER BY reservation_id ASC, stock_id ASC
            </script>
            """)
    List<StockReservationLineRow> selectLinesByReservationIds(@Param("reservationIds") List<String> reservationIds);

    /** 扫描严格超时未终结预占单（expires_at < now），命中 ix_stock_reservation_state_expires(state, expires_at, id)。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, expires_at, state
            FROM stock_reservation
            WHERE state = 'RESERVED'
              AND expires_at < #{now}
            ORDER BY expires_at ASC, id ASC
            LIMIT #{limit}
            """)
    List<StockReservationRow> selectExpiredActiveReservations(
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);

    @Insert("""
            INSERT INTO stock_reservation (
                id, version, owner_id, merchant_id, expires_at, state, created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{ownerId}, #{merchantId}, #{expiresAt}, #{state},
                CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
            )
            """)
    int insertReservation(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("state") String state);

    @Insert("""
            <script>
            INSERT INTO stock_reservation_line (reservation_id, stock_id, quantity)
            VALUES
            <foreach collection="lines" item="item" separator=",">
                (#{item.reservationId}, #{item.stockId}, #{item.quantity})
            </foreach>
            </script>
            """)
    int insertLines(@Param("lines") List<StockReservationLineRow> lines);

    /**
     * 显式乐观锁 + 单向状态机守卫更新：仅允许从 RESERVED 迁移（至 CONFIRMED / RELEASED 或顺延 expires_at），
     * 终态记录在数据库层严格不可再次变更。
     */
    @Update("""
            UPDATE stock_reservation
            SET expires_at = #{expiresAt},
                state = #{state},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = #{id}
              AND version = #{expectedVersion}
              AND state = 'RESERVED'
            """)
    int updateReservationOptimistic(
            @Param("id") String id,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("state") String state,
            @Param("expectedVersion") long expectedVersion);
}
