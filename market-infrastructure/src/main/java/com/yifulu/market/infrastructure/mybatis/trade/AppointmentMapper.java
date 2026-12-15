package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 清仓现场看货预约单受控原生 MyBatis Mapper（对应 appointment）。 */
public interface AppointmentMapper {

    /** 按主键 ID 点查预约单（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, requested_at,
                   message, state, reply, contact_phone, updated_at
            FROM appointment
            WHERE id = #{id}
            """)
    AppointmentRow selectById(@Param("id") String id);

    /** 按主键与商家 ID 联合点查，显式防止跨商家越权（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, requested_at,
                   message, state, reply, contact_phone, updated_at
            FROM appointment
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    AppointmentRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    /** 按主键与买家 ID 联合点查，显式防止跨买家越权（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, requested_at,
                   message, state, reply, contact_phone, updated_at
            FROM appointment
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    AppointmentRow selectByIdAndOwnerId(
            @Param("id") String id,
            @Param("ownerId") String ownerId);

    /** 写入预约单。 */
    @Insert("""
            INSERT INTO appointment (
                id, version, owner_id, merchant_id, lot_id, requested_at,
                message, state, reply, contact_phone, updated_at
            ) VALUES (
                #{row.id}, #{row.version}, #{row.ownerId}, #{row.merchantId}, #{row.lotId},
                #{row.requestedAt}, #{row.message}, #{row.state}, #{row.reply}, #{row.contactPhone}, #{row.updatedAt}
            )
            """)
    int insert(@Param("row") AppointmentRow row);

    /** 显式乐观锁更新预约单状态与商家回复（命中 PRIMARY）。 */
    @Update("""
            UPDATE appointment
            SET version = version + 1,
                requested_at = #{requestedAt},
                message = #{message},
                state = #{state},
                reply = #{reply},
                contact_phone = #{contactPhone},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateOptimistic(
            @Param("id") String id,
            @Param("requestedAt") LocalDateTime requestedAt,
            @Param("message") String message,
            @Param("state") String state,
            @Param("reply") String reply,
            @Param("contactPhone") String contactPhone,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 按商家与状态倒序查询预约单列表（命中 ix_appointment_merchant_state）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, requested_at,
                   message, state, reply, contact_phone, updated_at
            FROM appointment
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY requested_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AppointmentRow> selectByMerchantAndState(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 按商家倒序查询全部状态预约单列表（命中 ix_appointment_merchant_state 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, requested_at,
                   message, state, reply, contact_phone, updated_at
            FROM appointment
            WHERE merchant_id = #{merchantId}
            ORDER BY requested_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AppointmentRow> selectByMerchant(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 按买家与状态倒序查询预约单列表（命中 ix_appointment_owner_state）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, requested_at,
                   message, state, reply, contact_phone, updated_at
            FROM appointment
            WHERE owner_id = #{ownerId}
              AND state = #{state}
            ORDER BY requested_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AppointmentRow> selectByOwnerAndState(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 按买家倒序查询全部状态预约单列表（命中 ix_appointment_owner_state 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, requested_at,
                   message, state, reply, contact_phone, updated_at
            FROM appointment
            WHERE owner_id = #{ownerId}
            ORDER BY requested_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AppointmentRow> selectByOwner(
            @Param("ownerId") String ownerId,
            @Param("limit") int limit);
}
