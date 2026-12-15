package com.yifulu.market.cases.catalog;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 库存盘点与增减调整用例编排。 */
@Service
public class InventoryCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public InventoryCases(CaseSupport support) {
        this(support, support, support, support);
    }

    @Autowired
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "AdjustStock")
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
                    validation.requireSceneEnabled(resolveScene(tx, item).name());
                },
                tx -> {
                    Checks.text(command.reason(), "ADJUSTMENT_REASON", 500);
                    InventoryItem item = tx.getForUpdate(InventoryItem.class, command.stockId());
                    Merchant merchant = tx.get(Merchant.class, item.merchantId());
                    require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    CommandValidation validation = runtime.validation();
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                    var lotOpt = tx.find(ClearanceLot.class, item.id());
                    MarketScene scene = (lotOpt.isPresent() || !item.replenishable())
                            ? MarketScene.CLEARANCE
                            : MarketScene.WHOLESALE;
                    validation.requireSceneEnabled(scene.name());
                    require(item.version() == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
                    if (lotOpt.isPresent()) {
                        ClearanceLot lot = lotOpt.get();
                        if (lot.isExpired(runtime.now())) {
                            throw new BusinessException(CatalogErrorCode.LISTING_EXPIRED);
                        }
                        if (command.delta() < 0 && !item.replenishable() && lot.isTakeAll()) {
                            throw new BusinessException(InventoryErrorCode.TAKE_ALL_CANNOT_REDUCE_STOCK);
                        }
                    }
                    InventoryItem adjustedItem = item.adjust(command.delta());
                    tx.save(adjustedItem, item.version());
                    eventJournal.emit(tx, actor, OutboxEventType.STOCK_ADJUSTED, adjustedItem);
                    return adjustedItem;
                });
    }

    private static MarketScene resolveScene(ReadRepository tx, InventoryItem item) {
        if (!item.replenishable() || tx.find(ClearanceLot.class, item.id()).isPresent()) {
            return MarketScene.CLEARANCE;
        }
        return MarketScene.WHOLESALE;
    }
}
