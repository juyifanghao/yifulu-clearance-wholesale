package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.domain.operations.adapter.repository.AppointmentRelationalRepository;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/** 清仓现场看货预约单受控原生 MyBatis 仓储适配器（对应 appointment 表）。 */
public final class MyBatisAppointmentRelationalRepository implements AppointmentRelationalRepository {
    private final SpringMyBatisTx tx;
    private final Clock clock;

    public MyBatisAppointmentRelationalRepository(SqlSessionFactory sessionFactory) {
        this(SpringMyBatisTx.of(sessionFactory), Clock.systemUTC());
    }

    public MyBatisAppointmentRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory), Clock.systemUTC());
    }

    public MyBatisAppointmentRelationalRepository(SpringMyBatisTx tx) {
        this(tx, Clock.systemUTC());
    }

    public MyBatisAppointmentRelationalRepository(
            SpringMyBatisTx tx, FieldCryptoSupport cryptoSupport) {
        this(tx, Clock.systemUTC());
    }

    public MyBatisAppointmentRelationalRepository(SpringMyBatisTx tx, Clock clock) {
        this.tx = Objects.requireNonNull(tx, "tx");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    public MyBatisAppointmentRelationalRepository(
            SpringMyBatisTx tx, FieldCryptoSupport cryptoSupport, Clock clock) {
        this(tx, clock);
    }

    @Override
    public Optional<Appointment> findById(String appointmentId) {
        if (TradeMyBatisSupport.isBlank(appointmentId)) {
            return Optional.empty();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            AppointmentRow row = session.getMapper(AppointmentMapper.class).selectById(appointmentId);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    public Optional<Appointment> findByIdForUpdate(String appointmentId) {
        return TradeMyBatisSupport.inActiveWriteSession(tx, session -> {
            if (TradeMyBatisSupport.isBlank(appointmentId)) {
                return Optional.empty();
            }
            AppointmentRow row = session.getMapper(AppointmentMapper.class).selectByIdForUpdate(appointmentId);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<Appointment> findByIdAndMerchantId(String appointmentId, String merchantId) {
        if (TradeMyBatisSupport.isBlank(appointmentId) || TradeMyBatisSupport.isBlank(merchantId)) {
            return Optional.empty();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            AppointmentRow row = session.getMapper(AppointmentMapper.class)
                    .selectByIdAndMerchantId(appointmentId, merchantId);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<Appointment> findByIdAndOwnerId(String appointmentId, String ownerId) {
        if (TradeMyBatisSupport.isBlank(appointmentId) || TradeMyBatisSupport.isBlank(ownerId)) {
            return Optional.empty();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            AppointmentRow row = session.getMapper(AppointmentMapper.class)
                    .selectByIdAndOwnerId(appointmentId, ownerId);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public void insert(Appointment appointment) {
        Objects.requireNonNull(appointment, "appointment");
        LocalDateTime now = TradeMyBatisSupport.nowUtc(clock);
        AppointmentRow row = new AppointmentRow(
                appointment.id(),
                appointment.version(),
                appointment.ownerId(),
                appointment.merchantId(),
                appointment.lotId(),
                TradeMyBatisSupport.toUtcDateTime(appointment.requestedAt()),
                TradeMyBatisSupport.nonNull(appointment.message()),
                appointment.state(),
                appointment.reply(),
                TradeMyBatisSupport.nonNull(appointment.contactPhone()),
                now);
        TradeMyBatisSupport.inWriteSession(tx, session -> {
            session.getMapper(AppointmentMapper.class).insert(row);
            return null;
        });
    }

    @Override
    public void updateWithOptimisticLock(Appointment appointment, long expectedVersion) {
        Objects.requireNonNull(appointment, "appointment");
        TradeMyBatisSupport.requireValidExpectedVersion(expectedVersion);
        LocalDateTime now = TradeMyBatisSupport.nowUtc(clock);
        TradeMyBatisSupport.inWriteSession(tx, session -> {
            int affected = session.getMapper(AppointmentMapper.class).updateOptimistic(
                    appointment.id(),
                    TradeMyBatisSupport.toUtcDateTime(appointment.requestedAt()),
                    TradeMyBatisSupport.nonNull(appointment.message()),
                    appointment.state(),
                    appointment.reply(),
                    TradeMyBatisSupport.nonNull(appointment.contactPhone()),
                    now,
                    expectedVersion);
            if (affected == 0) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            return null;
        });
    }

    @Override
    public List<Appointment> listByMerchantAndState(String merchantId, AppointmentState state, int limit) {
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        if (TradeMyBatisSupport.isBlank(merchantId)) {
            return List.of();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            AppointmentMapper mapper = session.getMapper(AppointmentMapper.class);
            List<AppointmentRow> rows = state == null
                    ? mapper.selectByMerchant(merchantId, checkedLimit)
                    : mapper.selectByMerchantAndState(merchantId, state.name(), checkedLimit);
            return toDomainList(rows);
        });
    }

    @Override
    public List<Appointment> listByOwnerAndState(String ownerId, AppointmentState state, int limit) {
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        if (TradeMyBatisSupport.isBlank(ownerId)) {
            return List.of();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            AppointmentMapper mapper = session.getMapper(AppointmentMapper.class);
            List<AppointmentRow> rows = state == null
                    ? mapper.selectByOwner(ownerId, checkedLimit)
                    : mapper.selectByOwnerAndState(ownerId, state.name(), checkedLimit);
            return toDomainList(rows);
        });
    }

    private static List<Appointment> toDomainList(List<AppointmentRow> rows) {
        var result = new ArrayList<Appointment>(rows.size());
        for (AppointmentRow row : rows) {
            result.add(toDomain(row));
        }
        return List.copyOf(result);
    }

    public static Appointment toDomain(AppointmentRow row) {
        return new Appointment(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.lotId(),
                TradeMyBatisSupport.toInstant(row.requestedAt()),
                row.message(),
                row.state(),
                row.reply(),
                row.contactPhone() == null ? "" : row.contactPhone());
    }
}
