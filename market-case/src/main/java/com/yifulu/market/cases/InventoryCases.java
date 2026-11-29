package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.VerifyLegacyRestockUnit;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Records.Evidence;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import static com.yifulu.market.types.BusinessException.require;

/** 库存调整。 */
public final class InventoryCases {
    private final CaseSupport caseSupport;

    public InventoryCases(CaseSupport support) {
        this.caseSupport = support;
    }

    public InventoryItem verifyLegacyRestockUnit(Actor operator, String key, VerifyLegacyRestockUnit command) {
        return caseSupport.write(operator, "VerifyLegacyRestockUnit", key, command, InventoryItem.class, tx -> {
            caseSupport.platform(tx, operator, "platform.aftersales.decide");
            var source = tx.get(AfterSalesCase.class, command.afterSalesId());
            require(!source.ownerId().equals(operator.userId())
                    && !caseSupport.isMerchantMember(tx, operator, source.merchantId()), "SELF_ARBITRATION_FORBIDDEN");
        }, tx -> {
            var source = tx.get(AfterSalesCase.class, command.afterSalesId());
            require(source.legacyRestockSource() && source.state().equals("REFUNDED"), "NOT_LEGACY_RESTOCK_SOURCE");
            var order = tx.getForUpdate(TradeOrder.class, source.orderId());
            var line = order.line(command.lineId());
            require("CLEARANCE".equals(order.scene()) && order.merchantId().equals(source.merchantId())
                    && order.ownerId().equals(source.ownerId()), "INVALID_LEGACY_RESTOCK_SOURCE");
            int unit = command.unitNumber();
            require(unit > 0 && unit <= source.allocation().quantities().getOrDefault(line.lineId(), 0)
                    && unit <= line.quantity(), "INVALID_REFUNDED_UNIT");
            var inventory = tx.getForUpdate(InventoryItem.class, line.stockId());
            require(source.merchantId().equals(inventory.merchantId()), "INVALID_LEGACY_RESTOCK_SOURCE");
            var next = inventory.verifyLegacyRestockUnit();
            var proof = tx.get(Evidence.class, command.physicalEvidenceId());
            require(operator.userId().equals(proof.ownerId()) && "AFTERSALES".equals(proof.purpose()),
                    "INVALID_RESTOCK_EVIDENCE");
            String tag = Checks.text(command.physicalUnitRef(), "PHYSICAL_UNIT_REF", 100).strip()
                    .toUpperCase(Locale.ROOT);
            String reason = Checks.text(command.reason(), "RESTOCK_REVIEW_REASON", 500);
            String verificationId = caseSupport.id("unit");
            tx.claim("legacyRestockSourceUnit", caseSupport.security.hash(caseSupport.codec.encode(
                    List.of(source.id(), line.lineId(), unit))), verificationId);
            tx.claim("legacyRestockPhysicalUnit", caseSupport.security.hash(caseSupport.codec.encode(
                    List.of(inventory.merchantId(), tag))), verificationId);
            tx.save(next, inventory.version());
            // Historical allocations had no per-unit delivery attribution on mixed lines.
            if (source.type().equals("RETURN_REFUND") || order.received().getOrDefault(line.lineId(), 0) > 0) {
                var listing = tx.getForUpdate(Listing.class, line.listingId());
                require(listing.scene().equals(order.scene()) && listing.stockId().equals(inventory.id())
                        && listing.merchantId().equals(inventory.merchantId()), "INVALID_LEGACY_RESTOCK_SOURCE");
                if (listing.state().equals("PUBLISHED")) {
                    var suspended = listing.suspend("旧清仓实物已核实，重新核验成色后送审");
                    tx.save(suspended, listing.version());
                    caseSupport.emit(tx, operator, "ListingSuspended", suspended);
                }
            }
            caseSupport.recordReview(tx, operator, inventory.merchantId(), "InventoryItem", inventory.id(),
                    next.version(),
                    "LEGACY_RESTOCK_UNIT_VERIFIED", reason, Map.of("orderId", order.id(), "afterSalesId", source.id(),
                            "lineId", line.lineId(), "unitNumber", unit, "physicalUnitRef", tag,
                            "physicalEvidenceId", proof.id(), "originalEvidenceIds", source.evidenceIds()));
            caseSupport.emit(tx, operator, "LegacyRestockUnitVerified", next);
            return next;
        });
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
