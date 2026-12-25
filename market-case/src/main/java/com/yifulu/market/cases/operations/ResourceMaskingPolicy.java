package com.yifulu.market.cases.operations;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;

/** 订单与代发派单的读侧脱敏与权限可见性策略。 */
public final class ResourceMaskingPolicy {
    private static final Set<String> MERCHANT_ORDER_READ_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP,
            PermissionCatalog.MERCHANT_PICKUP_VERIFY);
    private static final Set<String> MERCHANT_DISPATCH_READ_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP);
    private static final Set<String> PLATFORM_ORDER_OPS_PERMISSIONS = Set.of(
            PermissionCatalog.PLATFORM_ORDER_READ, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);

    private final ActorAuthorization authorization;

    public ResourceMaskingPolicy(CaseSupport caseSupport) {
        this((ActorAuthorization) caseSupport);
    }

    public ResourceMaskingPolicy(ActorAuthorization authorization) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
    }

    public boolean isMerchantOrderReader(ReadRepository tx, Actor actor, String merchantId) {
        return authorization.hasMerchantAny(tx, actor, merchantId, MERCHANT_ORDER_READ_PERMISSIONS);
    }

    public boolean isPlatformAdminOrReconciler(ReadRepository tx, Actor actor) {
        return authorization.platformRoles(tx, actor).contains(PermissionCatalog.ROLE_ADMIN)
                || authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ);
    }

    public boolean canReadOrderOperations(ReadRepository tx, Actor actor) {
        return authorization.hasPlatformAny(tx, actor, PLATFORM_ORDER_OPS_PERMISSIONS);
    }

    public boolean shouldMaskBuyerOrderCost(ReadRepository tx, Actor actor, String view, String scope) {
        return view.equals("orders")
                && !"merchant".equals(scope)
                && !isPlatformAdminOrReconciler(tx, actor);
    }

    public boolean shouldMaskPlatformDispatchCost(ReadRepository tx, Actor actor, String view, String scope) {
        return view.equals("dispatches")
                && "platform".equals(scope)
                && !isPlatformAdminOrReconciler(tx, actor);
    }

    public Function<Aggregate, Aggregate> listRowMasker(ReadRepository tx, Actor actor, String view, String scope) {
        boolean maskPlatformOrder = view.equals("orders") && "platform".equals(scope);
        boolean orderOperations = maskPlatformOrder && canReadOrderOperations(tx, actor);
        boolean maskDispatchCost = shouldMaskPlatformDispatchCost(tx, actor, view, scope);
        boolean maskBuyerCost = shouldMaskBuyerOrderCost(tx, actor, view, scope);
        return row -> {
            if (maskPlatformOrder) {
                return maskOrder((TradeOrder) row, maskBuyerCost, orderOperations);
            }
            if (maskDispatchCost) {
                return ((FulfillmentDispatch) row).forSupplierView();
            }
            return maskBuyerCost ? maskOrderSupplierCost((TradeOrder) row) : row;
        };
    }

    public <T> T projectOrderResource(
            ReadRepository tx,
            Actor actor,
            TradeOrder order,
            Function<? super Aggregate, T> visible,
            Function<TradeOrder, T> restrictedOrder) {
        boolean merchantReader = isMerchantOrderReader(tx, actor, order.merchantId());
        boolean canSeeSupplierCost = merchantReader || isPlatformAdminOrReconciler(tx, actor);
        if (!order.ownerId().equals(actor.userId()) && !merchantReader) {
            return visible.apply(maskOrder(order, !canSeeSupplierCost, canReadOrderOperations(tx, actor)));
        }
        if (!canSeeSupplierCost) {
            return restrictedOrder.apply(order);
        }
        return visible.apply(order);
    }

    public FulfillmentDispatch projectDispatchResource(ReadRepository tx, Actor actor, FulfillmentDispatch dispatch) {
        boolean canSeeCost = isPlatformAdminOrReconciler(tx, actor)
                || authorization.hasMerchantAny(tx, actor, dispatch.merchantId(), MERCHANT_DISPATCH_READ_PERMISSIONS);
        return canSeeCost ? dispatch : dispatch.forSupplierView();
    }

    public TradeOrder maskOrderForAfterSales(
            ReadRepository tx, TradeOrder order, Actor actor, boolean merchantReader) {
        if (order == null || merchantReader) {
            return order;
        }
        if (order.ownerId().equals(actor.userId())) {
            return maskOrderSupplierCost(order);
        }
        return maskOrderForAfterSales(
                order,
                actor,
                false,
                isPlatformAdminOrReconciler(tx, actor),
                canReadOrderOperations(tx, actor));
    }

    public TradeOrder maskOrderForAfterSales(
            TradeOrder order,
            Actor actor,
            boolean merchantReader,
            boolean canSeeSupplierCost,
            boolean orderOperations) {
        if (order == null || merchantReader) {
            return order;
        }
        if (order.ownerId().equals(actor.userId())) {
            return maskOrderSupplierCost(order);
        }
        return maskOrder(order, !canSeeSupplierCost, orderOperations);
    }

    public TradeOrder maskOrder(TradeOrder order) {
        return maskOrder(order, true, true);
    }

    public TradeOrder maskOrder(TradeOrder order, boolean hideSupplierCost, boolean orderOperations) {
        var delivery = order.delivery();
        var maskedLines = hideSupplierCost
                ? order.lines().stream().map(line -> orderOperations
                        ? line.withoutSupplierCost()
                        : maskSupplierReference(line)).toList()
                : order.lines();
        var maskedDelivery = delivery.withMaskedPii(
                orderOperations ? delivery.receiver() : "***",
                maskPhone(delivery.phone()),
                orderOperations ? delivery.address() : "***");
        return rebuildOrder(order, maskedLines, maskedDelivery);
    }

    public TradeOrder maskOrderSupplierCost(TradeOrder order) {
        boolean anyCost = order.lines().stream().anyMatch(line -> line.supplierCostCents() != null);
        if (!anyCost) {
            return order;
        }
        return rebuildOrder(
                order,
                order.lines().stream().map(OrderLine::withoutSupplierCost).toList(),
                order.delivery());
    }

    public static OrderLine maskSupplierReference(OrderLine line) {
        if (line.fulfillmentMode() != FulfillmentMode.SUPPLIER_DROPSHIP) {
            return line.withoutSupplierCost();
        }
        return new OrderLine(
                line.lineId(),
                line.listingId(),
                line.stockId(),
                line.contentVersion(),
                line.title(),
                line.quantity(),
                line.goodsCents(),
                line.priceBasis(),
                line.disclosureSnapshot(),
                line.quotationId(),
                line.fulfillmentMode(),
                "***",
                "",
                null);
    }

    public static TradeOrder rebuildOrder(TradeOrder order, List<OrderLine> lines, Delivery delivery) {
        return new TradeOrder(
                order.id(),
                order.version(),
                order.ownerId(),
                order.merchantId(),
                order.scene(),
                lines,
                order.goodsCents(),
                order.freightCents(),
                order.totalCents(),
                delivery,
                order.payeeRef(),
                order.state(),
                order.paymentState(),
                order.shipped(),
                order.received(),
                order.refundBudget(),
                order.createdAt(),
                order.expiresAt(),
                order.sellerType(),
                order.freightMode(),
                order.freightSettlement(),
                order.freightNote(),
                order.purchasePurpose(),
                order.disclosureAckDigest(),
                order.disclosureAckAt(),
                order.taxPolicySnapshot(),
                order.previewId());
    }

    public static String maskPhone(String phone) {
        if (phone == null || phone.length() <= 7) {
            return "***";
        }
        return phone.substring(0, 3) + "****" + phone.substring(phone.length() - 4);
    }
}
