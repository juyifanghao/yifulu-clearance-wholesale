package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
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
                tx -> {
                    var item = tx.get(InventoryItem.class, command.stockId());
                    var merchant = caseSupport.merchant(tx, actor, item.merchantId(), "merchant.inventory.adjust");
                    require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                },
                tx -> {
                    Checks.text(command.reason(), "ADJUSTMENT_REASON", 500);
                    var item = tx.getForUpdate(InventoryItem.class, command.stockId());
                    var merchant = tx.get(Merchant.class, item.merchantId());
                    require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    require(item.version() == command.expectedVersion(), "VERSION_CONFLICT");
                    if (command.delta() < 0 && !item.replenishable()) {
                        var lotOpt = tx.find(ClearanceLot.class, item.id());
                        if (lotOpt.isPresent() && lotOpt.get().saleMode().equals("TAKE_ALL")) {
                            throw new BusinessException("TAKE_ALL_CANNOT_REDUCE_STOCK");
                        }
                    }
                    var next = item.adjust(command.delta());
                    tx.save(next, item.version());
                    caseSupport.emit(tx, actor, "StockAdjusted", next);
                    return next;
                });
    }
}
