package com.yifulu.market.trigger;

import static com.yifulu.market.trigger.ReadContracts.CATEGORY;
import static com.yifulu.market.trigger.ReadContracts.LOGIN_RESULT;
import static com.yifulu.market.trigger.ReadContracts.PAYMENT_ORDER;
import static com.yifulu.market.trigger.ReadContracts.REFUND_ORDER;
import static com.yifulu.market.trigger.ReadContracts.SHIPMENT;
import static com.yifulu.market.trigger.ReadContracts.TRACKING_RESULT;
import static com.yifulu.market.trigger.ReadContracts.WAYBILL_RESULT;
import static com.yifulu.market.trigger.ReadContracts.pageWith;
import static com.yifulu.market.trigger.ResponseShape.list;

public enum SpecialContract {
    REGISTER("POST", "/api/auth/register",
            "public registration; session of registered user", LOGIN_RESULT), LOGIN("POST", "/api/auth/login",
                    "valid credentials", LOGIN_RESULT), WECHAT_LOGIN("POST", "/api/auth/wechat",
                            "verified WeChat login code", LOGIN_RESULT), LOGOUT("POST", "/api/auth/logout",
                                    "authenticated session", SpecialModels.LOGOUT), HEALTH("GET", "/api/health",
                                            "public; configured bank disclosure",
                                            SpecialModels.HEALTH), CATEGORIES("GET", "/api/categories",
                                                    "public enabled catalog", list(CATEGORY)), SHOP("GET",
                                                            "/api/shops/{merchantId}",
                                                            "public published shop", SpecialModels.SHOP), CATALOG("GET",
                                                                    "/api/catalog",
                                                                    "public purchasable catalog",
                                                                    pageWith(SpecialModels.CATALOG_ITEM)), DETAIL("GET",
                                                                            "/api/catalog/{listingId}",
                                                                            "public purchasable listing",
                                                                            SpecialModels.CATALOG_ITEM), ME("GET",
                                                                                    "/api/me",
                                                                                    "own active access context",
                                                                                    SpecialModels.ME), DASHBOARD("GET",
                                                                                            "/api/dashboard",
                                                                                            "any current platform permission or any current permission in selected merchant; scope-filtered metrics",
                                                                                            SpecialModels.DASHBOARD), CART(
                                                                                                    "GET", "/api/cart",
                                                                                                    "own cart",
                                                                                                    SpecialModels.CART_VIEW), SHIP(
                                                                                                            "POST",
                                                                                                            "/api/supplier-api/shipments",
                                                                                                            "authenticated active supplier API key; own dispatch",
                                                                                                            SHIPMENT), ROTATE(
                                                                                                                    "POST",
                                                                                                                    "/api/suppliers/{supplierId}/api-key",
                                                                                                                    "merchant.staff.manage; active merchant and supplier; one-time credential",
                                                                                                                    SpecialModels.KEY), REPORT(
                                                                                                                            "GET",
                                                                                                                            "/api/reports/supplier-reconciliation",
                                                                                                                            "merchant.order.read or merchant.order.ship in selected merchant; otherwise platform.reconciliation.read",
                                                                                                                            SpecialModels.REPORT), LOOKUP(
                                                                                                                                    "POST",
                                                                                                                                    "/api/pickup-code/lookup",
                                                                                                                                    "merchant.pickup.verify and valid code",
                                                                                                                                    SpecialModels.PICKUP), PICKUP_CODE(
                                                                                                                                            "GET",
                                                                                                                                            "/api/pickup-code/{shipmentId}",
                                                                                                                                            "shipment owner; eligible pickup",
                                                                                                                                            SpecialModels.CODE), TRACK(
                                                                                                                                                    "GET",
                                                                                                                                                    "/api/shipments/{shipmentId}/tracking",
                                                                                                                                                    "shipment owner, active assigned dropship supplier member, merchant.order.read/ship or merchant.aftersales.read, or platform.order.read/aftersales.decide/payment.verify",
                                                                                                                                                    TRACKING_RESULT), WAYBILL(
                                                                                                                                                            "POST",
                                                                                                                                                            "/api/waybills/issue",
                                                                                                                                                            "merchant.order.ship on own order or active supplier on own dispatch",
                                                                                                                                                            WAYBILL_RESULT), PREPAY(
                                                                                                                                                                    "POST",
                                                                                                                                                                    "/api/wechat/prepay",
                                                                                                                                                                    "payment owner or platform.payment.verify, then order owner",
                                                                                                                                                                    ReadContracts.PREPAY), QUERY_PAYMENT(
                                                                                                                                                                            "POST",
                                                                                                                                                                            "/api/wechat/query",
                                                                                                                                                                            "payment owner or platform.payment.verify",
                                                                                                                                                                            PAYMENT_ORDER), SIMULATE(
                                                                                                                                                                                    "POST",
                                                                                                                                                                                    "/api/wechat/simulator/pay",
                                                                                                                                                                                    "simulator only; payment and order owner",
                                                                                                                                                                                    PAYMENT_ORDER), CLOSE(
                                                                                                                                                                                            "POST",
                                                                                                                                                                                            "/api/wechat/close",
                                                                                                                                                                                            "payment owner receives own delivery; other verifier receives masked delivery and needs reconciliation.read for supplier fields",
                                                                                                                                                                                            SpecialModels.CLOSED_ORDER), REFUND(
                                                                                                                                                                                                    "POST",
                                                                                                                                                                                                    "/api/wechat/refund",
                                                                                                                                                                                                    "platform.payment.verify; maker/checker",
                                                                                                                                                                                                    REFUND_ORDER), ABNORMAL(
                                                                                                                                                                                                            "POST",
                                                                                                                                                                                                            "/api/wechat/refund-abnormal-resolve",
                                                                                                                                                                                                            "platform.payment.verify; independent review",
                                                                                                                                                                                                            REFUND_ORDER), JOBS(
                                                                                                                                                                                                                    "POST",
                                                                                                                                                                                                                    "/api/admin/run-jobs",
                                                                                                                                                                                                                    "ADMIN",
                                                                                                                                                                                                                    SpecialModels.JOBS), PII(
                                                                                                                                                                                                                            "GET",
                                                                                                                                                                                                                            "/api/admin/pii-encryption-status",
                                                                                                                                                                                                                            "ADMIN",
                                                                                                                                                                                                                            SpecialModels.PII_STATUS), REENCRYPT(
                                                                                                                                                                                                                                    "POST",
                                                                                                                                                                                                                                    "/api/admin/reencrypt-pii",
                                                                                                                                                                                                                                    "ADMIN",
                                                                                                                                                                                                                                    SpecialModels.REENCRYPT), COMMAND_RECEIPT(
                                                                                                                                                                                                                                            "GET",
                                                                                                                                                                                                                                            "/api/command-receipts",
                                                                                                                                                                                                                                            "authenticated receipt owner; re-checks current permission and ownership on receipt recovery with zero existence oracle",
                                                                                                                                                                                                                                            SpecialModels.COMMAND_RECEIPT), AFTER_SALES_POOLS(
                                                                                                                                                                                                                                                    "GET",
                                                                                                                                                                                                                                                    "/api/orders/{orderId}/aftersales-pools",
                                                                                                                                                                                                                                                    "order owner; paid order",
                                                                                                                                                                                                                                                    ReadContracts.AFTER_SALES_POOLS);

    public final String method;
    public final String path;
    public final String access;
    public final ResponseShape response;

    static SpecialContract exact(String method, String path) {
        for (var endpoint : values()) {
            if (endpoint.method.equals(method) && endpoint.path.equals(path))
                return endpoint;
        }
        throw new IllegalStateException("Missing dedicated response contract");
    }

    SpecialContract(String method, String path, String access, ResponseShape response) {
        this.method = method;
        this.path = path;
        this.access = access;
        this.response = response;
    }
}
