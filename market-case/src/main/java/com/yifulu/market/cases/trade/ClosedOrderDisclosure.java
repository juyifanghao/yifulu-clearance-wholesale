package com.yifulu.market.cases.trade;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;

/** 银行和微信关单成功后，按当前授权决定买家联系方式与采购信息的披露范围。 */
public enum ClosedOrderDisclosure {
    OWNER, PAYMENT_VERIFIER, RECONCILIATION_READER;

    public static ClosedOrderDisclosure forReader(CaseSupport support, Actor actor, TradeOrder order) {
        return forReader(support, support, actor, order);
    }

    public static ClosedOrderDisclosure forReader(
            ActorAuthorization authorization, ReadOnlyCaseRuntime runtime, Actor actor, TradeOrder order) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            if (order.ownerId().equals(actor.userId()))
                return OWNER;
            authorization.platform(tx, actor, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
            return authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ)
                    ? RECONCILIATION_READER
                    : PAYMENT_VERIFIER;
        });
    }
}
