package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.aftersales.AfterSalesPoolsResponseDTO;
import com.yifulu.market.api.dto.operations.EvidenceResponseDTO;
import com.yifulu.market.api.dto.common.ApiDataResponseDTO;
import com.yifulu.market.api.dto.cart.CartViewResponseDTO;
import com.yifulu.market.api.dto.operations.CommandReceiptResponseDTO;
import com.yifulu.market.api.dto.operations.DashboardResponseDTO;
import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.api.dto.identity.IdentityMeResponseDTO;
import com.yifulu.market.api.dto.common.PageResponseDTO;
import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.cases.operations.QueryFacade;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.operations.ReadView;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.CommandResponseMapper;
import com.yifulu.market.trigger.ReadContracts;
import com.yifulu.market.trigger.ReadModelMapper;
import com.yifulu.market.trigger.SpecialResponseMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** 已认证只读查询、看板、购物车、幂等回执、单资源读取、对账报表与受保护证据上传/下载原生强类型控制器（11 条端点）。 */
@RestController
public class QueryResourceController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";
    private static final Set<String> NON_BUYER_SCOPES = Set.of("platform", "merchant", "supplier");
    private static final MediaType CSV_UTF8 = new MediaType("text", "csv", StandardCharsets.UTF_8);
    private static final MediaType JSON_UTF8 = new MediaType(MediaType.APPLICATION_JSON, StandardCharsets.UTF_8);

    private final EvidenceCases evidenceCases;
    private final QueryFacade queries;
    private final ApiRateLimiters rateLimiters;
    private final ReadContracts reads;

    public QueryResourceController(
            ReadOnlyCaseRuntime runtime,
            EvidenceCases evidenceCases,
            QueryFacade queries,
            ApiRateLimiters rateLimiters) {
        Objects.requireNonNull(runtime, "runtime");
        this.evidenceCases = Objects.requireNonNull(evidenceCases, "evidenceCases");
        this.queries = Objects.requireNonNull(queries, "queries");
        this.rateLimiters = Objects.requireNonNull(rateLimiters, "rateLimiters");
        this.reads = new ReadContracts(runtime.codec(), this.queries::evaluateMerchantReadiness);
    }

    @GetMapping("/api/me")
    public IdentityMeResponseDTO me(Actor actor) {
        return SpecialResponseMapper.toIdentityMe(queries.me(actor));
    }

    @GetMapping("/api/dashboard")
    public DashboardResponseDTO dashboard(
            Actor actor,
            @RequestParam(required = false) String scope,
            @RequestParam(required = false) String merchantId,
            @RequestParam(required = false) String window) {
        return SpecialResponseMapper.toDashboard(queries.dashboard(actor, scope, merchantId, window));
    }

    @GetMapping("/api/cart")
    public CartViewResponseDTO cart(Actor actor) {
        return SpecialResponseMapper.toCartView(queries.cartView(actor));
    }

    @GetMapping("/api/command-receipts")
    public CommandReceiptResponseDTO commandReceipt(
            Actor actor,
            @RequestParam(required = false) String command,
            @RequestParam(required = false) String key,
            @RequestParam(required = false) String quoteId) {
        return SpecialResponseMapper.toCommandReceipt(queries.commandReceipt(actor, command, key, quoteId));
    }

    @GetMapping("/api/query")
    public PageResponseDTO<Object> query(
            Actor actor,
            @RequestParam(required = false) String scope,
            @RequestParam(required = false) String view,
            @RequestParam(required = false) String merchantId,
            @RequestParam(required = false) String supplierId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) String state,
            @RequestParam(required = false) String orderId,
            @RequestParam(required = false) String scene,
            @RequestParam(required = false) String phone,
            @RequestParam(required = false) String enrich) {
        String resolvedScope = scope == null ? "buyer" : scope;
        var readView = ReadView.of(view == null ? "orders" : view);
        boolean enrichEnabled = "true".equalsIgnoreCase(enrich);
        var page = queries.listForResponse(
                actor, readView.view(), resolvedScope, merchantId, supplierId, cursor, state, orderId, scene, phone,
                enrichEnabled);
        List<Object> projected = reads.projectPageItems(
                readView, !NON_BUYER_SCOPES.contains(resolvedScope), enrichEnabled, page.items());
        return new PageResponseDTO<>(projected, page.nextCursor());
    }

    @GetMapping("/api/reports/supplier-reconciliation")
    public ResponseEntity<Object> supplierReconciliation(
            Actor actor,
            @RequestParam(required = false) String merchantId,
            @RequestParam(required = false) String supplierId,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to,
            @RequestParam(required = false) String format,
            HttpServletRequest request) {
        Instant fromInstant = parseOptionalInstant(from);
        Instant toInstant = parseOptionalInstant(to);
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        if ("csv".equalsIgnoreCase(format)) {
            byte[] csv = queries.supplierReconciliationCsv(actor, merchantId, supplierId, fromInstant, toInstant)
                    .getBytes(StandardCharsets.UTF_8);
            return ResponseEntity.ok()
                    .contentType(CSV_UTF8)
                    .header("X-Request-Id", requestId)
                    .header(HttpHeaders.CACHE_CONTROL, "no-store")
                    .header("X-Content-Type-Options", "nosniff")
                    .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"supplier-reconciliation.csv\"")
                    .body(csv);
        }
        var reportDto = SpecialResponseMapper.toSupplierReconciliation(
                queries.supplierReconciliation(actor, merchantId, supplierId, fromInstant, toInstant));
        return ResponseEntity.ok()
                .contentType(JSON_UTF8)
                .header("X-Request-Id", requestId)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .body(new ApiDataResponseDTO<>(requestId, reportDto));
    }

    @GetMapping("/api/resources/{view}/{id}")
    public HttpData resource(Actor actor, @PathVariable String view, @PathVariable String id) {
        return queries.resource(
                actor,
                view,
                id,
                aggregate -> reads.projectResource(ReadView.of(view), false, aggregate),
                reads.trade()::from,
                ReadModelMapper::from);
    }

    @GetMapping("/api/orders/{orderId}/aftersales-pools")
    public AfterSalesPoolsResponseDTO afterSalesPools(Actor actor, @PathVariable String orderId) {
        if (orderId == null || orderId.isBlank() || orderId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        return ReadModelMapper.from(queries.afterSalesPools(actor, orderId));
    }

    @CommandEndpoint("evidence.upload")
    @PostMapping(value = "/api/evidence/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public EvidenceResponseDTO uploadEvidenceMultipart(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestPart("file") MultipartFile file,
            @RequestParam("purpose") String purpose,
            HttpServletRequest servletRequest) throws IOException {
        if (!RequestContext.isPreflightVerified(servletRequest)) {
            rateLimiters.acquireUpload(actor.userId(), RequestContext.resolveClientIp(servletRequest));
        }
        if (file == null || file.getSize() <= 8 || file.getSize() > EvidenceCases.MAX_PDF_FILE_BYTES) {
            throw new BusinessException(OperationsErrorCode.FILE_SIZE_LIMIT);
        }
        byte[] bytes = file.getBytes();
        var uploaded = evidenceCases.uploadBinary(actor, idempotencyKey, purpose, file.getContentType(), bytes);
        String publicUrl = evidenceCases.resolvePublicMediaUrl(uploaded, false).orElse(null);
        return CommandResponseMapper.from(uploaded, publicUrl);
    }

    @GetMapping("/api/order-media/{orderId}/{evidenceId}")
    public ResponseEntity<Resource> orderMedia(
            Actor actor,
            @PathVariable String orderId,
            @PathVariable String evidenceId,
            HttpServletRequest request) {
        var file = evidenceCases.orderProductEvidence(actor, orderId, evidenceId);
        return EvidenceResponseRenderer.render(
                evidenceCases.resolveAccess(file, EvidenceResponseRenderer.acceptsWebp(request)),
                "private, no-store",
                false);
    }

    @GetMapping("/api/evidence/{id}")
    public ResponseEntity<Resource> evidence(Actor actor, @PathVariable String id, HttpServletRequest request) {
        var evidence = evidenceCases.authorizedEvidence(actor, id);
        return EvidenceResponseRenderer.render(
                evidenceCases.resolveAccess(evidence, EvidenceResponseRenderer.acceptsWebp(request)),
                "no-store",
                true);
    }

    private static Instant parseOptionalInstant(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return Instant.parse(raw.strip());
        } catch (Exception ex) {
            throw new BusinessException(CommonErrorCode.INVALID_INSTANT);
        }
    }
}
