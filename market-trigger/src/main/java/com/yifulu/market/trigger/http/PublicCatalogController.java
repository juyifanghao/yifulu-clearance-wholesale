package com.yifulu.market.trigger.http;

import com.yifulu.market.trigger.ApiRouter;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 公开健康探测、类目、店铺主页、商品目录与公开商品媒体控制器。 */
@RestController
public class PublicCatalogController {
    private final ApiRouter router;
    private final SpringHttpAdapter adapter;

    public PublicCatalogController(ApiRouter router, SpringHttpAdapter adapter) {
        this.router = router;
        this.adapter = adapter;
    }

    @GetMapping("/api/health")
    public ResponseEntity<byte[]> health(HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, router::health);
    }

    @GetMapping("/api/categories")
    public ResponseEntity<byte[]> categories(
            @RequestParam(required = false) String scene, HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, ctx -> router.categories(scene, ctx));
    }

    @GetMapping("/api/shops/{merchantId}")
    public ResponseEntity<byte[]> shop(
            @PathVariable String merchantId, HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, ctx -> router.shop(merchantId, ctx));
    }

    @GetMapping("/api/shops/{merchantId}/logo")
    public ResponseEntity<byte[]> shopLogo(
            @PathVariable String merchantId, HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, ctx -> router.shopLogo(merchantId));
    }

    @GetMapping("/api/catalog")
    public ResponseEntity<byte[]> catalog(
            @RequestParam(required = false) String scene,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String saleMode,
            @RequestParam(required = false) String spuId,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String merchantId,
            @RequestParam(required = false) String cursor,
            HttpServletRequest request) throws IOException {
        return adapter.executePublic(request,
                ctx -> router.catalog(scene, category, saleMode, spuId, q, merchantId, cursor, ctx));
    }

    @GetMapping("/api/catalog/{listingId}")
    public ResponseEntity<byte[]> catalogDetail(
            @PathVariable String listingId, HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, ctx -> router.catalogDetail(listingId, ctx));
    }

    @GetMapping("/api/media/{listingId}/{evidenceId}")
    public ResponseEntity<byte[]> publicMedia(
            @PathVariable String listingId, @PathVariable String evidenceId, HttpServletRequest request)
            throws IOException {
        return adapter.executePublic(request, ctx -> router.publicMedia(listingId, evidenceId));
    }
}
