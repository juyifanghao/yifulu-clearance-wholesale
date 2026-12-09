package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.CatalogItemResponseDTO;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.HealthResponseDTO;
import com.yifulu.market.api.dto.PageResponseDTO;
import com.yifulu.market.api.dto.ShopResponseDTO;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.LogisticsQueryCases;
import com.yifulu.market.cases.QueryFacade;
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.CommandResponseMapper;
import com.yifulu.market.trigger.HttpStatusMapper;
import com.yifulu.market.trigger.SpecialResponseMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.function.BooleanSupplier;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 公开健康探测、类目、店铺主页、商品目录与公开商品媒体原生强类型控制器（7 条端点）。 */
@RestController
public class PublicCatalogController {
    private final ReadOnlyCaseRuntime runtime;
    private final IdentityCases identity;
    private final EvidenceCases evidenceCases;
    private final QueryFacade queries;
    private final ApiRouter.HealthProbe healthProbe;
    private final WechatPaymentCases wechat;
    private final WechatShippingSyncCases wechatShipping;
    private final LogisticsQueryCases logistics;

    public PublicCatalogController(
            ReadOnlyCaseRuntime runtime,
            IdentityCases identity,
            EvidenceCases evidenceCases,
            QueryFacade queries,
            Optional<ApiRouter.HealthProbe> healthProbe,
            Optional<WechatPaymentCases> wechat,
            Optional<WechatShippingSyncCases> wechatShipping,
            Optional<LogisticsQueryCases> logistics) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.identity = Objects.requireNonNull(identity, "identity");
        this.evidenceCases = Objects.requireNonNull(evidenceCases, "evidenceCases");
        this.queries = Objects.requireNonNull(queries, "queries");
        this.healthProbe = healthProbe.orElse(ApiRouter.HealthProbe.ALWAYS_UP);
        this.wechat = wechat.orElse(null);
        this.wechatShipping = wechatShipping.orElse(null);
        this.logistics = logistics.orElse(null);
    }

    @GetMapping("/api/health")
    public ResponseEntity<HealthResponseDTO> health(HttpServletRequest request) {
        RequestContext.skipAccessLog(request);
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        long startNanos = RequestContext.getStartNanos(request);
        boolean storageUp = safeCheck(healthProbe::storageHealthy);
        boolean diskUp = safeCheck(healthProbe::diskHealthy);
        boolean schedulerUp = safeCheck(healthProbe::schedulerHealthy);
        boolean allUp = storageUp && diskUp && schedulerUp;
        boolean wechatSim = wechat != null && wechat.simulator();
        boolean wxShipSim = wechatShipping != null && wechatShipping.simulator();
        boolean wxShipUp = wechatShipping != null && wechatShipping.configured();
        Settings settings = runtime.settings();

        HealthResponseDTO.BankPayeeDTO bankPayee = null;
        if (settings.bankTransferEnabled()) {
            var disclosure = settings.bankPayeeDisclosure();
            if (disclosure != null) {
                bankPayee = new HealthResponseDTO.BankPayeeDTO(
                        disclosure.accountName(),
                        disclosure.bankBranch(),
                        disclosure.accountNo(),
                        disclosure.simulated());
            }
        }

        if (!allUp) {
            runtime.log().warn("http.health_degraded", Map.of(
                    "requestId", requestId,
                    "storageStatus", storageUp ? "UP" : "DOWN",
                    "diskStatus", diskUp ? "UP" : "DOWN",
                    "schedulerStatus", schedulerUp ? "UP" : "DOWN",
                    "latencyMs", HttpStatusMapper.elapsedMillis(startNanos)));
        }

        var dto = new HealthResponseDTO(
                allUp ? "UP" : "DOWN",
                storageUp ? "UP" : "DOWN",
                diskUp ? "UP" : "DOWN",
                schedulerUp ? "UP" : "DOWN",
                settings.liveMode(),
                settings.testPaymentEnabled(),
                settings.bankTransferEnabled(),
                bankPayee,
                identity.wechatLoginConfigured(),
                wechat != null && !wechatSim,
                wechatSim,
                wechat == null ? "DISABLED" : wechatSim ? "SIMULATOR" : "WECHAT_V3",
                wxShipUp,
                wxShipSim,
                !wxShipUp ? "DISABLED" : wxShipSim ? "SIMULATOR" : "WECHAT_API",
                logistics == null ? "NONE" : logistics.trackingProvider(),
                logistics != null && logistics.trackingConfigured(),
                logistics == null ? "NONE" : logistics.waybillProvider(),
                logistics != null && logistics.waybillConfigured(),
                settings.enabledSceneNames(),
                settings.allowedSellerTypeNames(),
                settings.pcStorefrontEnabled());
        return ResponseEntity.status(allUp ? 200 : 503).body(dto);
    }

    @GetMapping("/api/categories")
    public List<CommandResponses.Category> categories(@RequestParam(required = false) String scene) {
        return queries.categories(scene).stream().map(CommandResponseMapper::from).toList();
    }

    @GetMapping("/api/shops/{merchantId}")
    public ShopResponseDTO shop(@PathVariable String merchantId) {
        return SpecialResponseMapper.toShop(queries.shop(merchantId));
    }

    @GetMapping("/api/shops/{merchantId}/logo")
    public ResponseEntity<byte[]> shopLogo(@PathVariable String merchantId) {
        if (merchantId == null || merchantId.isBlank() || merchantId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        var evidence = evidenceCases.publicShopLogoEvidence(merchantId);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(evidence.mediaType()))
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .body(evidenceCases.readBlob(evidence));
    }

    @GetMapping("/api/catalog")
    public PageResponseDTO<CatalogItemResponseDTO> catalog(
            @RequestParam(required = false) String scene,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String saleMode,
            @RequestParam(required = false) String spuId,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String merchantId,
            @RequestParam(required = false) String cursor) {
        return SpecialResponseMapper.toCatalogPage(
                queries.catalog(scene, category, saleMode, spuId, q, merchantId, cursor));
    }

    @GetMapping("/api/catalog/{listingId}")
    public CatalogItemResponseDTO catalogDetail(@PathVariable String listingId) {
        return SpecialResponseMapper.toCatalogItem(queries.detail(listingId));
    }

    @GetMapping("/api/media/{listingId}/{evidenceId}")
    public ResponseEntity<byte[]> publicMedia(
            @PathVariable String listingId, @PathVariable String evidenceId) {
        if (listingId == null || listingId.isEmpty() || evidenceId == null || evidenceId.isEmpty()) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        var evidence = evidenceCases.publicProductEvidence(listingId, evidenceId);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(evidence.mediaType()))
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .body(evidenceCases.readBlob(evidence));
    }

    private static boolean safeCheck(BooleanSupplier supplier) {
        try {
            return supplier.getAsBoolean();
        } catch (RuntimeException ex) {
            return false;
        }
    }
}
