package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 清仓现场看货预约单受控原生 MyBatis Mapper（对应 appointment）。 */
public interface AppointmentMapper {

    /** 按主键 ID 点查预约单（命中 PRIMARY）。 */
    AppointmentRow selectById(@Param("id") String id);

    /** 按主键 ID 悲观行锁查询预约单（命中 PRIMARY）。 */
    AppointmentRow selectByIdForUpdate(@Param("id") String id);

    /** 按主键与商家 ID 联合点查，显式防止跨商家越权（命中 PRIMARY）。 */
    AppointmentRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    /** 按主键与买家 ID 联合点查，显式防止跨买家越权（命中 PRIMARY）。 */
    AppointmentRow selectByIdAndOwnerId(
            @Param("id") String id,
            @Param("ownerId") String ownerId);

    /** 写入预约单。 */
    int insert(@Param("row") AppointmentRow row);

    /** 显式乐观锁更新预约单状态与商家回复（命中 PRIMARY）。 */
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
    List<AppointmentRow> selectByMerchantAndState(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 按商家倒序查询全部状态预约单列表（命中 ix_appointment_merchant_state 前缀）。 */
    List<AppointmentRow> selectByMerchant(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 按买家与状态倒序查询预约单列表（命中 ix_appointment_owner_state）。 */
    List<AppointmentRow> selectByOwnerAndState(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 按买家倒序查询全部状态预约单列表（命中 ix_appointment_owner_state 前缀）。 */
    List<AppointmentRow> selectByOwner(
            @Param("ownerId") String ownerId,
            @Param("limit") int limit);
}
