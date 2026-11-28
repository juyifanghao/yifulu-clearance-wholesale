package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.model.valobj.Actor;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.types.Checks;
import static com.yifulu.market.types.BusinessException.require;

/** 库存调整。 */
public final class InventoryCases {
    private final CaseSupport s;

    public InventoryCases(CaseSupport support) {
        this.s = support;
    }

    public InventoryItem stock(Actor actor, String key, Commands.StockAdjust command) {
        return s.write(
                actor,
                "AdjustStock",
                key,
                command,
                InventoryItem.class,
                tx -> s.merchant(
                        tx,
                        actor,
                        tx.get(InventoryItem.class, command.stockId()).merchantId(),
                        "merchant.inventory.adjust"),
                tx -> {
                    Checks.text(command.reason(), "ADJUSTMENT_REASON", 500);
                    var item = tx.getForUpdate(InventoryItem.class, command.stockId());
                    require(item.version() == command.expectedVersion(), "VERSION_CONFLICT");
                    var next = item.adjust(command.delta());
                    tx.save(next, item.version());
                    s.emit(tx, actor, "StockAdjusted", next);
                    return next;
                });
    }
}
