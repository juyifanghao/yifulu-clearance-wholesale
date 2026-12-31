package com.yifulu.market.cases.fulfillment;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.api.dto.fulfillment.ExtendPickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.PickupRequestDTO;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * 门店自提取件码查看、延期、复合索引 O(1) 按码查询与核销协作者。
 *
 * <p>P0-4 根治：
 * <ul>
 *   <li>备货时由 {@link SecurityPort#generatePickupCode()}（SecureRandom）生成 8 位随机核销码，
 *       明文加密存入 {@code shipment.pickup_code_enc}，SHA-256 摘要存入 {@code shipment.pickup_code_hash}，
 *       彻底与 {@code PICKUP_SECRET} 解耦；</li>
 *   <li>门店按码查单直走 {@code ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)} 索引点查，
 *       零内存分页扫表；</li>
 *   <li>移除用例层重复的第二套手写 {@code synchronized} 失败计数 Map，防爆破限流统一收口至触发层
 *       {@code ApiRateLimiters.executePickupProtected}。</li>
 * </ul>
 */
public final class PickupHandoverFlow {
    private static final int MAX_CODE_ALLOCATION_ATTEMPTS = 8;

    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public record GeneratedPickupCode(String code, String hash) {}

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

    static GeneratedPickupCode allocateUniquePickupCode(
            ReadRepository tx, SecurityPort security, String merchantId) {
        for (int attempt = 0; attempt < MAX_CODE_ALLOCATION_ATTEMPTS; attempt++) {
            String code = security.generatePickupCode();
            String hash = security.hash(code);
            if (tx.findReadyPickupByCodeHash(merchantId, hash).isEmpty()) {
                return new GeneratedPickupCode(code, hash);
            }
        }
        throw new IllegalStateException("Failed to allocate unique 8-digit pickup code for merchant " + merchantId);
    }

    String pickupCode(Actor buyer, String shipmentId) {
        return commandKernel.readOnly(tx -> {
            authorization.user(tx, buyer);
            var shipment = tx.get(Shipment.class, shipmentId);
            authorization.owner(buyer, shipment);
            require(shipment.isReadyForPickup()
                    && runtime.now().isBefore(shipment.pickupExpiresAt())
                    && !shipment.pickupCode().isBlank(),
                    FulfillmentErrorCode.PICKUP_CODE_UNAVAILABLE);
            var order = tx.get(TradeOrder.class, shipment.orderId());
            var delta = pickupQuantities(order, shipment);
            requirePickupAvailable(tx, order, delta);
            return shipment.pickupCode();
        });
    }

    Shipment extendPickup(Actor operator, String key, ExtendPickupRequestDTO command) {
        Shipment[] guardShipment = {null};
        return commandKernel.write(operator, CommandId.SHIPMENT_EXTEND_PICKUP, key, command, Shipment.class,
                tx -> {
                    Shipment loaded = tx.get(Shipment.class, command.shipmentId());
                    authorization.merchant(tx, operator, loaded.merchantId(), PermissionCatalog.MERCHANT_ORDER_SHIP);
                    guardShipment[0] = loaded;
                },
                tx -> {
                    Checks.text(command.reason(), "REASON", 500);
                    var peek = guardShipment[0] != null
                            ? guardShipment[0]
                            : tx.get(Shipment.class, command.shipmentId());
                    tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var shipment = tx.getForUpdate(Shipment.class, peek.id());
                    var extended = shipment.extendPickup(command.pickupExpiresAt(), runtime.now());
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

    FulfillmentCases.PickupLookupView lookupPickupByCode(Actor pickupOperator, String rawMerchantId, String rawCode) {
        String merchantId = Checks.text(rawMerchantId, "MERCHANT", 80);
        return commandKernel.readOnly(tx -> {
            MatchedPickup matched = resolveReadyPickup(tx, pickupOperator, merchantId, rawCode);
            Shipment shipment = matched.shipment();
            TradeOrder order = matched.order();
            Map<String, Integer> delta = matched.delta();
            var lines = new ArrayList<FulfillmentCases.PickupLookupLineView>();
            for (var line : order.lines()) {
                Integer shipmentQty = delta.get(line.lineId());
                if (shipmentQty == null) {
                    continue;
                }
                lines.add(new FulfillmentCases.PickupLookupLineView(
                        line.lineId(),
                        line.title(),
                        shipmentQty,
                        line.quantity(),
                        order.received().getOrDefault(line.lineId(), 0)));
            }
            boolean willCompleteOrder = order.receiveDelta(
                    delta, shipment.id(), shipment.quantities(), shipment.received(),
                    shipment.inTransitRefunded())
                    .stateEnum()
                    .isCompleted();
            return new FulfillmentCases.PickupLookupView(
                    shipment.id(),
                    order.id(),
                    shipment.merchantId(),
                    order.delivery().receiver(),
                    order.delivery().phone(),
                    shipment.pickupLocation(),
                    shipment.pickupExpiresAt(),
                    List.copyOf(lines),
                    willCompleteOrder);
        });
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
        Shipment matched = tx.findReadyPickupByCodeHash(merchantId, targetHash)
                .orElseThrow(() -> new BusinessException(FulfillmentErrorCode.INVALID_PICKUP_CODE));
        require(matched.isReadyForPickup(), FulfillmentErrorCode.PICKUP_ALREADY_USED_OR_UNAVAILABLE);
        require(runtime.now().isBefore(matched.pickupExpiresAt()), FulfillmentErrorCode.PICKUP_CODE_EXPIRED);
        require(!matched.pickupHash().isEmpty() && sameHash(matched.pickupHash(), targetHash),
                FulfillmentErrorCode.INVALID_PICKUP_CODE);
        var order = tx.get(TradeOrder.class, matched.orderId());
        var delta = pickupQuantities(order, matched);
        requirePickupAvailable(tx, order, delta);
        return new MatchedPickup(matched, order, delta);
    }

    Shipment pickup(Actor pickupOperator, String key, PickupRequestDTO command) {
        if (command == null) {
            throw new IllegalArgumentException("Missing pickup payload");
        }
        String shipmentId = Checks.text(command.shipmentId(), "SHIPMENT", 80);
        String normalizedCode = command.code() == null ? "" : command.code().strip();
        String submittedHash = runtime.security().hash(normalizedCode);
        Shipment[] guardShipment = {null};
        return commandKernel.write(pickupOperator, CommandId.SHIPMENT_PICKUP, key,
                new PickupRequestDTO(shipmentId, submittedHash),
                Shipment.class,
                tx -> {
                    Shipment loaded = tx.get(Shipment.class, shipmentId);
                    authorization.merchant(tx, pickupOperator, loaded.merchantId(),
                            PermissionCatalog.MERCHANT_PICKUP_VERIFY);
                    guardShipment[0] = loaded;
                },
                tx -> {
                    var peek = guardShipment[0] != null ? guardShipment[0] : tx.get(Shipment.class, shipmentId);
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var old = tx.getForUpdate(Shipment.class, shipmentId);
                    require(old.isReadyForPickup(), FulfillmentErrorCode.PICKUP_ALREADY_USED_OR_UNAVAILABLE);
                    var delta = pickupQuantities(order, old);
                    requirePickupOrderState(order, delta);
                    var now = runtime.now();
                    require(now.isBefore(old.pickupExpiresAt()), FulfillmentErrorCode.PICKUP_CODE_EXPIRED);
                    require(!old.pickupHash().isEmpty() && sameHash(old.pickupHash(), submittedHash),
                            FulfillmentErrorCode.INVALID_PICKUP_CODE);
                    boolean willRemainReady = !delta.equals(old.outstandingPickupQuantities());
                    Shipment next;
                    if (willRemainReady) {
                        GeneratedPickupCode rotated = allocateUniquePickupCode(tx, runtime.security(),
                                old.merchantId());
                        next = old.handover(delta, now, rotated.code(), rotated.hash());
                    } else {
                        next = old.handover(delta, now, "", "");
                    }
                    var completed = order.receiveDelta(delta, old.id(), old.quantities(), old.received(),
                            old.inTransitRefunded());
                    tx.save(next, old.version());
                    tx.save(completed, order.version());
                    if (!old.received().isEmpty()) {
                        WechatShippingSyncCases.refreshLastShipmentAfterRefund(tx, order, completed, now);
                    }
                    eventJournal.emit(tx, pickupOperator, OutboxEventType.GOODS_HANDED_OVER, next);
                    eventJournal.emit(tx, pickupOperator, OutboxEventType.GOODS_RECEIVED, next);
                    return next;
                });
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
    }

    private static boolean sameHash(String left, String right) {
        return MessageDigest.isEqual(left.getBytes(StandardCharsets.UTF_8), right.getBytes(StandardCharsets.UTF_8));
    }
}
