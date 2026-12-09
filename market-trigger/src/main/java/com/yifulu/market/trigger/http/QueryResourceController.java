package com.yifulu.market.trigger.http;

import com.yifulu.market.trigger.ApiRouter;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 已认证只读查询、看板、购物车、幂等回执、单资源读取、对账报表与受保护证据媒体下载控制器。 */
@RestController
public class QueryResourceController {
    private final ApiRouter router;
    private final SpringHttpAdapter adapter;

    public QueryResourceController(ApiRouter router, SpringHttpAdapter adapter) {
        this.router = router;
        this.adapter = adapter;
    }

    @GetMapping("/api/me")
    public ResponseEntity<byte[]> me(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::me);
    }

    @GetMapping("/api/dashboard")
    public ResponseEntity<byte[]> dashboard(
            @RequestParam(required = false) String scope,
            @RequestParam(required = false) String merchantId,
            @RequestParam(required = false) String window,
            HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request,
                (actor, ctx) -> router.dashboard(actor, scope, merchantId, window, ctx));
    }

    @GetMapping("/api/cart")
    public ResponseEntity<byte[]> cart(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::cart);
    }

    @GetMapping("/api/command-receipts")
    public ResponseEntity<byte[]> commandReceipt(
            @RequestParam(required = false) String command,
            @RequestParam(required = false) String key,
            @RequestParam(required = false) String quoteId,
            HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request,
                (actor, ctx) -> router.commandReceipt(actor, command, key, quoteId, ctx));
    }

    @GetMapping("/api/query")
    public ResponseEntity<byte[]> query(
            @RequestParam(required = false) String scope,
            @RequestParam(required = false) String view,
            @RequestParam(required = false) String merchantId,
            @RequestParam(required = false) String supplierId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) String state,
            @RequestParam(required = false) String orderId,
            @RequestParam(required = false) String enrich,
            HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request,
                (actor, ctx) -> router.query(actor, scope, view, merchantId, supplierId, cursor, state, orderId,
                        enrich, ctx));
    }

    @GetMapping("/api/reports/supplier-reconciliation")
    public ResponseEntity<byte[]> supplierReconciliation(
            @RequestParam(required = false) String merchantId,
            @RequestParam(required = false) String supplierId,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to,
            @RequestParam(required = false) String format,
            HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request,
                (actor, ctx) -> router.supplierReconciliation(actor, merchantId, supplierId, from, to, format, ctx));
    }

    @GetMapping("/api/resources/{view}/{id}")
    public ResponseEntity<byte[]> resource(
            @PathVariable String view, @PathVariable String id, HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, (actor, ctx) -> router.resource(actor, view, id, ctx));
    }

    @GetMapping("/api/orders/{orderId}/aftersales-pools")
    public ResponseEntity<byte[]> afterSalesPools(
            @PathVariable String orderId, HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, (actor, ctx) -> router.afterSalesPools(actor, orderId, ctx));
    }

    @GetMapping("/api/order-media/{orderId}/{evidenceId}")
    public ResponseEntity<byte[]> orderMedia(
            @PathVariable String orderId, @PathVariable String evidenceId, HttpServletRequest request)
            throws IOException {
        return adapter.executeAuthenticated(request, (actor, ctx) -> router.orderMedia(actor, orderId, evidenceId));
    }

    @GetMapping("/api/evidence/{id}")
    public ResponseEntity<byte[]> evidence(
            @PathVariable String id, HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, (actor, ctx) -> router.evidence(actor, id));
    }
}
