package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.ApiDataResponseDTO;
import com.yifulu.market.api.dto.CartViewResponseDTO;
import com.yifulu.market.api.dto.CommandReceiptResponseDTO;
import com.yifulu.market.api.dto.DashboardResponseDTO;
import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.api.dto.IdentityMeResponseDTO;
import com.yifulu.market.api.dto.PageResponseDTO;
import com.yifulu.market.api.dto.ReadResponses;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.QueryFacade;
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.ReadView;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ReadContracts;
import com.yifulu.market.trigger.ReadModelMapper;
import com.yifulu.market.trigger.SpecialResponseMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 已认证只读查询、看板、购物车、幂等回执、单资源读取、对账报表与受保护证据媒体下载原生强类型控制器（10 条端点）。 */
@RestController
public class QueryResourceController {
    private static final Set<String> NON_BUYER_SCOPES = Set.of("platform", "merchant", "supplier");
    private static final MediaType CSV_UTF8 = new MediaType("text", "csv", StandardCharsets.UTF_8);
    private static final MediaType JSON_UTF8 = new MediaType(MediaType.APPLICATION_JSON, StandardCharsets.UTF_8);

    private final EvidenceCases evidenceCases;
    private final QueryFacade queries;
    private final ReadContracts reads;

    public QueryResourceController(
            ReadOnlyCaseRuntime runtime, EvidenceCases evidenceCases, QueryFacade queries) {
        Objects.requireNonNull(runtime, "runtime");
        this.evidenceCases = Objects.requireNonNull(evidenceCases, "evidenceCases");
        this.queries = Objects.requireNonNull(queries, "queries");
        this.reads = new ReadContracts(runtime.codec());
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
            @RequestParam(required = false) String enrich) {
        String resolvedScope = scope == null ? "buyer" : scope;
        var readView = ReadView.of(view == null ? "orders" : view);
        boolean enrichEnabled = "true".equalsIgnoreCase(enrich);
        var page = queries.listForResponse(
                actor, readView.view(), resolvedScope, merchantId, supplierId, cursor, state, orderId, enrichEnabled);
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
    public ReadResponses.AfterSalesPools afterSalesPools(Actor actor, @PathVariable String orderId) {
        if (orderId == null || orderId.isBlank() || orderId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        return ReadModelMapper.from(queries.afterSalesPools(actor, orderId));
    }

    @GetMapping("/api/order-media/{orderId}/{evidenceId}")
    public ResponseEntity<byte[]> orderMedia(
            Actor actor, @PathVariable String orderId, @PathVariable String evidenceId) {
        var file = evidenceCases.orderProductEvidence(actor, orderId, evidenceId);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(file.mediaType()))
                .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
                .header("X-Content-Type-Options", "nosniff")
                .body(evidenceCases.readBlob(file));
    }

    @GetMapping("/api/evidence/{id}")
    public ResponseEntity<byte[]> evidence(Actor actor, @PathVariable String id) {
        var evidence = evidenceCases.authorizedEvidence(actor, id);
        var builder = ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(evidence.mediaType()))
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .header("X-Content-Type-Options", "nosniff");
        if ("application/pdf".equals(evidence.mediaType())) {
            builder.header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + evidence.id() + ".pdf\"");
        }
        return builder.body(evidenceCases.readBlob(evidence));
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
