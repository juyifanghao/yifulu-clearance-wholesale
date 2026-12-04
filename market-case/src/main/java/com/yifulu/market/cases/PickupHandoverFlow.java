package com.yifulu.market.cases;

import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;

/** 门店自提取件码生成、延期、按码查询、部分/整单核销与失败限流协作者。 */
final class PickupHandoverFlow {
    private static final long PICKUP_WINDOW_MS = 5 * 60 * 1000L;
    private static final int MAX_PICKUP_FAILURES = 8;
    private static final int MAX_PICKUP_LRU_ENTRIES = 10_000;

    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final LinkedHashMap<String, List<PickupAttemptSlot>> pickupFailures = new LinkedHashMap<>(128, 0.75f, true);

    private static final class PickupAttemptSlot {
        private final long timestampMs;

        PickupAttemptSlot(long timestampMs) {
            this.timestampMs = timestampMs;
        }
    }

    PickupHandoverFlow(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    String pickupCode(Actor buyer, String shipmentId) {
        return commandKernel.readOnly(tx -> {
            authorization.user(tx, buyer);
            var shipment = tx.get(Shipment.class, shipmentId);
            authorization.owner(buyer, shipment);
            require(shipment.isReadyForPickup()
                    && runtime.now().isBefore(shipment.pickupExpiresAt()),
                    FulfillmentErrorCode.PICKUP_CODE_UNAVAILABLE);
            var order = tx.get(TradeOrder.class, shipment.orderId());
            var delta = pickupQuantities(order, shipment);
            requirePickupAvailable(tx, order, delta);
            return pickupCodeFor(shipment, delta);
        });
    }

    Shipment extendPickup(Actor operator, String key, ScalarRequests.ExtendPickup command) {
        return commandKernel.write(operator, CommandId.SHIPMENT_EXTEND_PICKUP, key, command, Shipment.class,
                tx -> authorization.merchant(tx, operator, tx.get(Shipment.class, command.shipmentId()).merchantId(),
                        PermissionCatalog.MERCHANT_ORDER_SHIP),
                tx -> {
                    Checks.text(command.reason(), "REASON", 500);
                    var peek = tx.get(Shipment.class, command.shipmentId());
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var shipment = tx.getForUpdate(Shipment.class, peek.id());
                    var extended = shipment.extendPickup(command.pickupExpiresAt(), runtime.now());
                    LegacyStockReview.requireFulfillmentAllowed(tx, order,
                            FulfillmentCases.stockIds(order, shipment.outstandingPickupQuantities()));
                    tx.save(extended, shipment.version());
                    eventJournal.emit(tx, operator, OutboxEventType.PICKUP_EXTENDED, extended);
                    return extended;
                });
    }

    String verifyPickupAccessForLookup(Actor pickupOperator, String rawMerchantId) {
        String merchantId = Checks.text(rawMerchantId, "MERCHANT", 80);
        commandKernel.readOnly(tx -> {
            authorization.user(tx, pickupOperator);
            authorization.merchant(tx, pickupOperator, merchantId, PermissionCatalog.MERCHANT_PICKUP_VERIFY);
            return null;
        });
        return merchantId;
    }

    String verifyPickupAccessForShipment(Actor pickupOperator, String rawShipmentId) {
        String shipmentId = Checks.text(rawShipmentId, "SHIPMENT", 80);
        return commandKernel.readOnly(tx -> {
            authorization.user(tx, pickupOperator);
            var shipment = tx.get(Shipment.class, shipmentId);
            authorization.merchant(tx, pickupOperator, shipment.merchantId(), PermissionCatalog.MERCHANT_PICKUP_VERIFY);
            return shipment.merchantId();
        });
    }

    private record MatchedPickup(Shipment shipment, TradeOrder order, Map<String, Integer> delta) {}

    Map<String, Object> lookupPickupByCode(Actor pickupOperator, String rawMerchantId, String rawCode) {
        String merchantId = verifyPickupAccessForLookup(pickupOperator, rawMerchantId);
        Runnable releaseSlot = reservePickupAttempt(pickupOperator.userId() + "|" + merchantId);
        boolean invalidCode = false;
        try {
            return commandKernel.readOnly(tx -> {
                MatchedPickup matched = resolveReadyPickup(tx, pickupOperator, merchantId, rawCode);
                Shipment shipment = matched.shipment();
                TradeOrder order = matched.order();
                Map<String, Integer> delta = matched.delta();
                var lines = new ArrayList<Map<String, Object>>();
                for (var line : order.lines()) {
                    Integer shipmentQty = delta.get(line.lineId());
                    if (shipmentQty == null) {
                        continue;
                    }
                    var row = new LinkedHashMap<String, Object>();
                    row.put("lineId", line.lineId());
                    row.put("title", line.title());
                    row.put("shipmentQty", shipmentQty);
                    row.put("orderedQty", line.quantity());
                    row.put("receivedQty", order.received().getOrDefault(line.lineId(), 0));
                    lines.add(row);
                }
                boolean willCompleteOrder = order.receiveDelta(
                        delta, shipment.id(), shipment.quantities(), shipment.received(),
                        shipment.inTransitRefunded())
                        .stateEnum()
                        .isCompleted();
                var out = new LinkedHashMap<String, Object>();
                out.put("shipmentId", shipment.id());
                out.put("orderId", order.id());
                out.put("merchantId", shipment.merchantId());
                out.put("receiver", order.delivery().receiver());
                out.put("phone", order.delivery().phone());
                out.put("pickupLocation", shipment.pickupLocation());
                out.put("pickupExpiresAt", shipment.pickupExpiresAt());
                out.put("lines", lines);
                out.put("willCompleteOrder", willCompleteOrder);
                return out;
            });
        } catch (BusinessException ex) {
            if (FulfillmentErrorCode.INVALID_PICKUP_CODE.code().equals(ex.code())) {
                invalidCode = true;
            }
            throw ex;
        } finally {
            if (!invalidCode) {
                releaseSlot.run();
            }
        }
    }

    private MatchedPickup resolveReadyPickup(
            ReadRepository tx, Actor pickupOperator, String merchantId, String rawCode) {
        authorization.user(tx, pickupOperator);
        authorization.merchant(tx, pickupOperator, merchantId, PermissionCatalog.MERCHANT_PICKUP_VERIFY);
        String code = rawCode == null ? "" : rawCode.strip();
        if (!code.matches("\\d{8}")) {
            throw new BusinessException(FulfillmentErrorCode.INVALID_PICKUP_CODE);
        }
        String targetHash = runtime.security().hash(code);
        Shipment matched = findReadyPickupByHash(tx, merchantId, targetHash);
        if (matched == null) {
            throw new BusinessException(FulfillmentErrorCode.INVALID_PICKUP_CODE);
        }
        require(matched.isReady(), FulfillmentErrorCode.PICKUP_ALREADY_USED_OR_UNAVAILABLE);
        require(runtime.now().isBefore(matched.pickupExpiresAt()), FulfillmentErrorCode.PICKUP_CODE_EXPIRED);
        var order = tx.get(TradeOrder.class, matched.orderId());
        var delta = pickupQuantities(order, matched);
        requirePickupAvailable(tx, order, delta);
        require(matchesPickupCode(matched, delta, targetHash), FulfillmentErrorCode.INVALID_PICKUP_CODE);
        return new MatchedPickup(matched, order, delta);
    }

    private Shipment findReadyPickupByHash(ReadRepository tx, String merchantId, String targetHash) {
        Shipment matched = null;
        String cursor = null;
        do {
            var page = tx.query(
                    Shipment.class,
                    new Repository.Query(null, merchantId, ShipmentState.READY.name(), cursor, 100));
            matched = findPickupByHash(tx, page, targetHash);
            cursor = matched == null && page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return matched;
    }

    Shipment pickup(Actor pickupOperator, String key, ScalarRequests.Pickup command) {
        if (command == null) {
            throw new IllegalArgumentException("Missing pickup payload");
        }
        String merchantId = verifyPickupAccessForShipment(pickupOperator, command.shipmentId());
        String normalizedCode = command.code() == null ? "" : command.code().strip();
        Runnable releaseSlot = reservePickupAttempt(pickupOperator.userId() + "|" + merchantId);
        boolean invalidCode = false;
        try {
            return commandKernel.write(pickupOperator, CommandId.SHIPMENT_PICKUP, key,
                    new ScalarRequests.Pickup(command.shipmentId(), runtime.security().hash(normalizedCode)),
                    Shipment.class,
                    tx -> authorization.merchant(tx, pickupOperator,
                            tx.get(Shipment.class, command.shipmentId()).merchantId(),
                            PermissionCatalog.MERCHANT_PICKUP_VERIFY),
                    tx -> {
                        var peek = tx.get(Shipment.class, command.shipmentId());
                        var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                        var old = tx.getForUpdate(Shipment.class, command.shipmentId());
                        require(old.isReadyForPickup(), FulfillmentErrorCode.PICKUP_ALREADY_USED_OR_UNAVAILABLE);
                        var delta = pickupQuantities(order, old);
                        requirePickupOrderState(order, delta);
                        var now = runtime.now();
                        require(now.isBefore(old.pickupExpiresAt()), FulfillmentErrorCode.PICKUP_CODE_EXPIRED);
                        require(matchesPickupCode(old, delta, runtime.security().hash(normalizedCode)),
                                FulfillmentErrorCode.INVALID_PICKUP_CODE);
                        LegacyStockReview.requireFulfillmentAllowed(tx, order, FulfillmentCases.stockIds(order, delta));
                        Shipment next = old.handover(delta, now);
                        var completed = order.receiveDelta(delta, old.id(), old.quantities(), old.received(),
                                old.inTransitRefunded());
                        tx.save(next, old.version());
                        tx.save(completed, order.version());
                        if (!old.received().isEmpty())
                            WechatShippingSyncCases.refreshLastShipmentAfterRefund(tx, order, completed, now);
                        eventJournal.emit(tx, pickupOperator, OutboxEventType.GOODS_HANDED_OVER, next);
                        eventJournal.emit(tx, pickupOperator, OutboxEventType.GOODS_RECEIVED, next);
                        return next;
                    });
        } catch (BusinessException ex) {
            if (FulfillmentErrorCode.INVALID_PICKUP_CODE.code().equals(ex.code())) {
                invalidCode = true;
            }
            throw ex;
        } finally {
            if (!invalidCode) {
                releaseSlot.run();
            }
        }
    }

    private synchronized Runnable reservePickupAttempt(String key) {
        long nowMs = runtime.now().toEpochMilli();
        List<PickupAttemptSlot> list = pickupFailures.get(key);
        if (list != null) {
            list.removeIf(slot -> nowMs - slot.timestampMs >= PICKUP_WINDOW_MS);
            if (list.size() >= MAX_PICKUP_FAILURES) {
                throw new BusinessException(CommonErrorCode.RATE_LIMITED);
            }
        } else {
            if (pickupFailures.size() >= MAX_PICKUP_LRU_ENTRIES) {
                pickupFailures.entrySet().removeIf(entry -> {
                    entry.getValue().removeIf(slot -> nowMs - slot.timestampMs >= PICKUP_WINDOW_MS);
                    return entry.getValue().isEmpty();
                });
                var iterator = pickupFailures.keySet().iterator();
                while (pickupFailures.size() >= MAX_PICKUP_LRU_ENTRIES && iterator.hasNext()) {
                    iterator.next();
                    iterator.remove();
                }
            }
            list = new ArrayList<>(MAX_PICKUP_FAILURES);
            pickupFailures.put(key, list);
        }
        var slot = new PickupAttemptSlot(nowMs);
        list.add(slot);
        return () -> releasePickupAttempt(key, slot);
    }

    private synchronized void releasePickupAttempt(String key, PickupAttemptSlot slot) {
        List<PickupAttemptSlot> list = pickupFailures.get(key);
        if (list == null) {
            return;
        }
        list.remove(slot);
        long nowMs = runtime.now().toEpochMilli();
        list.removeIf(item -> nowMs - item.timestampMs >= PICKUP_WINDOW_MS);
        if (list.isEmpty()) {
            pickupFailures.remove(key);
        }
    }

    private Shipment findPickupByHash(ReadRepository tx, List<Shipment> page, String targetHash) {
        var candidates = new ArrayList<Shipment>();
        var orderIds = new HashSet<String>();
        for (var shipment : page) {
            if (shipment.method() != DeliveryMethod.PICKUP || shipment.pickupHash().isEmpty())
                continue;
            if (sameHash(shipment.pickupHash(), targetHash))
                return shipment;
            // A single-unit parcel cannot have a partial handover.
            if (shipment.received().isEmpty() && shipment.quantities().size() == 1
                    && shipment.quantities().containsValue(1))
                continue;
            candidates.add(shipment);
            orderIds.add(shipment.orderId());
        }
        var orders = tx.findAll(TradeOrder.class, orderIds);
        for (var shipment : candidates) {
            var order = orders.get(shipment.orderId());
            if (order == null)
                continue;
            var delta = pickupQuantities(order, shipment);
            if (!delta.isEmpty() && scopedPickupCode(shipment, delta) && matchesPickupCode(shipment, delta, targetHash))
                return shipment;
        }
        return null;
    }

    private static Map<String, Integer> pickupQuantities(TradeOrder order, Shipment shipment) {
        var delta = shipment.outstandingPickupQuantities();
        delta.replaceAll((line, remaining) -> order.receivableQuantity(line, shipment.id(), remaining));
        delta.values().removeIf(count -> count == 0);
        return delta;
    }

    private static void requirePickupOrderState(TradeOrder order, Map<String, Integer> delta) {
        require(order.refundBudget().held() == 0, AfterSalesErrorCode.AFTERSALES_BLOCKS_HANDOVER);
        require(order.stateEnum() == TradeOrderState.ACTIVE, TradeErrorCode.ORDER_NOT_ACTIVE);
        require(!delta.isEmpty(), SharedDomainErrorCode.OVER_RECEIPT);
    }

    private static void requirePickupAvailable(ReadRepository tx, TradeOrder order, Map<String, Integer> delta) {
        requirePickupOrderState(order, delta);
        require(!LegacyStockReview.legacyFulfillmentReviewRequired(tx, order, FulfillmentCases.stockIds(order, delta)),
                InventoryErrorCode.LEGACY_FULFILLMENT_REVIEW_REQUIRED);
    }

    private static boolean scopedPickupCode(Shipment shipment, Map<String, Integer> delta) {
        return !shipment.received().isEmpty() || !delta.equals(shipment.quantities());
    }

    // Existing whole-parcel codes retain their original seed. A partial code authorizes the specific
    // handover shown at lookup, even if attribution releases more goods before the operator confirms.
    private String pickupCodeFor(Shipment shipment, Map<String, Integer> delta) {
        String seed = shipment.id();
        if (scopedPickupCode(shipment, delta))
            seed += "\n" + runtime.codec().encode(List.of(new TreeMap<>(shipment.received()), new TreeMap<>(delta)));
        return runtime.security().pickupCode(seed);
    }

    private boolean matchesPickupCode(Shipment shipment, Map<String, Integer> delta, String hash) {
        String expected = scopedPickupCode(shipment, delta)
                ? runtime.security().hash(pickupCodeFor(shipment, delta))
                : shipment.pickupHash();
        return sameHash(expected, hash);
    }

    private static boolean sameHash(String left, String right) {
        return MessageDigest.isEqual(left.getBytes(StandardCharsets.UTF_8), right.getBytes(StandardCharsets.UTF_8));
    }
}
