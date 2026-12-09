package com.yifulu.market.trigger.http;

import com.yifulu.market.trigger.ApiRouter;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/** 微信支付/回调、供应商发货 API 与密钥轮换、自提核销及物流电子面单/轨迹控制器。 */
@RestController
public class WechatLogisticsController {
    private final ApiRouter router;
    private final SpringHttpAdapter adapter;

    public WechatLogisticsController(ApiRouter router, SpringHttpAdapter adapter) {
        this.router = router;
        this.adapter = adapter;
    }

    @PostMapping("/api/wechat/notify/{accountKey}")
    public ResponseEntity<byte[]> wechatNotify(
            @PathVariable String accountKey, HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, ctx -> router.wechatNotify(accountKey, ctx));
    }

    @PostMapping("/api/wechat/simulator/pay")
    public ResponseEntity<byte[]> wechatSimulatePay(HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, router::wechatSimulatePay);
    }

    @PostMapping("/api/wechat/prepay")
    public ResponseEntity<byte[]> wechatPrepay(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::wechatPrepay);
    }

    @PostMapping("/api/wechat/query")
    public ResponseEntity<byte[]> wechatQuery(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::wechatQuery);
    }

    @PostMapping("/api/wechat/close")
    public ResponseEntity<byte[]> wechatClose(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::wechatClose);
    }

    @PostMapping("/api/wechat/refund")
    public ResponseEntity<byte[]> wechatRefund(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::wechatRefund);
    }

    @PostMapping("/api/wechat/refund-abnormal-resolve")
    public ResponseEntity<byte[]> wechatResolveAbnormalRefund(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::wechatResolveAbnormalRefund);
    }

    @PostMapping("/api/supplier-api/shipments")
    public ResponseEntity<byte[]> supplierApiShipment(HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, router::supplierApiShipment);
    }

    @PostMapping("/api/suppliers/{supplierId}/api-key")
    public ResponseEntity<byte[]> rotateSupplierApiKey(
            @PathVariable String supplierId, HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request,
                (actor, ctx) -> router.rotateSupplierApiKey(actor, supplierId, ctx));
    }

    @PostMapping("/api/pickup-code/lookup")
    public ResponseEntity<byte[]> lookupPickupCode(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::lookupPickupCode);
    }

    @GetMapping("/api/pickup-code/{shipmentId}")
    public ResponseEntity<byte[]> pickupCode(
            @PathVariable String shipmentId, HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, (actor, ctx) -> router.pickupCode(actor, shipmentId, ctx));
    }

    @GetMapping("/api/shipments/{shipmentId}/tracking")
    public ResponseEntity<byte[]> shipmentTracking(
            @PathVariable String shipmentId, HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request,
                (actor, ctx) -> router.shipmentTracking(actor, shipmentId, ctx));
    }

    @PostMapping("/api/waybills/issue")
    public ResponseEntity<byte[]> issueWaybill(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::issueWaybill);
    }
}
