package com.yifulu.market.cases.aftersales;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.api.dto.aftersales.AttributeRefundSourceRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnInspectRequestDTO;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.service.RefundFulfillmentAllocation;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;

/** 售后退货物流、退货验收、历史履约归属核实与返仓/自提冲减协作者。 */
public final class AfterSalesReturnFlow {
    @FunctionalInterface
    public interface RefundDispatchSync {
        void onRefund(Repository tx, Actor recordingActor, TradeOrder updatedOrder);
    }

    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final RefundDispatchSync refundDispatchSync;

    AfterSalesReturnFlow(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            RefundDispatchSync refundDispatchSync) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.refundDispatchSync = Objects.requireNonNull(refundDispatchSync, "refundDispatchSync");
    }

    void authorizeReviewer(ReadRepository tx, Actor reviewer, AfterSalesCase after, boolean platform) {
        if (platform) {
            authorization.platform(tx, reviewer, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
            require(!after.ownerId().equals(reviewer.userId())
                    && !authorization.isMerchantMember(tx, reviewer, after.merchantId()),
                    CommonErrorCode.SELF_ARBITRATION_FORBIDDEN);
        } else {
            authorization.merchant(tx, reviewer, after.merchantId(), PermissionCatalog.MERCHANT_AFTERSALES_REVIEW);
            require(!after.ownerId().equals(reviewer.userId()), CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
        }
    }

    AfterSalesCase returnGoods(Actor buyer, String key, ReturnGoodsRequestDTO command) {
        return commandKernel.write(buyer, CommandId.AFTERSALES_RETURN, key, command, AfterSalesCase.class,
                tx -> authorization.owner(buyer, tx.get(AfterSalesCase.class, command.afterSalesId())), tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    var old = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
                    var entry = AfterSalesCase.TimelineEntry.of(runtime.now(), buyer.userId(),
                            AfterSalesActorRole.BUYER,
                            AfterSalesTimelineAction.RETURN_SHIPPED,
                            AfterSalesState.RETURN_IN_TRANSIT, command.carrier() + ":" + command.trackingNo());
                    var next = old.returnGoods(command.carrier(), command.trackingNo(), entry);
                    tx.save(next, old.version());
                    eventJournal.emit(tx, buyer, OutboxEventType.RETURN_GOODS_SHIPPED, next);
                    return next;
                });
    }

    AfterSalesCase inspect(Actor returnInspector, String key, ReturnInspectRequestDTO command) {
        return commandKernel.write(returnInspector, CommandId.AFTERSALES_INSPECT, key, command, AfterSalesCase.class,
                tx -> {
                    var after = tx.get(AfterSalesCase.class, command.afterSalesId());
                    authorization.merchant(tx, returnInspector, after.merchantId(),
                            PermissionCatalog.MERCHANT_AFTERSALES_REVIEW);
                    require(!after.ownerId().equals(returnInspector.userId()), CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
                }, tx -> {
                    var old = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
                    boolean approved = command.approved() == null || command.approved();
                    var entry = AfterSalesCase.TimelineEntry.of(runtime.now(), returnInspector.userId(),
                            AfterSalesActorRole.MERCHANT,
                            approved
                                    ? AfterSalesTimelineAction.RETURN_INSPECTED
                                    : AfterSalesTimelineAction.RETURN_INSPECT_REJECTED,
                            approved ? AfterSalesState.APPROVED : AfterSalesState.REJECTED, command.note());
                    var next = old.inspectReturn(approved, command.note(),
                            runtime.now().plus(runtime.settings().afterSalesReviewTtl()), entry);
                    tx.save(next, old.version());
                    eventJournal.emit(tx, returnInspector,
                            approved ? OutboxEventType.RETURNED_GOODS_INSPECTED : OutboxEventType.AFTER_SALES_REJECTED,
                            next);
                    return next;
                });
    }

    /** 已退役的历史退款来源归属核实命令：保留独立仲裁鉴权与入参校验，业务层一律明确拒绝。 */
    AfterSalesCase attributeRefundSource(Actor operator, String key, AttributeRefundSourceRequestDTO command) {
        return commandKernel.write(operator, CommandId.AFTERSALES_ATTRIBUTE_REFUND_SOURCE, key, command,
                AfterSalesCase.class,
                tx -> authorizeReviewer(tx, operator, tx.get(AfterSalesCase.class, command.afterSalesId()), true),
                tx -> {
                    var peek = tx.get(AfterSalesCase.class, command.afterSalesId());
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var after = tx.getForUpdate(AfterSalesCase.class, peek.id());
                    authorizeReviewer(tx, operator, after, true);
                    require(after.ownerId().equals(order.ownerId()) && after.merchantId().equals(order.merchantId()),
                            PaymentErrorCode.REFUND_FACT_MISMATCH);
                    Checks.text(command.source(), "ATTRIBUTION_SOURCE", 100);
                    Checks.qty(command.quantity());
                    Checks.text(command.reason(), "ATTRIBUTION_REASON", 500);
                    require(command.evidenceId() != null && after.evidenceIds().contains(command.evidenceId()),
                            OperationsErrorCode.INVALID_ATTRIBUTION_EVIDENCE);
                    throw new BusinessException(TradeErrorCode.HISTORICAL_REFUND_QUANTITY_EXCEEDED);
                }, (tx, saved) -> authorizeReviewer(tx, operator, tx.get(AfterSalesCase.class, saved.id()), true));
    }

    void recordReturnAllowance(Repository tx, TradeOrder order, Map<String, Integer> quantities) {
        // InventoryItem (stock ID ascending), then any Listing locks (listing ID ascending).
        var quotas = RefundFulfillmentAllocation.returnAllowanceByStock(order, quantities);
        for (var quota : quotas.entrySet()) {
            var stock = tx.getForUpdate(InventoryItem.class, quota.getKey());
            require(stock.merchantId().equals(order.merchantId()), AfterSalesErrorCode.INVALID_REFUND_STOCK);
            tx.save(stock.recordRefundAllowance(quota.getValue()), stock.version());
        }
    }

    void suspendClearanceListingsOnReturn(
            Repository tx, Actor recordingActor, TradeOrder order, Map<String, Integer> confirmedQuantities) {
        if (order.sceneEnum() != MarketScene.CLEARANCE) {
            return;
        }
        var lotIds = confirmedQuantities.keySet().stream().map(order::line)
                .map(OrderLine::listingId).distinct().sorted().toList();
        for (String lotId : lotIds) {
            var lot = tx.getForUpdate(ClearanceLot.class, lotId);
            if (lot.reviewState() == ListingState.PUBLISHED) {
                var suspended = lot.suspend("清仓退货已验收，重新核验成色后送审");
                tx.save(suspended, lot.version());
                eventJournal.emit(tx, recordingActor, OutboxEventType.LISTING_SUSPENDED, suspended.toListing());
            }
        }
    }

    TradeOrder applyWithRemainingSources(ReadRepository tx, TradeOrder order, RefundBudget budget,
            Map<String, Integer> cancelled, Set<String> lines) {
        return order.applyRefund(budget, cancelled);
    }

    boolean sameOrder(TradeOrder order, Shipment shipment) {
        return order.id().equals(shipment.orderId()) && order.merchantId().equals(shipment.merchantId())
                && order.ownerId().equals(shipment.ownerId());
    }

    RefundFulfillmentAllocation settleReservedPreReceipt(ReadRepository tx, TradeOrder order, AfterSalesCase after) {
        var reserved = after.refundTarget().unshipped();
        var ready = readyPickupQuantities(tx, order);
        var result = RefundFulfillmentAllocation.forRefundOnly(order, reserved, ready);
        require(result.unshippedByLine().equals(reserved), TradeErrorCode.REFUND_HOLD_MISMATCH);
        return result;
    }

    void syncSupplierDispatchOnRefund(Repository tx, Actor recordingActor, TradeOrder updatedOrder) {
        refundDispatchSync.onRefund(tx, recordingActor, updatedOrder);
    }

    private Map<String, Map<String, Integer>> readyPickupQuantities(ReadRepository tx, TradeOrder order) {
        if (order.delivery().method() != DeliveryMethod.PICKUP) {
            return Map.of();
        }
        var readyShipments = new ArrayList<Shipment>();
        String cursor = null;
        do {
            var page = tx.query(Shipment.class,
                    new Repository.Query(order.ownerId(), order.merchantId(), "READY", cursor, 100));
            for (var shipment : page) {
                if (shipment.orderId().equals(order.id())
                        && shipment.method() == DeliveryMethod.PICKUP
                        && shipment.stateEnum() == ShipmentState.READY) {
                    readyShipments.add(shipment);
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        var expiryByShipment = new HashMap<String, Instant>();
        readyShipments.forEach(shipment -> expiryByShipment.put(shipment.id(), shipment.pickupExpiresAt()));
        var quantitiesByShipment = new TreeMap<String, Map<String, Integer>>(
                Comparator.comparing((String id) -> expiryByShipment.get(id)).thenComparing(Comparator.naturalOrder()));
        readyShipments
                .forEach(shipment -> quantitiesByShipment.put(shipment.id(), shipment.outstandingPickupQuantities()));
        return quantitiesByShipment;
    }
}
