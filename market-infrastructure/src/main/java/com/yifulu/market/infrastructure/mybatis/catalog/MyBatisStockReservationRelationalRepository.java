package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.inventory.adapter.repository.StockReservationRelationalRepository;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.inventory.model.valobj.StockReservationState;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.StockReservationMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.StockReservationLineRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.StockReservationRow;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import org.apache.ibatis.exceptions.PersistenceException;
import org.apache.ibatis.session.SqlSession;

/** 库存预占单主子表关系型 MyBatis 仓储实现（彻底剔除 legacy stocktakeCandidates）。 */
public final class MyBatisStockReservationRelationalRepository implements StockReservationRelationalRepository {
    private final StockReservationMapper mapper;

    public MyBatisStockReservationRelationalRepository(SqlSession sqlSession) {
        Objects.requireNonNull(sqlSession, "sqlSession");
        this.mapper = sqlSession.getMapper(StockReservationMapper.class);
    }

    @Override
    public Optional<StockReservation> findById(String reservationId) {
        String normalizedId = Checks.text(reservationId, "RESERVATION_ID", 80);
        StockReservationRow row = mapper.selectById(normalizedId);
        return row == null ? Optional.empty() : Optional.of(hydrate(row));
    }

    @Override
    public Optional<StockReservation> findByIdForUpdate(String reservationId) {
        String normalizedId = Checks.text(reservationId, "RESERVATION_ID", 80);
        StockReservationRow row = mapper.selectByIdForUpdate(normalizedId);
        return row == null ? Optional.empty() : Optional.of(hydrateForUpdate(row));
    }

    @Override
    public Optional<StockReservation> findByOrderId(String orderId) {
        String normalizedOrderId = Checks.text(orderId, "ORDER_ID", 80);
        return findById(normalizedOrderId);
    }

    @Override
    public StockReservation insert(StockReservation reservation) {
        validateRelationalInvariants(reservation);
        try {
            mapper.insertReservation(
                    reservation.id(),
                    reservation.version(),
                    reservation.ownerId(),
                    reservation.merchantId(),
                    UtcDateTimeCodec.toUtcDateTime(reservation.expiresAt()),
                    reservation.state());
            mapper.insertLines(toLineRows(reservation.id(), reservation.quantities()));
        } catch (PersistenceException ex) {
            if (UtcDateTimeCodec.isIntegrityConstraintViolation(ex)) {
                throw new BusinessException(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT);
            }
            throw ex;
        }
        return new StockReservation(
                reservation.id(),
                reservation.version(),
                reservation.ownerId(),
                reservation.merchantId(),
                reservation.quantities(),
                UtcDateTimeCodec.truncateToMillis(reservation.expiresAt()),
                reservation.state());
    }

    @Override
    public StockReservation updateWithOptimisticLock(StockReservation reservation, long expectedVersion) {
        validateRelationalInvariants(reservation);
        int updated = mapper.updateReservationOptimistic(
                reservation.id(),
                UtcDateTimeCodec.toUtcDateTime(reservation.expiresAt()),
                reservation.state(),
                expectedVersion);
        if (updated == 0) {
            // 使用 FOR UPDATE 当前读规避 REPEATABLE READ 快照陈旧，准确区分终态重复迁移与普通版本冲突。
            StockReservationRow current = mapper.selectByIdForUpdate(reservation.id());
            if (current != null && StockReservationState.parse(current.state()).isTerminal()) {
                throw new BusinessException(InventoryErrorCode.RESERVATION_NOT_ACTIVE);
            }
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        return new StockReservation(
                reservation.id(),
                expectedVersion + 1,
                reservation.ownerId(),
                reservation.merchantId(),
                reservation.quantities(),
                UtcDateTimeCodec.truncateToMillis(reservation.expiresAt()),
                reservation.state());
    }

    @Override
    public List<StockReservation> listExpiredActiveReservations(Instant now, int limit) {
        Objects.requireNonNull(now, "now");
        if (limit < 1 || limit > 200) {
            throw new IllegalArgumentException("limit 必须在 1..200 之间");
        }
        List<StockReservationRow> rows = mapper.selectExpiredActiveReservations(
                UtcDateTimeCodec.toUtcDateTime(now), limit);
        if (rows.isEmpty()) {
            return List.of();
        }
        List<String> reservationIds = rows.stream().map(StockReservationRow::id).toList();
        Map<String, Map<String, Integer>> linesByReservation = groupLines(
                mapper.selectLinesByReservationIds(reservationIds));
        var result = new ArrayList<StockReservation>(rows.size());
        for (StockReservationRow row : rows) {
            Map<String, Integer> quantities = linesByReservation.getOrDefault(row.id(), Map.of());
            result.add(toDomain(row, quantities));
        }
        return List.copyOf(result);
    }

    private StockReservation hydrate(StockReservationRow row) {
        return hydrateWithLines(row, mapper.selectLinesByReservationId(row.id()));
    }

    private StockReservation hydrateForUpdate(StockReservationRow row) {
        // stock_reservation_line 与主表在同一 reserveStock 事务内原子写入且生命周期内严格不可变：
        // 优先走无锁 MVCC 快照读，避免非唯一前缀 (reservation_id) FOR UPDATE 施加间隙锁/supremum 锁，
        // 彻底消除 confirm/release 与并发 reserveStock 之间的跨表锁反转死锁；
        // 仅当调用方持有早于该预占提交的 REPEATABLE READ 旧 Read View 导致快照读为空时，再回退当前读。
        List<StockReservationLineRow> lines = mapper.selectLinesByReservationId(row.id());
        if (lines.isEmpty()) {
            lines = mapper.selectLinesByReservationIdForUpdate(row.id());
        }
        return hydrateWithLines(row, lines);
    }

    private static StockReservation hydrateWithLines(StockReservationRow row, List<StockReservationLineRow> lines) {
        var quantities = new TreeMap<String, Integer>();
        for (StockReservationLineRow line : lines) {
            quantities.put(line.stockId(), line.quantity());
        }
        return toDomain(row, quantities);
    }

    private static Map<String, Map<String, Integer>> groupLines(List<StockReservationLineRow> lines) {
        var grouped = new LinkedHashMap<String, TreeMap<String, Integer>>();
        for (StockReservationLineRow line : lines) {
            grouped.computeIfAbsent(line.reservationId(), ignored -> new TreeMap<>())
                    .put(line.stockId(), line.quantity());
        }
        var result = new LinkedHashMap<String, Map<String, Integer>>(grouped.size());
        grouped.forEach(result::put);
        return result;
    }

    private static List<StockReservationLineRow> toLineRows(String reservationId, Map<String, Integer> quantities) {
        var sorted = new TreeMap<>(quantities);
        var rows = new ArrayList<StockReservationLineRow>(sorted.size());
        sorted.forEach((stockId, qty) -> rows.add(new StockReservationLineRow(reservationId, stockId, qty)));
        return rows;
    }

    private static void validateRelationalInvariants(StockReservation reservation) {
        Objects.requireNonNull(reservation, "reservation");
        Checks.text(reservation.id(), "RESERVATION_ID", 80);
        Checks.text(reservation.ownerId(), "OWNER_ID", 80);
        Checks.text(reservation.merchantId(), "MERCHANT_ID", 80);
        Checks.notNull(reservation.expiresAt(), "EXPIRES_AT");
        // 彻底禁止历史 stocktakeCandidates 兼容字段进入 V2 关系表。
        BusinessException.require(
                reservation.stocktakeCandidates().isEmpty(),
                InventoryErrorCode.INVENTORY_INVARIANT);
    }

    private static StockReservation toDomain(StockReservationRow row, Map<String, Integer> quantities) {
        return new StockReservation(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                quantities,
                UtcDateTimeCodec.toUtcInstant(row.expiresAt()),
                row.state());
    }
}
