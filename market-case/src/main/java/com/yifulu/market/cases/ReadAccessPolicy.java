package com.yifulu.market.cases;

import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;

import com.yifulu.market.domain.operations.model.aggregate.Records.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** 查询视图与资源的授权矩阵。 */
public final class ReadAccessPolicy {
    public record ListScope(String ownerId, String merchantId) {}

    private static final Set<String> BUYER_VIEWS = Set.of("listings", "inventory", "offers", "lots", "mixed", "reviews",
            "storefronts", "pickupPoints", "categories", "suppliers", "dispatches", "wechatShipping");
    private static final Set<String> NO_OWNER_FAST_PATH_KINDS = Set.of(
            "suppliers", "dispatches", "reviews", "reconciliation", "audit", "outbox", "roles", "roleBindings");
    private final CaseSupport caseSupport;

    public ReadAccessPolicy(CaseSupport support) {
        this.caseSupport = support;
    }

    public ListScope listScope(
            ReadRepository tx,
            Actor actor,
            String view,
            String scope,
            String merchantId) {
        return listScope(tx, actor, view, scope, merchantId, null);
    }

    public ListScope listScope(
            ReadRepository tx,
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String supplierId) {
        caseSupport.user(tx, actor);
        String owner = null;
        String merchant = null;
        if (view.equals("inbox")) {
            owner = actor.userId();
        } else if (view.equals("invoiceProfiles")) {
            require(!"platform".equals(scope) && !"merchant".equals(scope), "FORBIDDEN");
            owner = actor.userId();
        } else if (view.equals("vouchers") && "merchant".equals(scope)) {
            throw new BusinessException("FORBIDDEN");
        } else if (view.equals("merchants")) {
            caseSupport.platform(tx, actor, "platform.merchant.review");
        } else if (view.equals("roles") || view.equals("roleBindings")) {
            if ("platform".equals(scope)) {
                merchant = "";
                caseSupport.platform(tx, actor, "platform.role.manage");
            } else if ("merchant".equals(scope)) {
                merchant = Checks.text(merchantId, "MERCHANT", 80);
                caseSupport.merchant(tx, actor, merchant, "merchant.staff.manage");
            } else {
                throw new BusinessException("FORBIDDEN");
            }
        } else if (view.equals("audit")) {
            caseSupport.platform(tx, actor, "platform.audit.read");
        } else if (view.equals("categories")) {
            caseSupport.platform(tx, actor, "platform.catalog.manage");
        } else if (view.equals("outbox")) {
            caseSupport.role(tx, actor, "ADMIN");
        } else if (view.equals("reconciliation")) {
            caseSupport.platform(tx, actor, "platform.reconciliation.read");
        } else if ("platform".equals(scope)) {
            platformRead(tx, actor, view);
            if (view.equals("pickupPoints") && merchantId != null && !merchantId.isBlank()) {
                merchant = Checks.text(merchantId, "MERCHANT", 80);
            }
        } else if ("merchant".equals(scope)) {
            merchant = Checks.text(merchantId, "MERCHANT", 80);
            caseSupport.merchantAny(tx, actor, merchant, merchantReadPermissions(view));
            if (view.equals("dispatches") && supplierId != null && !supplierId.isBlank()) {
                owner = Checks.text(supplierId, "SUPPLIER_ID", 80);
            }
        } else if ("supplier".equals(scope)) {
            require(Set.of("dispatches", "shipments").contains(view), "FORBIDDEN");
            if (supplierId != null && !supplierId.isBlank()) {
                String sid = Checks.text(supplierId, "SUPPLIER_ID", 80);
                caseSupport.supplier(tx, actor, sid);
                if (view.equals("dispatches"))
                    owner = sid;
            } else {
                require(!caseSupport.activeSupplierIds(tx, actor).isEmpty(), "FORBIDDEN");
            }
        } else {
            require(!BUYER_VIEWS.contains(view), "FORBIDDEN");
            owner = actor.userId();
        }
        return new ListScope(owner, merchant);
    }

    public void authorizeResource(ReadRepository tx, Actor actor, Aggregate target, String kind) {
        caseSupport.user(tx, actor);
        if (!NO_OWNER_FAST_PATH_KINDS.contains(kind) && target.ownerId().equals(actor.userId())) {
            return;
        }
        if (caseSupport.platformRoles(tx, actor).contains("ADMIN")) {
            return;
        }
        if (Set.of("roles", "roleBindings").contains(kind)) {
            if (target.merchantId().isBlank()
                    ? caseSupport.hasPlatformPermission(tx, actor, "platform.role.manage")
                    : caseSupport.hasMerchantPermission(tx, actor, target.merchantId(), "merchant.staff.manage")) {
                return;
            }
            throw new BusinessException("NOT_FOUND");
        }
        if (kind.equals("audit") && caseSupport.hasPlatformPermission(tx, actor, "platform.audit.read")) {
            return;
        }
        if (kind.equals("categories") && caseSupport.hasPlatformPermission(tx, actor, "platform.catalog.manage")) {
            return;
        }
        if (kind.equals("reviews")
                && caseSupport.hasPlatformAny(
                        tx,
                        actor,
                        Set.of(
                                "platform.merchant.review",
                                "platform.clearance.review",
                                "platform.wholesale.review",
                                "platform.audit.read"))) {
            return;
        }
        if (kind.equals("storefronts") && caseSupport.hasPlatformPermission(tx, actor, "platform.merchant.review")) {
            return;
        }
        if (kind.equals("pickupPoints")
                && caseSupport.hasPlatformAny(
                        tx,
                        actor,
                        Set.of("platform.merchant.review", "platform.order.read", "platform.catalog.manage"))) {
            return;
        }
        if (kind.equals("merchants") && caseSupport.hasPlatformPermission(tx, actor, "platform.merchant.review")) {
            return;
        }
        if (kind.equals("lots")
                && caseSupport.hasPlatformAny(
                        tx,
                        actor,
                        Set.of("platform.clearance.review", "platform.catalog.manage"))) {
            return;
        }
        if (Set.of("offers", "mixed").contains(kind)
                && caseSupport.hasPlatformAny(
                        tx,
                        actor,
                        Set.of("platform.wholesale.review", "platform.catalog.manage"))) {
            return;
        }
        if (kind.equals("listings")) {
            String scenePermission = ((Listing) target).scene().equals("CLEARANCE")
                    ? "platform.clearance.review"
                    : "platform.wholesale.review";
            if (caseSupport.hasPlatformAny(tx, actor, Set.of(scenePermission, "platform.catalog.manage"))) {
                return;
            }
        }
        if (Set.of("payments", "vouchers", "refunds", "invoices").contains(kind)
                && caseSupport.hasPlatformAny(
                        tx,
                        actor,
                        Set.of("platform.payment.verify", "platform.reconciliation.read"))) {
            return;
        }
        if (kind.equals("reconciliation")
                && caseSupport.hasPlatformPermission(tx, actor, "platform.reconciliation.read")) {
            return;
        }
        if (kind.equals("orders")
                && caseSupport.hasPlatformAny(
                        tx,
                        actor,
                        Set.of("platform.order.read", "platform.aftersales.decide", "platform.payment.verify"))) {
            return;
        }
        if (kind.equals("shipments")) {
            if (caseSupport.hasPlatformAny(tx, actor, Set.of("platform.order.read", "platform.aftersales.decide")))
                return;
            if (target instanceof Shipment sh
                    && sh.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                    && caseSupport.isActiveSupplierMember(tx, actor, sh.supplierId())) {
                return;
            }
        }
        if (kind.equals("dispatches")) {
            if (caseSupport.hasPlatformAny(tx, actor, Set.of("platform.order.read", "platform.reconciliation.read")))
                return;
            if (target instanceof FulfillmentDispatch d
                    && caseSupport.isActiveSupplierMember(tx, actor, d.supplierId())) {
                return;
            }
        }
        if (kind.equals("suppliers")
                && caseSupport.hasPlatformAny(tx, actor,
                        Set.of("platform.merchant.review", "platform.order.read", "platform.reconciliation.read"))) {
            return;
        }
        if (kind.equals("wechatShipping")
                && caseSupport.hasPlatformAny(tx, actor, Set.of("platform.payment.verify", "platform.order.read"))) {
            return;
        }
        if (kind.equals("aftersales")
                && caseSupport.hasPlatformPermission(tx, actor, "platform.aftersales.decide")) {
            return;
        }
        if (!target.merchantId().isBlank()
                && !Set.of("vouchers", "reconciliation", "inbox", "audit", "outbox").contains(kind)) {
            if (kind.equals("merchants")
                    && !caseSupport.merchantPermissions(tx, actor, target.merchantId()).isEmpty()) {
                return;
            }
            if (kind.equals("listings")) {
                var permissions = ((Listing) target).scene().equals("CLEARANCE")
                        ? Set.of("merchant.clearance.create", "merchant.clearance.edit", "merchant.inventory.read")
                        : Set.of(
                                "merchant.wholesale.create",
                                "merchant.wholesale.edit",
                                "merchant.inventory.read");
                if (caseSupport.hasMerchantAny(tx, actor, target.merchantId(), permissions)) {
                    return;
                }
            } else if (!kind.equals("merchants")
                    && caseSupport.hasMerchantAny(
                            tx,
                            actor,
                            target.merchantId(),
                            merchantReadPermissions(kind))) {
                return;
            }
        }
        throw new BusinessException("NOT_FOUND");
    }

    private void platformRead(ReadRepository tx, Actor actor, String view) {
        switch (view) {
            case "merchants", "storefronts" -> caseSupport.platform(tx, actor, "platform.merchant.review");
            case "pickupPoints" -> caseSupport.platformAny(
                    tx,
                    actor,
                    Set.of("platform.merchant.review", "platform.order.read", "platform.catalog.manage"));
            case "reviews" -> caseSupport.platformAny(
                    tx,
                    actor,
                    Set.of(
                            "platform.merchant.review",
                            "platform.clearance.review",
                            "platform.wholesale.review",
                            "platform.audit.read"));
            case "lots" -> caseSupport.platformAny(
                    tx,
                    actor,
                    Set.of("platform.clearance.review", "platform.catalog.manage"));
            case "offers", "mixed" -> caseSupport.platformAny(
                    tx,
                    actor,
                    Set.of("platform.wholesale.review", "platform.catalog.manage"));
            case "listings" -> caseSupport.platformAny(
                    tx,
                    actor,
                    Set.of(
                            "platform.clearance.review",
                            "platform.wholesale.review",
                            "platform.catalog.manage"));
            case "wechatShipping" ->
                caseSupport.platformAny(tx, actor, Set.of("platform.payment.verify", "platform.order.read"));
            case "payments", "vouchers", "refunds", "invoices" -> caseSupport.platformAny(
                    tx,
                    actor,
                    Set.of("platform.payment.verify", "platform.reconciliation.read"));
            case "reconciliation" -> caseSupport.platform(tx, actor, "platform.reconciliation.read");
            case "aftersales" -> caseSupport.platform(tx, actor, "platform.aftersales.decide");
            case "orders" -> caseSupport.platformAny(
                    tx,
                    actor,
                    Set.of("platform.order.read", "platform.aftersales.decide", "platform.payment.verify"));
            case "shipments" -> caseSupport.platformAny(
                    tx,
                    actor,
                    Set.of("platform.order.read", "platform.aftersales.decide"));
            case "suppliers" -> caseSupport.platformAny(
                    tx,
                    actor,
                    Set.of("platform.merchant.review", "platform.order.read", "platform.reconciliation.read"));
            case "dispatches" -> caseSupport.platformAny(
                    tx,
                    actor,
                    Set.of("platform.order.read", "platform.reconciliation.read"));
            default -> throw new BusinessException("FORBIDDEN");
        }
    }

    private Set<String> merchantReadPermissions(String kind) {
        return switch (kind) {
            case "lots" -> Set.of(
                    "merchant.clearance.create",
                    "merchant.clearance.edit",
                    "merchant.inventory.read");
            case "offers", "mixed" -> Set.of(
                    "merchant.wholesale.create",
                    "merchant.wholesale.edit",
                    "merchant.inventory.read");
            case "listings" -> Set.of(
                    "merchant.clearance.create",
                    "merchant.clearance.edit",
                    "merchant.wholesale.create",
                    "merchant.wholesale.edit",
                    "merchant.inventory.read");
            case "inventory" -> Set.of("merchant.inventory.read", "merchant.inventory.adjust");
            case "quotes", "appointments" -> Set.of("merchant.quote.read", "merchant.quote.reply");
            case "roles", "roleBindings" -> Set.of("merchant.staff.manage");
            case "storefronts" -> Set.of("merchant.shop.edit", "merchant.staff.manage");
            case "pickupPoints" -> Set.of(
                    "merchant.shop.edit",
                    "merchant.order.read",
                    "merchant.order.ship",
                    "merchant.pickup.verify",
                    "merchant.staff.manage");
            case "reviews" -> Set.of(
                    "merchant.clearance.create",
                    "merchant.clearance.edit",
                    "merchant.wholesale.create",
                    "merchant.wholesale.edit",
                    "merchant.shop.edit",
                    "merchant.staff.manage");
            case "aftersales", "payments", "refunds" -> Set.of(
                    "merchant.aftersales.read",
                    "merchant.aftersales.review",
                    "merchant.refund.request");
            case "invoices" -> Set.of("merchant.order.read");
            case "wechatShipping" -> Set.of("merchant.order.read", "merchant.order.ship");
            case "orders", "shipments" -> Set.of(
                    "merchant.order.read",
                    "merchant.order.ship",
                    "merchant.pickup.verify");
            case "suppliers" -> Set.of(
                    "merchant.staff.manage",
                    "merchant.order.read",
                    "merchant.order.ship",
                    "merchant.wholesale.create",
                    "merchant.wholesale.edit",
                    "merchant.clearance.create",
                    "merchant.clearance.edit");
            case "dispatches" -> Set.of(
                    "merchant.order.read",
                    "merchant.order.ship");
            default -> throw new BusinessException("FORBIDDEN");
        };
    }
}
