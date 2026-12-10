package com.yifulu.market.cases;

import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;

/** 库存盘点与增减调整用例编排。 */
public final class InventoryCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public InventoryCases(CaseSupport support) {
        this(support, support, support, support);
    }

    public InventoryCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public InventoryItem stock(Actor actor, String key, StockAdjustRequestDTO command) {
        return commandKernel.write(
                actor,
                CommandId.INVENTORY_ADJUST,
                key,
                command,
                InventoryItem.class,
                tx -> {
                    InventoryItem item = tx.get(InventoryItem.class, command.stockId());
                    Merchant merchant = authorization.merchant(tx, actor, item.merchantId(),
                            PermissionCatalog.MERCHANT_INVENTORY_ADJUST);
                    require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    CommandValidation validation = runtime.validation();
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                },
                tx -> {
                    Checks.text(command.reason(), "ADJUSTMENT_REASON", 500);
                    InventoryItem item = tx.getForUpdate(InventoryItem.class, command.stockId());
                    Merchant merchant = tx.get(Merchant.class, item.merchantId());
                    require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    CommandValidation validation = runtime.validation();
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                    require(item.version() == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
                    if (command.delta() < 0 && !item.replenishable()) {
                        var lotOpt = tx.find(ClearanceLot.class, item.id());
                        if (lotOpt.isPresent() && lotOpt.get().isTakeAll()) {
                            throw new BusinessException(InventoryErrorCode.TAKE_ALL_CANNOT_REDUCE_STOCK);
                        }
                    }
                    InventoryItem adjustedItem = item.adjust(command.delta());
                    tx.save(adjustedItem, item.version());
                    eventJournal.emit(tx, actor, OutboxEventType.STOCK_ADJUSTED, adjustedItem);
                    return adjustedItem;
                });
    }
}
