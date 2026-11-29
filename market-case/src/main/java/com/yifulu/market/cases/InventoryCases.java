package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.Checks;
import static com.yifulu.market.types.BusinessException.require;

/** 库存调整。 */
public final class InventoryCases {
    private final CaseSupport caseSupport;

    public InventoryCases(CaseSupport support) {
        this.caseSupport = support;
    }

    public InventoryItem stock(Actor actor, String key, ScalarRequests.StockAdjust command) {
        return caseSupport.write(
                actor,
                "AdjustStock",
                key,
                command,
                InventoryItem.class,
                tx -> caseSupport.merchant(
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
                    caseSupport.emit(tx, actor, "StockAdjusted", next);
                    return next;
                });
    }
}
