package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.inventory.adapter.repository.InventoryItemRelationalRepository;
import com.yifulu.market.domain.inventory.adapter.repository.InventoryRelationalRepository;
import com.yifulu.market.domain.inventory.adapter.repository.StockReservationRelationalRepository;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.inventory.model.valobj.StockReservationState;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import org.apache.ibatis.session.SqlSession;

/**
 * 业务域 #3 实物库存与预占原子闭环关系型 MyBatis 仓储适配器。
 *
 * <p>在同一 {@link SqlSession} 事务边界内协同执行：
 * <ul>
 *   <li>单品预占走 {@code findByIdForUpdate}，多品预占走按主键升序排序的 {@code findByIdsForUpdate}，杜绝超卖与交叉死锁；</li>
 *   <li>预占确认与释放先悲观锁预占单校验单向状态机（{@code RESERVED -> CONFIRMED | RELEASED}），
 *       再按库存主键升序加锁原子更新库存三量（{@code onHand} / {@code reserved} / {@code sold}）。</li>
 * </ul>
 */
public final class MyBatisInventoryRelationalRepository implements InventoryRelationalRepository {
    private final InventoryItemRelationalRepository items;
    private final StockReservationRelationalRepository reservations;

    public MyBatisInventoryRelationalRepository(SqlSession sqlSession) {
        Objects.requireNonNull(sqlSession, "sqlSession");
        this.items = new MyBatisInventoryItemRelationalRepository(sqlSession);
        this.reservations = new MyBatisStockReservationRelationalRepository(sqlSession);
    }

    @Override
    public InventoryItemRelationalRepository items() {
        return items;
    }

    @Override
    public StockReservationRelationalRepository reservations() {
        return reservations;
    }

    @Override
    public StockReservation reserveStock(
            String reservationId,
            String ownerId,
            String merchantId,
            Map<String, Integer> quantities,
            Instant expiresAt) {
        String normalizedResId = Checks.text(reservationId, "RESERVATION_ID", 80);
        String normalizedOwnerId = Checks.text(ownerId, "OWNER_ID", 80);
        String normalizedMerchantId = Checks.text(merchantId, "MERCHANT_ID", 80);
        Checks.notNull(expiresAt, "EXPIRES_AT");
        TreeMap<String, Integer> sortedQuantities = normalizeQuantities(quantities);
        List<InventoryItem> lockedItems = lockInventoryItemsOrdered(List.copyOf(sortedQuantities.keySet()));
        List<ItemMutation> mutations = prepareReserveMutations(lockedItems, normalizedMerchantId, sortedQuantities);
        applyMutations(mutations);
        var reservation = new StockReservation(
                normalizedResId,
                0L,
                normalizedOwnerId,
                normalizedMerchantId,
                sortedQuantities,
                expiresAt,
                StockReservationState.RESERVED.name());
        return reservations.insert(reservation);
    }

    @Override
    public StockReservation confirmReservation(String reservationId) {
        StockReservation lockedReservation = reservations.findByIdForUpdate(reservationId)
                .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
        StockReservation confirmed = lockedReservation.confirm();
        List<InventoryItem> lockedItems = lockInventoryItemsOrdered(
                List.copyOf(lockedReservation.quantities().keySet()));
        List<ItemMutation> mutations = prepareConfirmMutations(lockedItems, lockedReservation.quantities());
        applyMutations(mutations);
        return reservations.updateWithOptimisticLock(confirmed, lockedReservation.version());
    }

    @Override
    public StockReservation releaseReservation(String reservationId) {
        StockReservation lockedReservation = reservations.findByIdForUpdate(reservationId)
                .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
        StockReservation released = lockedReservation.release();
        List<InventoryItem> lockedItems = lockInventoryItemsOrdered(
                List.copyOf(lockedReservation.quantities().keySet()));
        List<ItemMutation> mutations = prepareReleaseMutations(lockedItems, lockedReservation.quantities());
        applyMutations(mutations);
        return reservations.updateWithOptimisticLock(released, lockedReservation.version());
    }

    private List<ItemMutation> prepareReserveMutations(
            List<InventoryItem> lockedItems,
            String merchantId,
            Map<String, Integer> quantities) {
        var mutations = new ArrayList<ItemMutation>(lockedItems.size());
        for (InventoryItem locked : lockedItems) {
            Integer quantity = quantities.get(locked.id());
            BusinessException.require(quantity != null, CommonErrorCode.NOT_FOUND);
            BusinessException.require(merchantId.equals(locked.merchantId()), CommonErrorCode.FORBIDDEN);
            mutations.add(new ItemMutation(locked.version(), locked.reserve(quantity)));
        }
        return mutations;
    }

    private List<ItemMutation> prepareConfirmMutations(
            List<InventoryItem> lockedItems,
            Map<String, Integer> quantities) {
        var mutations = new ArrayList<ItemMutation>(lockedItems.size());
        for (InventoryItem locked : lockedItems) {
            Integer quantity = quantities.get(locked.id());
            BusinessException.require(quantity != null, CommonErrorCode.NOT_FOUND);
            mutations.add(new ItemMutation(locked.version(), locked.confirm(quantity)));
        }
        return mutations;
    }

    private List<ItemMutation> prepareReleaseMutations(
            List<InventoryItem> lockedItems,
            Map<String, Integer> quantities) {
        var mutations = new ArrayList<ItemMutation>(lockedItems.size());
        for (InventoryItem locked : lockedItems) {
            Integer quantity = quantities.get(locked.id());
            BusinessException.require(quantity != null, CommonErrorCode.NOT_FOUND);
            mutations.add(new ItemMutation(locked.version(), locked.release(quantity)));
        }
        return mutations;
    }

    private void applyMutations(List<ItemMutation> mutations) {
        for (ItemMutation mutation : mutations) {
            items.updateWithOptimisticLock(mutation.nextItem(), mutation.expectedVersion());
        }
    }

    private record ItemMutation(long expectedVersion, InventoryItem nextItem) {}

    private List<InventoryItem> lockInventoryItemsOrdered(List<String> sortedStockIds) {
        if (sortedStockIds.size() == 1) {
            InventoryItem single = items.findByIdForUpdate(sortedStockIds.get(0))
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
            return List.of(single);
        }
        List<InventoryItem> lockedItems = items.findByIdsForUpdate(sortedStockIds);
        BusinessException.require(lockedItems.size() == sortedStockIds.size(), CommonErrorCode.NOT_FOUND);
        return lockedItems;
    }

    private static TreeMap<String, Integer> normalizeQuantities(Map<String, Integer> quantities) {
        BusinessException.require(quantities != null && !quantities.isEmpty(), InventoryErrorCode.EMPTY_RESERVATION);
        var sorted = new TreeMap<String, Integer>();
        for (var entry : quantities.entrySet()) {
            String stockId = Checks.text(entry.getKey(), "INVENTORY_ID", 80);
            int quantity = Checks.qty(entry.getValue());
            BusinessException.require(sorted.put(stockId, quantity) == null, InventoryErrorCode.RESERVATION_MISMATCH);
        }
        return sorted;
    }
}
