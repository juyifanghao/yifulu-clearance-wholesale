package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import java.util.List;
import java.util.Optional;

/** 清仓现场看货预约单纯领域关系型仓储端口（对应 appointment 表）。 */
public interface AppointmentRelationalRepository {
    /** 按主键 ID 查询预约单。 */
    Optional<Appointment> findById(String appointmentId);

    /** 按主键 ID 与商家 ID 联合查询，显式阻断跨商家越权访问。 */
    Optional<Appointment> findByIdAndMerchantId(String appointmentId, String merchantId);

    /** 按主键 ID 与买家 ID 联合查询，显式阻断跨买家越权访问。 */
    Optional<Appointment> findByIdAndOwnerId(String appointmentId, String ownerId);

    /** 写入预约单（含 message_enc 与 reply_enc 主键绑定 AAD 加密）。 */
    void insert(Appointment appointment);

    /** 基于显式乐观锁更新预约单；版本不匹配抛 VERSION_CONFLICT。 */
    void updateWithOptimisticLock(Appointment appointment, long expectedVersion);

    /** 按商家与可选状态倒序查询预约单列表（命中 ix_appointment_merchant_state）。 */
    List<Appointment> listByMerchantAndState(String merchantId, AppointmentState state, int limit);

    /** 按买家与可选状态倒序查询预约单列表（命中 ix_appointment_owner_state）。 */
    List<Appointment> listByOwnerAndState(String ownerId, AppointmentState state, int limit);
}
