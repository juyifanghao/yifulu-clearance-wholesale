package com.yifulu.market.cases;

import com.yifulu.market.domain.cart.Cart;
import com.yifulu.market.domain.catalog.Category;
import com.yifulu.market.domain.shared.*;
import java.util.*;

/** HTTP 查询入口；按读模型职责委派，不承载具体授权或组装逻辑。 */
public final class QueryFacade {
    private final IdentityQueryService identity;
    private final CatalogQueryService catalog;
    private final DashboardQueryService dashboard;
    private final ResourceQueryService resources;

    public QueryFacade(CaseSupport support) {
        this.identity = new IdentityQueryService(support);
        this.catalog = new CatalogQueryService(support);
        var access = new ReadAccessPolicy(support);
        this.dashboard = new DashboardQueryService(support);
        this.resources = new ResourceQueryService(support, access);
    }

    public Map<String, Object> me(Actor actor) {
        return identity.me(actor);
    }

    public List<Category> categories(String scene) {
        return catalog.categories(scene);
    }

    public Map<String, Object> shop(String merchantId) {
        return catalog.shop(merchantId);
    }

    public ReadPage catalog(String scene, String search, String merchant, String cursor) {
        return catalog.catalog(scene, search, merchant, cursor);
    }

    public ReadPage catalog(
            String scene,
            String category,
            String saleMode,
            String spuId,
            String search,
            String merchant,
            String cursor
    ) {
        return catalog.catalog(scene, category, saleMode, spuId, search, merchant, cursor);
    }

    public Map<String, Object> detail(String id) {
        return catalog.detail(id);
    }

    public Cart cart(Actor actor) {
        return catalog.cart(actor);
    }

    public Map<String, Object> cartView(Actor actor) {
        return catalog.cartView(actor);
    }

    public Map<String, Object> dashboard(Actor actor, String scope, String merchantId, String window) {
        return dashboard.dashboard(actor, scope, merchantId, window);
    }

    public Aggregate resource(Actor actor, String kind, String id) {
        return resources.resource(actor, kind, id);
    }

    public ReadPage list(
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String cursor,
            String state
    ) {
        if (scope.equals("buyerOrg")
                && (view.equals("roles") || view.equals("roleBindings"))) {
            return resources.listBuyerOrganizationRoles(
                    actor,
                    view,
                    merchantId,
                    cursor,
                    state
            );
        }
        return resources.list(actor, view, scope, merchantId, cursor, state);
    }
}

