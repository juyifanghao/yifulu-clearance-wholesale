package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.inventory.adapter.repository.InventoryItemRelationalRepository;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.infrastructure.adapter.repository.BatchInventoryMovementRepository.OptimisticInventoryUpdate;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.InventoryItemMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.InventoryItemOptimisticUpdate;
import com.yifulu.market.infrastructure.mybatis.catalog.row.InventoryItemRow;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSession;

/**
 * 实物库存关系型 MyBatis 仓储实现。
 *
 * <p>彻底剔除历史 {@code legacyStocktake} / {@code frozenLegacyRestockQuota} 字段，
 * 提供单条与按主键升序批量 {@code SELECT ... FOR UPDATE} 悲观行锁及显式乐观锁更新。
 */
public final class MyBatisInventoryItemRelationalRepository implements InventoryItemRelationalRepository {
    private static final int BATCH_SIZE = 200;

    private final InventoryItemMapper mapper;

    public MyBatisInventoryItemRelationalRepository(SqlSession sqlSession) {
        Objects.requireNonNull(sqlSession, "sqlSession");
        this.mapper = sqlSession.getMapper(InventoryItemMapper.class);
    }

    @Override
    public Optional<InventoryItem> findById(String inventoryId) {
        String normalizedId = Checks.text(inventoryId, "INVENTORY_ID", 80);
        InventoryItemRow row = mapper.selectById(normalizedId);
        return row == null ? Optional.empty() : Optional.of(toDomain(row));
    }

    @Override
    public Optional<InventoryItem> findByIdForUpdate(String inventoryId) {
        String normalizedId = Checks.text(inventoryId, "INVENTORY_ID", 80);
        InventoryItemRow row = mapper.selectByIdForUpdate(normalizedId);
        return row == null ? Optional.empty() : Optional.of(toDomain(row));
    }

    @Override
    public List<InventoryItem> findByIdsForUpdate(List<String> inventoryIds) {
        Objects.requireNonNull(inventoryIds, "inventoryIds");
        if (inventoryIds.isEmpty()) {
            return List.of();
        }
        // 强制去重并按主键升序排列后再进入 SELECT ... ORDER BY id ASC FOR UPDATE，杜绝多商品并发交叉死锁。
        List<String> sortedIds = inventoryIds.stream()
                .map(id -> Checks.text(id, "INVENTORY_ID", 80))
                .distinct()
                .sorted()
                .toList();
        return mapper.selectByIdsForUpdate(sortedIds).stream()
                .map(MyBatisInventoryItemRelationalRepository::toDomain)
                .toList();
    }

    @Override
    public InventoryItem insert(InventoryItem item) {
        validateRelationalInvariants(item);
        mapper.insertItem(
                item.id(),
                item.version(),
                item.merchantId(),
                item.onHand(),
                item.reserved(),
                item.sold(),
                UtcDateTimeCodec.toTinyInt(item.replenishable()),
                item.refundRestockQuota());
        return new InventoryItem(
                item.id(),
                item.version(),
                item.merchantId(),
                item.onHand(),
                item.reserved(),
                item.sold(),
                item.replenishable(),
                item.refundRestockQuota());
    }

    @Override
    public InventoryItem updateWithOptimisticLock(InventoryItem item, long expectedVersion) {
        validateRelationalInvariants(item);
        int updated = mapper.updateItemOptimistic(
                item.id(),
                item.onHand(),
                item.reserved(),
                item.sold(),
                UtcDateTimeCodec.toTinyInt(item.replenishable()),
                item.refundRestockQuota(),
                expectedVersion);
        if (updated == 0) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        return new InventoryItem(
                item.id(),
                expectedVersion + 1,
                item.merchantId(),
                item.onHand(),
                item.reserved(),
                item.sold(),
                item.replenishable(),
                item.refundRestockQuota());
    }

    /** 单句参数化 CASE WHEN 批量乐观锁更新（分块上限 200 条），强断言受影响行数等于批次大小。 */
    public void updateBatchWithOptimisticLock(List<OptimisticInventoryUpdate> updates) {
        Objects.requireNonNull(updates, "updates");
        if (updates.isEmpty()) {
            return;
        }
        var rows = new ArrayList<InventoryItemOptimisticUpdate>(updates.size());
        for (OptimisticInventoryUpdate update : updates) {
            Objects.requireNonNull(update, "update");
            InventoryItem item = update.next();
            validateRelationalInvariants(item);
            rows.add(new InventoryItemOptimisticUpdate(
                    item.id(),
                    item.onHand(),
                    item.reserved(),
                    item.sold(),
                    UtcDateTimeCodec.toTinyInt(item.replenishable()),
                    item.refundRestockQuota(),
                    update.expectedVersion()));
        }
        for (int start = 0; start < rows.size(); start += BATCH_SIZE) {
            List<InventoryItemOptimisticUpdate> chunk = rows.subList(start, Math.min(start + BATCH_SIZE, rows.size()));
            int affected = mapper.updateItemsOptimisticBatch(chunk);
            if (affected != chunk.size()) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
        }
    }

    @Override
    public List<InventoryItem> listLowStockByMerchant(String merchantId, int threshold, int limit) {
        String normalizedMerchant = Checks.text(merchantId, "MERCHANT_ID", 80);
        if (threshold < 0) {
            throw new IllegalArgumentException("threshold 不能为负数");
        }
        if (limit < 1 || limit > 200) {
            throw new IllegalArgumentException("limit 必须在 1..200 之间");
        }
        return mapper.selectLowStockByMerchant(normalizedMerchant, threshold, limit).stream()
                .map(MyBatisInventoryItemRelationalRepository::toDomain)
                .toList();
    }

    private static void validateRelationalInvariants(InventoryItem item) {
        Objects.requireNonNull(item, "item");
        Checks.text(item.id(), "INVENTORY_ID", 80);
        Checks.text(item.merchantId(), "MERCHANT_ID", 80);
        BusinessException.require(
                item.onHand() >= 0
                        && item.reserved() >= 0
                        && item.reserved() <= item.onHand()
                        && item.sold() >= 0
                        && item.refundRestockQuota() >= 0
                        && item.refundRestockQuota() <= item.sold(),
                InventoryErrorCode.INVENTORY_INVARIANT);
    }

    public static InventoryItem toDomain(InventoryItemRow row) {
        return new InventoryItem(
                row.id(),
                row.version(),
                row.merchantId(),
                row.onHand(),
                row.reserved(),
                row.sold(),
                row.replenishable(),
                row.refundRestockQuota());
    }
}
