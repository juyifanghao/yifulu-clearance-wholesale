package com.yifulu.market.cases;

import com.yifulu.market.domain.catalog.Listing;
import com.yifulu.market.domain.fulfillment.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.Shipment;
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
            if (target instanceof FulfillmentDispatch dispatch
                    && !s.platformRoles(tx, actor).contains("ADMIN")
                    && !s.hasPlatformPermission(tx, actor, "platform.reconciliation.read")
                    && !s.hasMerchantAny(tx, actor, dispatch.merchantId(), Set.of("merchant.order.read", "merchant.order.ship"))) {
                return dispatch.forSupplierView();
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
        return list(actor, view, scope, merchantId, null, cursor, state);
    }

    public ReadPage list(
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String supplierId,
            String cursor,
            String state
    ) {
        return s.uow.readOnly(tx -> {
            s.user(tx, actor);
            Class<? extends Aggregate> type = ReadView.of(view).type();
            var listScope = access.listScope(tx, actor, view, scope, merchantId, supplierId);
            if ("supplier".equals(scope)) {
                Set<String> allowedSuppliers = (supplierId != null && !supplierId.isBlank())
                        ? Set.of(supplierId.strip())
                        : s.activeSupplierIds(tx, actor);
                if (view.equals("dispatches")) {
                    var rows = tx.query(
                            FulfillmentDispatch.class,
                            new Repository.Query(listScope.ownerId(), null, blank(state), blank(cursor), 100)
                    );
                    var filtered = rows.stream()
                            .filter(d -> allowedSuppliers.contains(d.supplierId()))
                            .map(FulfillmentDispatch::forSupplierView)
                            .toList();
                    return new ReadPage(filtered, rows.size() == 100 ? rows.get(rows.size() - 1).id() : null);
                }
                if (view.equals("shipments")) {
                    var rows = tx.query(
                            Shipment.class,
                            new Repository.Query(null, null, blank(state), blank(cursor), 100)
                    );
                    var filtered = rows.stream()
                            .filter(sh -> sh.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                                    && allowedSuppliers.contains(sh.supplierId()))
                            .toList();
                    return new ReadPage(filtered, rows.size() == 100 ? rows.get(rows.size() - 1).id() : null);
                }
            }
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
                new Delivery(
                        delivery.method(),
                        delivery.receiver(),
                        maskPhone(delivery.phone()),
                        delivery.address(),
                        delivery.pickupPointId(),
                        delivery.pickupPointName(),
                        delivery.pickupPointPhone(),
                        delivery.pickupPointHours()
                ),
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

