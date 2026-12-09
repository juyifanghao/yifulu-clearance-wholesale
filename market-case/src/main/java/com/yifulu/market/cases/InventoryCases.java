package com.yifulu.market.cases;

import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.VerifyLegacyFulfillment;
import com.yifulu.market.api.dto.VerifyLegacyRestockUnit;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;

/** 库存调整（历史清仓返仓/盘点/履约核实命令已退役，仅保留鉴权与明确业务拒绝）。 */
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

    /** 已退役的历史清仓逐件返仓核实命令：保留独立仲裁鉴权与自仲拦截，业务层一律明确拒绝。 */
    public InventoryItem verifyLegacyRestockUnit(Actor operator, String key, VerifyLegacyRestockUnit command) {
        return commandKernel.write(operator, CommandId.INVENTORY_VERIFY_LEGACY_RESTOCK_UNIT, key, command,
                InventoryItem.class, tx -> {
                    authorization.platform(tx, operator, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
                    var source = tx.get(AfterSalesCase.class, command.afterSalesId());
                    require(!source.ownerId().equals(operator.userId())
                            && !authorization.isMerchantMember(tx, operator, source.merchantId()),
                            CommonErrorCode.SELF_ARBITRATION_FORBIDDEN);
                }, tx -> {
                    throw new BusinessException(InventoryErrorCode.NOT_LEGACY_RESTOCK_SOURCE);
                });
    }

    /** 已退役的历史清仓实物盘点命令：保留独立盘点人鉴权与自仲拦截，业务层一律明确拒绝。 */
    public InventoryItem recordLegacyStocktake(Actor operator, String key, RecordLegacyStocktake command) {
        return commandKernel.write(operator, CommandId.INVENTORY_RECORD_LEGACY_STOCKTAKE, key,
                command.fingerprintFields(),
                InventoryItem.class,
                tx -> {
                    stockReviewAccess(tx, operator, command.stockId());
                    var stock = tx.get(InventoryItem.class, command.stockId());
                    requireIndependentCounter(tx, stock, operator.userId());
                }, tx -> {
                    throw new BusinessException(InventoryErrorCode.NO_LEGACY_STOCK_REVIEW);
                });
    }

    /** 已退役的历史清仓履约核实命令：保留独立仲裁鉴权与订单归属校验，业务层一律明确拒绝。 */
    public InventoryItem verifyLegacyFulfillment(Actor operator, String key, VerifyLegacyFulfillment command) {
        return commandKernel.write(operator, CommandId.INVENTORY_VERIFY_LEGACY_FULFILLMENT, key, command,
                InventoryItem.class, tx -> {
                    stockReviewAccess(tx, operator, command.stockId());
                    var order = tx.get(TradeOrder.class, command.orderId());
                    require(!order.ownerId().equals(operator.userId()), CommonErrorCode.SELF_ARBITRATION_FORBIDDEN);
                    require(order.merchantId().equals(tx.get(InventoryItem.class, command.stockId()).merchantId())
                            && order.lines().stream().anyMatch(line -> line.stockId().equals(command.stockId())),
                            InventoryErrorCode.INVALID_LEGACY_RESTOCK_SOURCE);
                }, tx -> {
                    throw new BusinessException(InventoryErrorCode.NO_PENDING_LEGACY_FULFILLMENT);
                });
    }

    private void stockReviewAccess(ReadRepository tx, Actor operator, String stockId) {
        authorization.platform(tx, operator, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
        var item = tx.get(InventoryItem.class, stockId);
        require(!authorization.isMerchantMember(tx, operator, item.merchantId()),
                CommonErrorCode.SELF_ARBITRATION_FORBIDDEN);
    }

    private static void requireIndependentCounter(ReadRepository tx, InventoryItem stock, String operator) {
        String cursor = null;
        do {
            var ownOrders = tx.query(TradeOrder.class,
                    new Repository.Query(operator, stock.merchantId(), null, cursor, 200));
            for (var order : ownOrders) {
                require(order.lines().stream().noneMatch(line -> line.stockId().equals(stock.id())),
                        CommonErrorCode.SELF_ARBITRATION_FORBIDDEN);
            }
            cursor = ownOrders.size() == 200 ? ownOrders.get(ownOrders.size() - 1).id() : null;
        } while (cursor != null);
    }

    public InventoryItem stock(Actor actor, String key, ScalarRequests.StockAdjust command) {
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
