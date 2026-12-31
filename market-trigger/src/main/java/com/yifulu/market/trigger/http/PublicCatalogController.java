package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.catalog.CategoryResponseDTO;
import com.yifulu.market.api.dto.catalog.CatalogItemResponseDTO;
import com.yifulu.market.api.dto.catalog.PortalHomeResponseDTO;
import com.yifulu.market.api.dto.operations.HealthResponseDTO;
import com.yifulu.market.api.dto.common.PageResponseDTO;
import com.yifulu.market.api.dto.merchant.ShopResponseDTO;
import com.yifulu.market.cases.catalog.PortalHomeQueryService;
import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.operations.QueryFacade;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.CommandResponseMapper;
import com.yifulu.market.trigger.HealthProbe;
import com.yifulu.market.trigger.HttpStatusMapper;
import com.yifulu.market.trigger.SpecialResponseMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import jakarta.annotation.Resource;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.function.BooleanSupplier;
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
    private final HealthProbe healthProbe;
    private final WechatPaymentCases wechat;
    private final WechatShippingSyncCases wechatShipping;
    private final LogisticsQueryCases logistics;
    private volatile WechatSubscriptionNotifyPort wechatSubscriptionNotifier = WechatSubscriptionNotifyPort.NOOP;
    private volatile PortalHomeQueryService portalHomeQueryService;

    public PublicCatalogController(
            ReadOnlyCaseRuntime runtime,
            IdentityCases identity,
            EvidenceCases evidenceCases,
            QueryFacade queries,
            Optional<HealthProbe> healthProbe,
            Optional<WechatPaymentCases> wechat,
            Optional<WechatShippingSyncCases> wechatShipping,
            Optional<LogisticsQueryCases> logistics) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.identity = Objects.requireNonNull(identity, "identity");
        this.evidenceCases = Objects.requireNonNull(evidenceCases, "evidenceCases");
        this.queries = Objects.requireNonNull(queries, "queries");
        this.healthProbe = healthProbe.orElse(HealthProbe.ALWAYS_UP);
        this.wechat = wechat.orElse(null);
        this.wechatShipping = wechatShipping.orElse(null);
        this.logistics = logistics.orElse(null);
    }

    @Resource
    public void setWechatSubscriptionNotifier(WechatSubscriptionNotifyPort wechatSubscriptionNotifier) {
        this.wechatSubscriptionNotifier = wechatSubscriptionNotifier != null
                ? wechatSubscriptionNotifier
                : WechatSubscriptionNotifyPort.NOOP;
    }

    @Resource
    public void setPortalHomeQueryService(PortalHomeQueryService portalHomeQueryService) {
        this.portalHomeQueryService = portalHomeQueryService;
    }

    @GetMapping("/api/portal/home")
    public PortalHomeResponseDTO portalHome(HttpServletRequest request) {
        PortalHomeQueryService service = Objects.requireNonNull(portalHomeQueryService, "portalHomeQueryService");
        return service.loadHome(resolveOptionalActor(request));
    }

    private Actor resolveOptionalActor(HttpServletRequest request) {
        if (request == null) {
            return null;
        }
        var cached = RequestContext.getActor(request);
        if (cached.isPresent()) {
            return cached.get();
        }
        String authHeader = request.getHeader("Authorization");
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            return null;
        }
        String token = authHeader.substring("Bearer ".length());
        if (token.isBlank()) {
            return null;
        }
        try {
            Actor authenticated = identity.authenticate(token);
            RequestContext.setActor(request, authenticated);
            return authenticated;
        } catch (BusinessException ex) {
            return null;
        }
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
        boolean wechatUp = wechat != null && wechat.enabled();
        boolean wechatSim = wechatUp && wechat.simulator();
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
                wechatUp && !wechatSim,
                wechatSim,
                !wechatUp ? "DISABLED" : wechatSim ? "SIMULATOR" : "WECHAT_V3",
                wxShipUp,
                wxShipSim,
                !wxShipUp ? "DISABLED" : wxShipSim ? "SIMULATOR" : "WECHAT_API",
                logistics == null ? "NONE" : logistics.trackingProvider(),
                logistics != null && logistics.trackingConfigured(),
                logistics == null ? "NONE" : logistics.waybillProvider(),
                logistics != null && logistics.waybillConfigured(),
                settings.enabledSceneNames(),
                settings.allowedSellerTypeNames(),
                settings.pcStorefrontEnabled(),
                settings.siteNotice().isEmpty() ? null : settings.siteNotice(),
                settings.bankDualCheckThresholdCents(),
                wechatSubscriptionNotifier.activeTemplateIds());
        return ResponseEntity.status(allUp ? 200 : 503).body(dto);
    }

    @GetMapping("/api/categories")
    public List<CategoryResponseDTO> categories(@RequestParam(required = false) String scene) {
        return queries.categories(scene).stream().map(CommandResponseMapper::from).toList();
    }

    @GetMapping("/api/shops/{merchantId}")
    public ShopResponseDTO shop(@PathVariable String merchantId) {
        return SpecialResponseMapper.toShop(queries.shop(merchantId));
    }

    @GetMapping("/api/shops/{merchantId}/logo")
    public ResponseEntity<org.springframework.core.io.Resource> shopLogo(
            @PathVariable String merchantId, HttpServletRequest request) {
        if (merchantId == null || merchantId.isBlank() || merchantId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        var evidence = evidenceCases.publicShopLogoEvidence(merchantId);
        return renderPublicMedia(evidence, request);
    }

    @GetMapping("/api/catalog")
    public PageResponseDTO<CatalogItemResponseDTO> catalog(
            @RequestParam(required = false) String scene,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String saleMode,
            @RequestParam(required = false) String spuId,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String merchantId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) String sortBy,
            @RequestParam(required = false) Boolean inStockOnly,
            @RequestParam(required = false) Boolean singleUnitOnly,
            @RequestParam(required = false) Boolean sampleOnly,
            @RequestParam(required = false) Boolean mixedBatchOnly,
            @RequestParam(required = false) Boolean inspectionOnly) {
        return SpecialResponseMapper.toCatalogPage(
                queries.catalog(
                        scene,
                        category,
                        saleMode,
                        spuId,
                        q,
                        merchantId,
                        cursor,
                        sortBy,
                        inStockOnly,
                        singleUnitOnly,
                        sampleOnly,
                        mixedBatchOnly,
                        inspectionOnly));
    }

    @GetMapping("/api/catalog/{listingId}")
    public CatalogItemResponseDTO catalogDetail(@PathVariable String listingId) {
        return SpecialResponseMapper.toCatalogItem(queries.detail(listingId));
    }

    @GetMapping("/api/media/{listingId}/{evidenceId}")
    public ResponseEntity<org.springframework.core.io.Resource> publicMedia(
            @PathVariable String listingId, @PathVariable String evidenceId, HttpServletRequest request) {
        if (listingId == null || listingId.isEmpty() || evidenceId == null || evidenceId.isEmpty()) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        var evidence = evidenceCases.publicProductEvidence(listingId, evidenceId);
        return renderPublicMedia(evidence, request);
    }

    private ResponseEntity<org.springframework.core.io.Resource> renderPublicMedia(
            Evidence evidence, HttpServletRequest request) {
        boolean acceptsWebp = EvidenceResponseRenderer.acceptsWebp(request);
        boolean externalUrlDelivery = evidenceCases.supportsExternalUrlDelivery();
        String etag = EvidenceResponseRenderer.strongEtag(evidence, externalUrlDelivery && acceptsWebp);
        if (EvidenceResponseRenderer.matchesIfNoneMatch(request, etag)) {
            return EvidenceResponseRenderer.renderNotModified(
                    etag, EvidenceResponseRenderer.PUBLIC_MEDIA_CACHE_CONTROL, externalUrlDelivery);
        }
        return EvidenceResponseRenderer.render(
                evidenceCases.resolveAccess(evidence, acceptsWebp),
                EvidenceResponseRenderer.PUBLIC_MEDIA_CACHE_CONTROL,
                false,
                etag,
                externalUrlDelivery);
    }

    private static boolean safeCheck(BooleanSupplier supplier) {
        try {
            return supplier.getAsBoolean();
        } catch (RuntimeException ex) {
            return false;
        }
    }
}
