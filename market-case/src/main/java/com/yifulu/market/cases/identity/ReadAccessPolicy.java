package com.yifulu.market.cases.identity;

import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 查询视图与资源的授权矩阵。 */
@Service
public class ReadAccessPolicy {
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
            "suppliers", "dispatches", "reviews", "reconciliation", "audit", "roles", "roleBindings");
    private static final Set<String> ROLE_RESOURCE_KINDS = Set.of("roles", "roleBindings");
    private static final Set<String> NON_MERCHANT_RESOURCE_KINDS = Set.of(
            "vouchers", "reconciliation", "inbox", "audit");

    /** 单一真源：商家售后只读权限集合（供 ReadAccessPolicy、EvidenceCases、DashboardQueryService 共享，防漂移）。 */
    public static final Set<String> MERCHANT_AFTERSALES_READ_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_AFTERSALES_READ,
            PermissionCatalog.MERCHANT_AFTERSALES_REVIEW,
            PermissionCatalog.MERCHANT_REFUND_REQUEST);

    /** 单一真源：平台售后只读权限集合（含纯财务退款发起权限，保持 读权限集合 ⊇ 写命令权限集合）。 */
    public static final Set<String> PLATFORM_AFTERSALES_READ_PERMISSIONS = Set.of(
            PermissionCatalog.PLATFORM_AFTERSALES_DECIDE,
            PermissionCatalog.PLATFORM_PAYMENT_VERIFY);

    /** 单一真源：商家看货预约读权限集合（含清仓编辑权限，与 AppointmentCases 写命令对齐）。 */
    public static final Set<String> MERCHANT_APPOINTMENT_READ_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_QUOTE_READ,
            PermissionCatalog.MERCHANT_QUOTE_REPLY,
            PermissionCatalog.MERCHANT_CLEARANCE_EDIT);

    /** 单一真源：同商家商品图片凭证只读预览权限集合（店主天然拥有全部商家权限）。 */
    public static final Set<String> MERCHANT_PRODUCT_EVIDENCE_READ_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_CLEARANCE_CREATE,
            PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
            PermissionCatalog.MERCHANT_WHOLESALE_CREATE,
            PermissionCatalog.MERCHANT_WHOLESALE_EDIT,
            PermissionCatalog.MERCHANT_INVENTORY_READ,
            PermissionCatalog.MERCHANT_INVENTORY_ADJUST,
            PermissionCatalog.MERCHANT_SHOP_EDIT);

    /** 单一真源：入驻商家开票/驳回/红冲与发票记录读取授权集合（店主天然拥有全部商家权限）。 */
    public static final Set<String> MERCHANT_INVOICE_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_ORDER_READ,
            PermissionCatalog.MERCHANT_REFUND_REQUEST,
            PermissionCatalog.MERCHANT_SHOP_EDIT);

    /** 单一真源：同商家店铺档案只读权限集合（覆盖店主与全部合法业务角色，严守商户租户隔离）。 */
    public static final Set<String> MERCHANT_STOREFRONT_READ_PERMISSIONS = PermissionCatalog.merchantAll();

    /** Single source of truth for view -> platform list / platform resource / merchant permissions. */
    private static final Map<String, ReadRule> MATRIX = buildMatrix();

    private static Map<String, ReadRule> buildMatrix() {
        var rules = new HashMap<String, ReadRule>();
        // shape helpers: most views use the same platform permission set for list and resource
        rules.put("merchants", platformOnly(Set.of(PermissionCatalog.PLATFORM_MERCHANT_REVIEW)));
        rules.put("storefronts", both(Set.of(PermissionCatalog.PLATFORM_MERCHANT_REVIEW),
                MERCHANT_STOREFRONT_READ_PERMISSIONS));
        rules.put("pickupPoints", both(
                Set.of(PermissionCatalog.PLATFORM_MERCHANT_REVIEW, PermissionCatalog.PLATFORM_ORDER_READ,
                        PermissionCatalog.PLATFORM_CATALOG_MANAGE),
                Set.of(PermissionCatalog.MERCHANT_SHOP_EDIT, PermissionCatalog.MERCHANT_ORDER_READ,
                        PermissionCatalog.MERCHANT_ORDER_SHIP, PermissionCatalog.MERCHANT_PICKUP_VERIFY,
                        PermissionCatalog.MERCHANT_STAFF_MANAGE)));
        rules.put("reviews", both(
                Set.of(PermissionCatalog.PLATFORM_MERCHANT_REVIEW, PermissionCatalog.PLATFORM_CLEARANCE_REVIEW,
                        PermissionCatalog.PLATFORM_WHOLESALE_REVIEW,
                        PermissionCatalog.PLATFORM_AUDIT_READ),
                Set.of(PermissionCatalog.MERCHANT_CLEARANCE_CREATE, PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
                        PermissionCatalog.MERCHANT_WHOLESALE_CREATE,
                        PermissionCatalog.MERCHANT_WHOLESALE_EDIT, PermissionCatalog.MERCHANT_SHOP_EDIT,
                        PermissionCatalog.MERCHANT_STAFF_MANAGE)));
        rules.put("lots",
                both(Set.of(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW, PermissionCatalog.PLATFORM_CATALOG_MANAGE),
                        Set.of(PermissionCatalog.MERCHANT_CLEARANCE_CREATE, PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
                                PermissionCatalog.MERCHANT_INVENTORY_READ, PermissionCatalog.MERCHANT_QUOTE_READ,
                                PermissionCatalog.MERCHANT_QUOTE_REPLY)));
        rules.put("offers",
                both(Set.of(PermissionCatalog.PLATFORM_WHOLESALE_REVIEW, PermissionCatalog.PLATFORM_CATALOG_MANAGE),
                        Set.of(PermissionCatalog.MERCHANT_WHOLESALE_CREATE, PermissionCatalog.MERCHANT_WHOLESALE_EDIT,
                                PermissionCatalog.MERCHANT_INVENTORY_READ)));
        rules.put("mixed",
                both(Set.of(PermissionCatalog.PLATFORM_WHOLESALE_REVIEW, PermissionCatalog.PLATFORM_CATALOG_MANAGE),
                        Set.of(PermissionCatalog.MERCHANT_WHOLESALE_CREATE, PermissionCatalog.MERCHANT_WHOLESALE_EDIT,
                                PermissionCatalog.MERCHANT_INVENTORY_READ)));
        // listings: platform resource permission is scene-specific, so the hook in authorizeResource handles it
        rules.put("listings", new ReadRule(
                Set.of(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW, PermissionCatalog.PLATFORM_WHOLESALE_REVIEW,
                        PermissionCatalog.PLATFORM_CATALOG_MANAGE),
                Set.of(),
                Set.of(PermissionCatalog.MERCHANT_CLEARANCE_CREATE, PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
                        PermissionCatalog.MERCHANT_WHOLESALE_CREATE,
                        PermissionCatalog.MERCHANT_WHOLESALE_EDIT, PermissionCatalog.MERCHANT_INVENTORY_READ)));
        rules.put("wechatShipping",
                both(Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY, PermissionCatalog.PLATFORM_ORDER_READ),
                        Set.of(PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP)));
        rules.put("payments",
                both(Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY, PermissionCatalog.PLATFORM_RECONCILIATION_READ),
                        MERCHANT_AFTERSALES_READ_PERMISSIONS));
        rules.put("vouchers", platformOnly(
                Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY, PermissionCatalog.PLATFORM_RECONCILIATION_READ)));
        rules.put("refunds",
                both(Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY, PermissionCatalog.PLATFORM_RECONCILIATION_READ),
                        MERCHANT_AFTERSALES_READ_PERMISSIONS));
        rules.put("invoices",
                both(Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY, PermissionCatalog.PLATFORM_RECONCILIATION_READ),
                        MERCHANT_INVOICE_PERMISSIONS));
        rules.put("reconciliation", platformOnly(Set.of(PermissionCatalog.PLATFORM_RECONCILIATION_READ)));
        rules.put("aftersales", both(PLATFORM_AFTERSALES_READ_PERMISSIONS, MERCHANT_AFTERSALES_READ_PERMISSIONS));
        rules.put("orders", both(
                Set.of(PermissionCatalog.PLATFORM_ORDER_READ, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE,
                        PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                Set.of(PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP,
                        PermissionCatalog.MERCHANT_PICKUP_VERIFY)));
        // Mainline (PR-BIZ-05) aligned list/resource visibility for shipments.
        rules.put("shipments", both(
                Set.of(PermissionCatalog.PLATFORM_ORDER_READ, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE),
                Set.of(PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP,
                        PermissionCatalog.MERCHANT_PICKUP_VERIFY)));
        rules.put("suppliers", both(
                Set.of(PermissionCatalog.PLATFORM_MERCHANT_REVIEW, PermissionCatalog.PLATFORM_ORDER_READ,
                        PermissionCatalog.PLATFORM_RECONCILIATION_READ),
                Set.of(PermissionCatalog.MERCHANT_STAFF_MANAGE, PermissionCatalog.MERCHANT_ORDER_READ,
                        PermissionCatalog.MERCHANT_ORDER_SHIP,
                        PermissionCatalog.MERCHANT_WHOLESALE_CREATE,
                        PermissionCatalog.MERCHANT_WHOLESALE_EDIT, PermissionCatalog.MERCHANT_CLEARANCE_CREATE,
                        PermissionCatalog.MERCHANT_CLEARANCE_EDIT)));
        rules.put("dispatches",
                both(Set.of(PermissionCatalog.PLATFORM_ORDER_READ, PermissionCatalog.PLATFORM_RECONCILIATION_READ),
                        Set.of(PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP)));
        rules.put("inventory", merchantOnly(
                Set.of(PermissionCatalog.MERCHANT_INVENTORY_READ, PermissionCatalog.MERCHANT_INVENTORY_ADJUST)));
        rules.put("quotes",
                merchantOnly(Set.of(PermissionCatalog.MERCHANT_QUOTE_READ, PermissionCatalog.MERCHANT_QUOTE_REPLY)));
        rules.put("appointments", merchantOnly(MERCHANT_APPOINTMENT_READ_PERMISSIONS));
        // roles: platform resource permission depends on the target's merchant scope; hook handles it
        rules.put("roles", new ReadRule(Set.of(PermissionCatalog.PLATFORM_ROLE_MANAGE), Set.of(),
                Set.of(PermissionCatalog.MERCHANT_STAFF_MANAGE)));
        rules.put("roleBindings", new ReadRule(Set.of(PermissionCatalog.PLATFORM_ROLE_MANAGE), Set.of(),
                Set.of(PermissionCatalog.MERCHANT_STAFF_MANAGE)));
        rules.put("audit", platformOnly(Set.of(PermissionCatalog.PLATFORM_AUDIT_READ)));
        rules.put("categories", platformOnly(Set.of(PermissionCatalog.PLATFORM_CATALOG_MANAGE)));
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

    private final ActorAuthorization authorization;

    public ReadAccessPolicy(CaseSupport support) {
        this((ActorAuthorization) support);
    }

    @Autowired
    public ReadAccessPolicy(ActorAuthorization authorization) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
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
        authorization.user(tx, actor);
        String owner = null;
        String merchant = null;
        if (view.equals("inbox")) {
            owner = actor.userId();
        } else if (view.equals("invoiceProfiles")) {
            require(!"platform".equals(scope) && !"merchant".equals(scope), CommonErrorCode.FORBIDDEN);
            owner = actor.userId();
        } else if (view.equals("vouchers") && "merchant".equals(scope)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        } else if (view.equals("merchants")) {
            authorization.platform(tx, actor, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
        } else if (view.equals("roles") || view.equals("roleBindings")) {
            if ("platform".equals(scope)) {
                merchant = "";
                authorization.platform(tx, actor, PermissionCatalog.PLATFORM_ROLE_MANAGE);
            } else if ("merchant".equals(scope)) {
                merchant = Checks.text(merchantId, "MERCHANT", 80);
                authorization.merchant(tx, actor, merchant, PermissionCatalog.MERCHANT_STAFF_MANAGE);
            } else {
                throw new BusinessException(CommonErrorCode.FORBIDDEN);
            }
        } else if (view.equals("audit")) {
            authorization.platform(tx, actor, PermissionCatalog.PLATFORM_AUDIT_READ);
        } else if (view.equals("categories")) {
            authorization.platform(tx, actor, PermissionCatalog.PLATFORM_CATALOG_MANAGE);
        } else if (view.equals("reconciliation")) {
            authorization.platform(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ);
        } else if ("platform".equals(scope)) {
            platformRead(tx, actor, view);
            if (view.equals("pickupPoints") && merchantId != null && !merchantId.isBlank()) {
                merchant = Checks.text(merchantId, "MERCHANT", 80);
            }
        } else if ("merchant".equals(scope)) {
            merchant = Checks.text(merchantId, "MERCHANT", 80);
            authorization.merchantAny(tx, actor, merchant, merchantReadPermissions(view));
            if (view.equals("dispatches") && supplierId != null && !supplierId.isBlank()) {
                owner = Checks.text(supplierId, "SUPPLIER_ID", 80);
            }
        } else if ("supplier".equals(scope)) {
            require(Set.of("dispatches", "shipments").contains(view), CommonErrorCode.FORBIDDEN);
            if (supplierId != null && !supplierId.isBlank()) {
                String sid = Checks.text(supplierId, "SUPPLIER_ID", 80);
                authorization.supplier(tx, actor, sid);
                if (view.equals("dispatches"))
                    owner = sid;
            } else {
                require(!authorization.activeSupplierIds(tx, actor).isEmpty(), CommonErrorCode.FORBIDDEN);
            }
        } else {
            require(!BUYER_VIEWS.contains(view), CommonErrorCode.FORBIDDEN);
            owner = actor.userId();
        }
        return new ListScope(owner, merchant);
    }

    public void authorizeResource(ReadRepository tx, Actor actor, Aggregate target, String kind) {
        authorizeResourceInternal(tx, actor, target, target.ownerId(), target.merchantId(), kind);
    }

    public void authorizeResource(
            ReadRepository tx, Actor actor, String ownerId, String merchantId, String kind) {
        authorizeResourceInternal(tx, actor, null, ownerId == null ? "" : ownerId,
                merchantId == null ? "" : merchantId, kind);
    }

    private void authorizeResourceInternal(
            ReadRepository tx, Actor actor, Aggregate target, String ownerId, String merchantId, String kind) {
        authorization.user(tx, actor);
        if (!NO_OWNER_FAST_PATH_KINDS.contains(kind) && ownerId.equals(actor.userId())) {
            return;
        }
        if (authorization.platformRoles(tx, actor).contains(PermissionCatalog.ROLE_ADMIN)) {
            return;
        }
        if (ROLE_RESOURCE_KINDS.contains(kind)) {
            if (hasRoleResourceAccess(tx, actor, merchantId)) {
                return;
            }
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        if (hasPlatformOrSupplierResourceAccess(tx, actor, target, kind)
                || hasMerchantResourceAccess(tx, actor, target, merchantId, kind)) {
            return;
        }
        throw new BusinessException(CommonErrorCode.NOT_FOUND);
    }

    private boolean hasRoleResourceAccess(ReadRepository tx, Actor actor, String merchantId) {
        return merchantId.isBlank()
                ? authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_ROLE_MANAGE)
                : authorization.hasMerchantPermission(
                        tx, actor, merchantId, PermissionCatalog.MERCHANT_STAFF_MANAGE);
    }

    private boolean hasPlatformOrSupplierResourceAccess(
            ReadRepository tx, Actor actor, Aggregate target, String kind) {
        if (kind.equals("listings")) {
            String scenePermission = ((Listing) target).sceneEnum() == MarketScene.CLEARANCE
                    ? PermissionCatalog.PLATFORM_CLEARANCE_REVIEW
                    : PermissionCatalog.PLATFORM_WHOLESALE_REVIEW;
            return authorization.hasPlatformAny(tx, actor,
                    Set.of(scenePermission, PermissionCatalog.PLATFORM_CATALOG_MANAGE));
        }
        if (kind.equals("shipments")) {
            return authorization.hasPlatformAny(tx, actor, platformResource("shipments"))
                    || (target instanceof Shipment sh
                            && sh.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                            && authorization.isActiveSupplierMember(tx, actor, sh.supplierId()));
        }
        if (kind.equals("dispatches")) {
            return authorization.hasPlatformAny(tx, actor, platformResource("dispatches"))
                    || (target instanceof FulfillmentDispatch d
                            && authorization.isActiveSupplierMember(tx, actor, d.supplierId()));
        }
        var platform = platformResource(kind);
        return !platform.isEmpty() && authorization.hasPlatformAny(tx, actor, platform);
    }

    private boolean hasMerchantResourceAccess(
            ReadRepository tx, Actor actor, Aggregate target, String merchantId, String kind) {
        if (merchantId.isBlank() || NON_MERCHANT_RESOURCE_KINDS.contains(kind)) {
            return false;
        }
        if (kind.equals("merchants")) {
            return !authorization.merchantPermissions(tx, actor, merchantId).isEmpty();
        }
        if (kind.equals("listings")) {
            var permissions = ((Listing) target).sceneEnum() == MarketScene.CLEARANCE
                    ? Set.of(PermissionCatalog.MERCHANT_CLEARANCE_CREATE, PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
                            PermissionCatalog.MERCHANT_INVENTORY_READ)
                    : Set.of(
                            PermissionCatalog.MERCHANT_WHOLESALE_CREATE,
                            PermissionCatalog.MERCHANT_WHOLESALE_EDIT,
                            PermissionCatalog.MERCHANT_INVENTORY_READ);
            return authorization.hasMerchantAny(tx, actor, merchantId, permissions);
        }
        return authorization.hasMerchantAny(tx, actor, merchantId, merchantReadPermissions(kind));
    }

    private void platformRead(ReadRepository tx, Actor actor, String view) {
        var rule = MATRIX.get(view);
        if (rule == null || rule.platformList().isEmpty()) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        authorization.platformAny(tx, actor, rule.platformList());
    }

    private Set<String> merchantReadPermissions(String kind) {
        var rule = MATRIX.get(kind);
        if (rule == null || rule.merchant().isEmpty()) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        return rule.merchant();
    }
}
