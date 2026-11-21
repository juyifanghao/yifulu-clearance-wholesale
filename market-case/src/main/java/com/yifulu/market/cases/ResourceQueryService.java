package com.yifulu.market.cases;

import com.yifulu.market.domain.catalog.Listing;
import com.yifulu.market.domain.identity.RoleBinding;
import com.yifulu.market.domain.identity.RoleDefinition;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.trade.Delivery;
import com.yifulu.market.domain.trade.TradeOrder;
import com.yifulu.market.domain.wholesale.*;
import java.util.*;

/** 通用资源读取与分页；权限解析委托给 ReadAccessPolicy。 */
public final class ResourceQueryService {
    private final CaseSupport s;
    private final ReadAccessPolicy access;

    public ResourceQueryService(CaseSupport support, ReadAccessPolicy access) {
        this.s = support;
        this.access = access;
    }

    public Aggregate resource(Actor actor, String kind, String id) {
        return s.uow.readOnly(tx -> {
            s.user(tx, actor);
            Class<? extends Aggregate> type = ReadView.of(kind).type();
            Aggregate target = tx.get(type, id);
            access.authorizeResource(tx, actor, target, kind);
            if (target instanceof TradeOrder order
                    && !order.ownerId().equals(actor.userId())
                    && !s.hasMerchantAny(
                            tx,
                            actor,
                            order.merchantId(),
                            Set.of("merchant.order.read", "merchant.order.ship", "merchant.pickup.verify")
                    )) {
                return maskOrder(order);
            }
            return target;
        });
    }

    public ReadPage list(
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String cursor,
            String state
    ) {
        return s.uow.readOnly(tx -> {
            s.user(tx, actor);
            Class<? extends Aggregate> type = ReadView.of(view).type();
            var listScope = access.listScope(tx, actor, view, scope, merchantId);
            var rows = tx.query(
                    type,
                    new Repository.Query(
                            listScope.ownerId(),
                            listScope.merchantId(),
                            blank(state),
                            blank(cursor),
                            100
                    )
            );
            List<?> filtered = rows;
            if (view.equals("listings")
                    && "platform".equals(scope)
                    && !s.hasPlatformPermission(tx, actor, "platform.catalog.manage")) {
                boolean clearance = s.hasPlatformPermission(tx, actor, "platform.clearance.review");
                boolean wholesale = s.hasPlatformPermission(tx, actor, "platform.wholesale.review");
                filtered = rows.stream()
                        .filter(row -> {
                            var listing = (Listing) row;
                            return listing.scene().equals("CLEARANCE") ? clearance : wholesale;
                        })
                        .toList();
            }
            if (view.equals("orders") && "platform".equals(scope)) {
                filtered = filtered.stream().map(row -> maskOrder((TradeOrder) row)).toList();
            }
            return new ReadPage(filtered, rows.size() == 100 ? rows.get(rows.size() - 1).id() : null);
        });
    }

    /**
     * BUYER_ORG 角色没有 merchant_id 索引，只能在已授权的组织作用域内做有界扫描。
     * cursor 始终指向已完整扫描的存储页，避免跨组织过滤后漏页。
     */
    public ReadPage listBuyerOrganizationRoles(
            Actor actor,
            String view,
            String organizationId,
            String cursor,
            String state
    ) {
        if (!Set.of("roles", "roleBindings").contains(view)) {
            throw new com.yifulu.market.types.BusinessException("NOT_FOUND");
        }
        return s.uow.readOnly(tx -> {
            s.user(tx, actor);
            String requiredPermission = view.equals("roles")
                    ? "buyer.role.manage"
                    : "buyer.member.manage";
            s.buyerOrganization(tx, actor, organizationId, requiredPermission);
            Class<? extends Aggregate> type = ReadView.of(view).type();
            var result = new ArrayList<Aggregate>();
            String scanCursor = blank(cursor);
            String nextCursor = null;
            while (result.size() < 100) {
                var page = tx.query(
                        type,
                        new Repository.Query(null, null, blank(state), scanCursor, 100)
                );
                for (var row : page) {
                    if (row instanceof RoleDefinition role
                            && role.scopeType().equals("BUYER_ORG")
                            && role.scopeId().equals(organizationId)) {
                        result.add(role);
                    } else if (row instanceof RoleBinding binding
                            && binding.scopeType().equals("BUYER_ORG")
                            && binding.scopeId().equals(organizationId)) {
                        result.add(binding);
                    }
                }
                scanCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
                if (page.size() < 100) {
                    nextCursor = null;
                    break;
                }
                if (result.size() >= 100) {
                    nextCursor = scanCursor;
                    break;
                }
            }
            return new ReadPage(result, nextCursor);
        });
    }

    private static String blank(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private TradeOrder maskOrder(TradeOrder order) {
        var delivery = order.delivery();
        return new TradeOrder(
                order.id(),
                order.version(),
                order.ownerId(),
                order.merchantId(),
                order.scene(),
                order.lines(),
                order.goodsCents(),
                order.freightCents(),
                order.totalCents(),
                new Delivery(delivery.method(), delivery.receiver(), maskPhone(delivery.phone()), delivery.address()),
                order.payeeRef(),
                order.state(),
                order.paymentState(),
                order.shipped(),
                order.received(),
                order.refundBudget(),
                order.createdAt(),
                order.expiresAt()
        );
    }

    private static String maskPhone(String phone) {
        if (phone == null || phone.length() < 7) {
            return "***";
        }
        return phone.substring(0, 3) + "****" + phone.substring(phone.length() - 4);
    }

}

