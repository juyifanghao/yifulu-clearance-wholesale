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

    /**
     * Declared permission sets for one view/kind.
     * Empty sets mean "not allowed on this path"; the divergence between list and resource
     * permissions (if any) is explicit here instead of being hidden in separate methods.
     */
    public record ReadRule(Set<String> platformList, Set<String> platformResource, Set<String> merchant) {
        public ReadRule {
            platformList = Set.copyOf(platformList);
            platformResource = Set.copyOf(platformResource);
            merchant = Set.copyOf(merchant);
        }
    }

    private static final Set<String> BUYER_VIEWS = Set.of("listings", "inventory", "offers", "lots", "mixed", "reviews",
            "storefronts", "pickupPoints", "categories", "suppliers", "dispatches", "wechatShipping");
    private static final Set<String> NO_OWNER_FAST_PATH_KINDS = Set.of(
            "suppliers", "dispatches", "reviews", "reconciliation", "audit", "outbox", "roles", "roleBindings");

    /** Single source of truth for view -> platform list / platform resource / merchant permissions. */
    private static final Map<String, ReadRule> MATRIX = buildMatrix();

    private static Map<String, ReadRule> buildMatrix() {
        var rules = new HashMap<String, ReadRule>();
        // shape helpers: most views use the same platform permission set for list and resource
        rules.put("merchants", platformOnly(Set.of("platform.merchant.review")));
        rules.put("storefronts", both(Set.of("platform.merchant.review"),
                Set.of("merchant.shop.edit", "merchant.staff.manage")));
        rules.put("pickupPoints", both(
                Set.of("platform.merchant.review", "platform.order.read", "platform.catalog.manage"),
                Set.of("merchant.shop.edit", "merchant.order.read", "merchant.order.ship", "merchant.pickup.verify",
                        "merchant.staff.manage")));
        rules.put("reviews", both(
                Set.of("platform.merchant.review", "platform.clearance.review", "platform.wholesale.review",
                        "platform.audit.read"),
                Set.of("merchant.clearance.create", "merchant.clearance.edit", "merchant.wholesale.create",
                        "merchant.wholesale.edit", "merchant.shop.edit", "merchant.staff.manage")));
        rules.put("lots", both(Set.of("platform.clearance.review", "platform.catalog.manage"),
                Set.of("merchant.clearance.create", "merchant.clearance.edit", "merchant.inventory.read")));
        rules.put("offers", both(Set.of("platform.wholesale.review", "platform.catalog.manage"),
                Set.of("merchant.wholesale.create", "merchant.wholesale.edit", "merchant.inventory.read")));
        rules.put("mixed", both(Set.of("platform.wholesale.review", "platform.catalog.manage"),
                Set.of("merchant.wholesale.create", "merchant.wholesale.edit", "merchant.inventory.read")));
        // listings: platform resource permission is scene-specific, so the hook in authorizeResource handles it
        rules.put("listings", new ReadRule(
                Set.of("platform.clearance.review", "platform.wholesale.review", "platform.catalog.manage"),
                Set.of(),
                Set.of("merchant.clearance.create", "merchant.clearance.edit", "merchant.wholesale.create",
                        "merchant.wholesale.edit", "merchant.inventory.read")));
        rules.put("wechatShipping", both(Set.of("platform.payment.verify", "platform.order.read"),
                Set.of("merchant.order.read", "merchant.order.ship")));
        rules.put("payments", both(Set.of("platform.payment.verify", "platform.reconciliation.read"),
                Set.of("merchant.aftersales.read", "merchant.aftersales.review", "merchant.refund.request")));
        rules.put("vouchers", platformOnly(Set.of("platform.payment.verify", "platform.reconciliation.read")));
        rules.put("refunds", both(Set.of("platform.payment.verify", "platform.reconciliation.read"),
                Set.of("merchant.aftersales.read", "merchant.aftersales.review", "merchant.refund.request")));
        rules.put("invoices", both(Set.of("platform.payment.verify", "platform.reconciliation.read"),
                Set.of("merchant.order.read")));
        rules.put("reconciliation", platformOnly(Set.of("platform.reconciliation.read")));
        rules.put("aftersales", both(Set.of("platform.aftersales.decide"),
                Set.of("merchant.aftersales.read", "merchant.aftersales.review", "merchant.refund.request")));
        rules.put("orders", both(
                Set.of("platform.order.read", "platform.aftersales.decide", "platform.payment.verify"),
                Set.of("merchant.order.read", "merchant.order.ship", "merchant.pickup.verify")));
        // Known list/resource divergence kept intentionally until a product/security decision:
        // list allows aftersales.decide; single-resource read only allows platform.order.read.
        rules.put("shipments", new ReadRule(
                Set.of("platform.order.read", "platform.aftersales.decide"),
                Set.of("platform.order.read"),
                Set.of("merchant.order.read", "merchant.order.ship", "merchant.pickup.verify")));
        rules.put("suppliers", both(
                Set.of("platform.merchant.review", "platform.order.read", "platform.reconciliation.read"),
                Set.of("merchant.staff.manage", "merchant.order.read", "merchant.order.ship",
                        "merchant.wholesale.create",
                        "merchant.wholesale.edit", "merchant.clearance.create", "merchant.clearance.edit")));
        rules.put("dispatches", both(Set.of("platform.order.read", "platform.reconciliation.read"),
                Set.of("merchant.order.read", "merchant.order.ship")));
        rules.put("inventory", merchantOnly(Set.of("merchant.inventory.read", "merchant.inventory.adjust")));
        rules.put("quotes", merchantOnly(Set.of("merchant.quote.read", "merchant.quote.reply")));
        rules.put("appointments", merchantOnly(Set.of("merchant.quote.read", "merchant.quote.reply")));
        // roles: platform resource permission depends on the target's merchant scope; hook handles it
        rules.put("roles", new ReadRule(Set.of("platform.role.manage"), Set.of(), Set.of("merchant.staff.manage")));
        rules.put("roleBindings", new ReadRule(Set.of("platform.role.manage"), Set.of(),
                Set.of("merchant.staff.manage")));
        rules.put("audit", platformOnly(Set.of("platform.audit.read")));
        rules.put("categories", platformOnly(Set.of("platform.catalog.manage")));
        rules.put("outbox", new ReadRule(Set.of(), Set.of(), Set.of()));
        rules.put("inbox", new ReadRule(Set.of(), Set.of(), Set.of()));
        rules.put("invoiceProfiles", new ReadRule(Set.of(), Set.of(), Set.of()));
        return Map.copyOf(rules);
    }

    private static ReadRule both(Set<String> platform, Set<String> merchant) {
        return new ReadRule(platform, platform, merchant);
    }

    private static ReadRule platformOnly(Set<String> platform) {
        return new ReadRule(platform, platform, Set.of());
    }

    private static ReadRule merchantOnly(Set<String> merchant) {
        return new ReadRule(Set.of(), Set.of(), merchant);
    }

    /** Immutable declared matrix, exposed for completeness tests and tooling. */
    public static Map<String, ReadRule> matrix() {
        return MATRIX;
    }

    private static Set<String> platformResource(String kind) {
        var rule = MATRIX.get(kind);
        return rule == null ? Set.of() : rule.platformResource();
    }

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
        if (kind.equals("listings")) {
            String scenePermission = ((Listing) target).scene().equals("CLEARANCE")
                    ? "platform.clearance.review"
                    : "platform.wholesale.review";
            if (caseSupport.hasPlatformAny(tx, actor, Set.of(scenePermission, "platform.catalog.manage"))) {
                return;
            }
        } else if (kind.equals("shipments")) {
            if (caseSupport.hasPlatformAny(tx, actor, platformResource("shipments")))
                return;
            if (target instanceof Shipment sh
                    && sh.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                    && caseSupport.isActiveSupplierMember(tx, actor, sh.supplierId())) {
                return;
            }
        } else if (kind.equals("dispatches")) {
            if (caseSupport.hasPlatformAny(tx, actor, platformResource("dispatches")))
                return;
            if (target instanceof FulfillmentDispatch d
                    && caseSupport.isActiveSupplierMember(tx, actor, d.supplierId())) {
                return;
            }
        } else {
            var platform = platformResource(kind);
            if (!platform.isEmpty() && caseSupport.hasPlatformAny(tx, actor, platform)) {
                return;
            }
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
        var rule = MATRIX.get(view);
        if (rule == null || rule.platformList().isEmpty()) {
            throw new BusinessException("FORBIDDEN");
        }
        caseSupport.platformAny(tx, actor, rule.platformList());
    }

    private Set<String> merchantReadPermissions(String kind) {
        var rule = MATRIX.get(kind);
        if (rule == null || rule.merchant().isEmpty()) {
            throw new BusinessException("FORBIDDEN");
        }
        return rule.merchant();
    }
}
