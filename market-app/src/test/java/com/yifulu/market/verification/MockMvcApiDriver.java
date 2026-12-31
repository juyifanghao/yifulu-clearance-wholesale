package com.yifulu.market.verification;

import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.app.spring.AuthenticatedActorResolver;
import com.yifulu.market.app.spring.CommandOutcomeResponseBodyAdvice;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.cases.commerce.AppointmentCases;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.cart.CartCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.commerce.CheckoutCases;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.cases.fulfillment.FulfillmentCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.catalog.InventoryCases;
import com.yifulu.market.cases.invoice.InvoiceCases;
import com.yifulu.market.cases.catalog.ListingLifecycleCases;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.merchant.MerchantOnboardingCases;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.operations.PlatformMaintenanceCases;
import com.yifulu.market.cases.operations.QueryFacade;
import com.yifulu.market.cases.commerce.QuotationCases;
import com.yifulu.market.cases.payment.ReconciliationCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.merchant.SupplierCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.cases.trade.OrderProcurementDocumentQueryService;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalCheckoutStockRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.HealthProbe;
import com.yifulu.market.trigger.TrustedProxyResolver;
import com.yifulu.market.cases.catalog.BulkCatalogImportCases;
import com.yifulu.market.cases.catalog.PortalHomeQueryService;
import com.yifulu.market.cases.commerce.BuyerApprovalSheetService;
import com.yifulu.market.cases.commerce.BuyerCheckoutContextService;
import com.yifulu.market.cases.commerce.BuyerPreferenceCases;
import com.yifulu.market.cases.commerce.FrequentPurchaseQueryService;
import com.yifulu.market.trigger.http.AfterSalesCommandController;
import com.yifulu.market.trigger.http.ApiRequestPreflightFilter;
import com.yifulu.market.trigger.http.AuthController;
import com.yifulu.market.trigger.http.BulkCatalogImportController;
import com.yifulu.market.trigger.http.BuyerFrequentItemsController;
import com.yifulu.market.trigger.http.BuyerPreferenceController;
import com.yifulu.market.trigger.http.CommerceCommandController;
import com.yifulu.market.trigger.http.FulfillmentCommandController;
import com.yifulu.market.trigger.http.GlobalApiExceptionHandler;
import com.yifulu.market.trigger.http.GovernanceCommandController;
import com.yifulu.market.trigger.http.InvoiceCommandController;
import com.yifulu.market.trigger.http.ListingCommandController;
import com.yifulu.market.trigger.http.MerchantCommandController;
import com.yifulu.market.trigger.http.OrderDocumentController;
import com.yifulu.market.trigger.http.PaymentCommandController;
import com.yifulu.market.trigger.http.PlatformOpsController;
import com.yifulu.market.trigger.http.PublicCatalogController;
import com.yifulu.market.trigger.http.QueryResourceController;
import com.yifulu.market.trigger.http.StrictRecordJsonHttpMessageConverter;
import com.yifulu.market.trigger.http.SupplierCommandController;
import com.yifulu.market.trigger.http.WechatLogisticsController;
import com.yifulu.market.types.Codec;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.WeakHashMap;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.converter.ByteArrayHttpMessageConverter;
import org.springframework.http.converter.ResourceHttpMessageConverter;
import org.springframework.http.converter.StringHttpMessageConverter;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * 轻量、零 Spring Boot 冷启动的原生 Spring MVC 契约驱动器：
 * 通过 {@link MockMvcBuilders#standaloneSetup(Object...)} 直接装配全部 14 个生产原生控制器，
 * 并挂载 {@link StrictRecordJsonHttpMessageConverter}、{@link AuthenticatedActorResolver}、
 * {@link CommandOutcomeResponseBodyAdvice}、{@link GlobalApiExceptionHandler} 与 {@link ApiRequestPreflightFilter}，
 * 完整覆盖生产 HTTP 过滤链、JSON 编解码、响应信封与异常映射，同时兼容 {@link MarketTestWorld} 与真实 MySQL {@link RuntimeWiring}。
 */
public final class MockMvcApiDriver {
    private static final String DEFAULT_REMOTE_IP = "127.0.0.1";
    private static final MediaType JSON_UTF8 = new MediaType(MediaType.APPLICATION_JSON, StandardCharsets.UTF_8);
    private static final Map<RuntimeWiring, MockMvcApiDriver> RUNTIME_CACHE = Collections
            .synchronizedMap(new WeakHashMap<>());

    private final MockMvc mockMvc;
    private final Codec codec;

    private MockMvcApiDriver(MockMvc mockMvc, Codec codec) {
        this.mockMvc = Objects.requireNonNull(mockMvc, "mockMvc");
        this.codec = Objects.requireNonNull(codec, "codec");
    }

    public static MockMvcApiDriver of(MarketTestWorld world) {
        return builder(world).build();
    }

    public static Builder builder(MarketTestWorld world) {
        Objects.requireNonNull(world, "world");
        return new Builder(world);
    }

    /** 按 {@link RuntimeWiring} 实例缓存单一线程安全的 {@link MockMvcApiDriver}，兼容并发 IT 与多实例隔离测试。 */
    public static MockMvcApiDriver forRuntime(RuntimeWiring rt) {
        Objects.requireNonNull(rt, "rt");
        synchronized (RUNTIME_CACHE) {
            return RUNTIME_CACHE.computeIfAbsent(rt, MockMvcApiDriver::fromRuntime);
        }
    }

    public static MockMvcApiDriver fromRuntime(RuntimeWiring rt) {
        Objects.requireNonNull(rt, "rt");
        CaseRuntime runtime = rt.support.runtime();
        ActorAuthorization authorization = rt.support.authorization();
        EventJournal journal = rt.support.journal();
        CommandKernel kernel = rt.support.kernel();

        var authorizationCases = new AuthorizationCases(kernel, authorization, journal, runtime);
        var merchantCases = new MerchantOnboardingCases(
                kernel, authorization, journal, runtime, authorizationCases, rt.wechatPayPort());
        var listings = new ListingLifecycleCases(kernel, authorization, journal, runtime);
        var bulkImport = new BulkCatalogImportCases(kernel, authorization, journal, runtime);
        var inventory = new InventoryCases(kernel, authorization, journal, runtime);
        var cart = new CartCases(kernel, authorization, journal, runtime);
        var quotations = new QuotationCases(kernel, authorization, journal, runtime);
        var appointments = new AppointmentCases(kernel, authorization, journal, runtime);
        var checkout = new CheckoutCases(
                kernel, authorization, journal, runtime, rt.wechatPayPort(),
                TransactionalCheckoutStockRepository::new);
        var frequentPurchases = new FrequentPurchaseQueryService(authorization, runtime);
        var buyerPreferences = new BuyerPreferenceCases(
                kernel, authorization, runtime, runtime.buyerAddressStore(), runtime.buyerFavoriteStore());
        var buyerCheckoutContext = new BuyerCheckoutContextService(
                authorization, runtime, runtime.buyerAddressStore());
        var payments = new PaymentCases(
                kernel, authorization, journal, runtime, rt.wechatPayPort(),
                TransactionalPaymentReservationRepository::new);
        var suppliers = new SupplierCases(kernel, authorization, journal, runtime);
        var fulfill = new FulfillmentCases(
                kernel, authorization, journal, runtime, TransactionalShipmentRecordingRepository::new);
        var afterSales = new AfterSalesCases(
                kernel, authorization, journal, runtime, TransactionalPaymentReservationRepository::new);
        var evidence = new EvidenceCases(kernel, authorization, runtime, rt.objectStorage());
        var reconciliation = new ReconciliationCases(kernel, authorization, journal, runtime);
        var maintenance = new PlatformMaintenanceCases(authorization, runtime);
        var invoices = new InvoiceCases(kernel, authorization, journal, runtime);
        var queries = new QueryFacade(authorization, runtime, rt.uow());
        queries.setWechatPayPort(rt.wechatPayPort());

        return assemble(
                runtime,
                authorization,
                rt.identity,
                authorizationCases,
                merchantCases,
                listings,
                bulkImport,
                inventory,
                cart,
                quotations,
                appointments,
                checkout,
                buyerPreferences,
                buyerCheckoutContext,
                frequentPurchases,
                payments,
                suppliers,
                fulfill,
                afterSales,
                evidence,
                reconciliation,
                maintenance,
                invoices,
                queries,
                rt.jobs,
                rt.wechat,
                rt.wechatShipping,
                rt.logistics,
                rt.healthProbe(),
                rt.proxyResolver,
                new ApiRateLimiters(runtime.clock()));
    }

    public static final class Builder {
        private final MarketTestWorld world;
        private CaseSupport caseSupport;
        private IdentityCases identity;
        private AuthorizationCases authorizationCases;
        private MerchantOnboardingCases merchantCases;
        private ListingLifecycleCases listings;
        private BulkCatalogImportCases bulkImport;
        private InventoryCases inventory;
        private CartCases cart;
        private QuotationCases quotations;
        private AppointmentCases appointments;
        private CheckoutCases checkout;
        private BuyerPreferenceCases buyerPreferences;
        private BuyerCheckoutContextService buyerCheckoutContext;
        private FrequentPurchaseQueryService frequentPurchases;
        private PaymentCases payments;
        private SupplierCases suppliers;
        private FulfillmentCases fulfill;
        private AfterSalesCases afterSales;
        private EvidenceCases evidence;
        private ReconciliationCases reconciliation;
        private PlatformMaintenanceCases maintenance;
        private InvoiceCases invoices;
        private QueryFacade query;
        private ReliabilityJobs jobs;
        private WechatPaymentCases wechat;
        private WechatShippingSyncCases wechatShipping;
        private LogisticsQueryCases logistics;
        private HealthProbe healthProbe;
        private TrustedProxyResolver proxyResolver;
        private ApiRateLimiters rateLimiters;

        private Builder(MarketTestWorld world) {
            this.world = world;
            this.caseSupport = world.s;
            this.identity = world.identity;
            this.authorizationCases = world.authorization;
            this.merchantCases = world.merchantCases;
            this.listings = world.listings;
            this.bulkImport = world.bulkImport;
            this.inventory = world.inventory;
            this.cart = world.cart;
            this.quotations = world.quotations;
            this.appointments = world.appointments;
            this.checkout = world.checkout;
            this.buyerPreferences = world.buyerPreferences;
            this.buyerCheckoutContext = world.buyerCheckoutContext;
            this.frequentPurchases = world.frequentPurchases;
            this.payments = world.pay;
            this.suppliers = world.suppliers;
            this.fulfill = world.fulfill;
            this.afterSales = world.after;
            this.evidence = world.evidenceCases;
            this.reconciliation = world.reconciliation;
            this.invoices = world.invoices;
            this.query = world.query;
            this.jobs = world.jobs;
            this.wechatShipping = world.wechatShipping;
            this.proxyResolver = TrustedProxyResolver.fromEnvironment(Map.of());
        }

        public Builder withCaseSupport(CaseSupport caseSupport) {
            this.caseSupport = Objects.requireNonNull(caseSupport, "caseSupport");
            return this;
        }

        public Builder withIdentity(IdentityCases identity) {
            this.identity = Objects.requireNonNull(identity, "identity");
            return this;
        }

        public Builder withWechat(WechatPaymentCases wechat) {
            this.wechat = wechat;
            return this;
        }

        public Builder withWechatShipping(WechatShippingSyncCases wechatShipping) {
            this.wechatShipping = wechatShipping;
            return this;
        }

        public Builder withLogistics(LogisticsQueryCases logistics) {
            this.logistics = logistics;
            return this;
        }

        public Builder withHealthProbe(HealthProbe healthProbe) {
            this.healthProbe = healthProbe;
            return this;
        }

        public Builder withProxyResolver(TrustedProxyResolver proxyResolver) {
            this.proxyResolver = Objects.requireNonNull(proxyResolver, "proxyResolver");
            return this;
        }

        public Builder withMaintenance(PlatformMaintenanceCases maintenance) {
            this.maintenance = Objects.requireNonNull(maintenance, "maintenance");
            return this;
        }

        public Builder withPayments(PaymentCases payments) {
            this.payments = Objects.requireNonNull(payments, "payments");
            return this;
        }

        public Builder withRateLimiters(ApiRateLimiters rateLimiters) {
            this.rateLimiters = Objects.requireNonNull(rateLimiters, "rateLimiters");
            return this;
        }

        public MockMvcApiDriver build() {
            CaseRuntime runtime = caseSupport.runtime();
            ActorAuthorization authorization = caseSupport.authorization();
            PlatformMaintenanceCases resolvedMaintenance = maintenance != null
                    ? maintenance
                    : new PlatformMaintenanceCases(authorization, runtime);
            ApiRateLimiters resolvedLimiters = rateLimiters != null
                    ? rateLimiters
                    : new ApiRateLimiters(runtime.clock());
            WechatShippingSyncCases resolvedWechatShipping = wechatShipping != null
                    ? wechatShipping
                    : world.wechatShipping;
            return assemble(
                    runtime,
                    authorization,
                    identity,
                    authorizationCases,
                    merchantCases,
                    listings,
                    bulkImport,
                    inventory,
                    cart,
                    quotations,
                    appointments,
                    checkout,
                    buyerPreferences,
                    buyerCheckoutContext,
                    frequentPurchases,
                    payments,
                    suppliers,
                    fulfill,
                    afterSales,
                    evidence,
                    reconciliation,
                    resolvedMaintenance,
                    invoices,
                    query,
                    jobs,
                    wechat,
                    resolvedWechatShipping,
                    logistics,
                    healthProbe,
                    proxyResolver,
                    resolvedLimiters);
        }
    }

    private static MockMvcApiDriver assemble(
            CaseRuntime runtime,
            ActorAuthorization authorization,
            IdentityCases identity,
            AuthorizationCases authorizationCases,
            MerchantOnboardingCases merchantCases,
            ListingLifecycleCases listings,
            BulkCatalogImportCases bulkImport,
            InventoryCases inventory,
            CartCases cart,
            QuotationCases quotations,
            AppointmentCases appointments,
            CheckoutCases checkout,
            BuyerPreferenceCases buyerPreferences,
            BuyerCheckoutContextService buyerCheckoutContext,
            FrequentPurchaseQueryService frequentPurchases,
            PaymentCases payments,
            SupplierCases suppliers,
            FulfillmentCases fulfill,
            AfterSalesCases afterSales,
            EvidenceCases evidence,
            ReconciliationCases reconciliation,
            PlatformMaintenanceCases maintenance,
            InvoiceCases invoices,
            QueryFacade query,
            ReliabilityJobs jobs,
            WechatPaymentCases wechat,
            WechatShippingSyncCases wechatShipping,
            LogisticsQueryCases logistics,
            HealthProbe healthProbe,
            TrustedProxyResolver proxyResolver,
            ApiRateLimiters rateLimiters) {
        TrustedProxyResolver resolvedProxy = proxyResolver != null
                ? proxyResolver
                : TrustedProxyResolver.fromEnvironment(Map.of());

        PublicCatalogController publicCatalogController = new PublicCatalogController(
                runtime,
                identity,
                evidence,
                query,
                Optional.ofNullable(healthProbe),
                Optional.ofNullable(wechat),
                Optional.ofNullable(wechatShipping),
                Optional.ofNullable(logistics));
        publicCatalogController.setPortalHomeQueryService(
                new PortalHomeQueryService(query, runtime, frequentPurchases));

        Object[] controllers = new Object[]{
                new AuthController(runtime, identity, rateLimiters),
                new BuyerFrequentItemsController(frequentPurchases),
                new BuyerPreferenceController(
                        buyerPreferences,
                        buyerCheckoutContext,
                        new BuyerApprovalSheetService(authorization, runtime)),
                publicCatalogController,
                new QueryResourceController(runtime, evidence, query, rateLimiters),
                new OrderDocumentController(new OrderProcurementDocumentQueryService(authorization, runtime)),
                new WechatLogisticsController(
                        authorization,
                        runtime,
                        identity,
                        fulfill,
                        suppliers,
                        rateLimiters,
                        Optional.ofNullable(wechat),
                        Optional.ofNullable(logistics)),
                new PlatformOpsController(
                        maintenance,
                        jobs,
                        Optional.ofNullable(wechat),
                        Optional.ofNullable(wechatShipping)),
                new MerchantCommandController(merchantCases),
                new SupplierCommandController(suppliers),
                new ListingCommandController(listings, inventory),
                new BulkCatalogImportController(bulkImport),
                new CommerceCommandController(authorization, runtime, cart, quotations, appointments, checkout),
                new PaymentCommandController(authorization, runtime, payments, afterSales),
                new FulfillmentCommandController(fulfill, wechatShipping, rateLimiters),
                new AfterSalesCommandController(afterSales),
                new GovernanceCommandController(evidence, reconciliation, identity, authorizationCases, rateLimiters),
                new InvoiceCommandController(invoices)
        };

        var preflightFilter = new ApiRequestPreflightFilter(
                runtime, identity, reconciliation, rateLimiters, resolvedProxy);

        MockMvc mvc = MockMvcBuilders.standaloneSetup(controllers)
                .addFilters(preflightFilter)
                .setCustomArgumentResolvers(new AuthenticatedActorResolver(identity))
                .setMessageConverters(
                        new StrictRecordJsonHttpMessageConverter(runtime.codec()),
                        new ByteArrayHttpMessageConverter(),
                        new ResourceHttpMessageConverter(),
                        new StringHttpMessageConverter(StandardCharsets.UTF_8),
                        new MappingJackson2HttpMessageConverter())
                .setControllerAdvice(
                        new CommandOutcomeResponseBodyAdvice(),
                        new GlobalApiExceptionHandler(runtime))
                .addDispatcherServletCustomizer(MockMvcApiDriver::enableNoHandlerFoundException)
                .build();

        return new MockMvcApiDriver(mvc, runtime.codec());
    }

    @SuppressWarnings("deprecation")
    private static void enableNoHandlerFoundException(org.springframework.web.servlet.DispatcherServlet ds) {
        ds.setThrowExceptionIfNoHandlerFound(true);
    }

    public MockMvc mockMvc() {
        return mockMvc;
    }

    public Codec codec() {
        return codec;
    }

    public ApiResponse get(String path) {
        return send("GET", path, Map.of(), Map.of(), (byte[]) null, DEFAULT_REMOTE_IP);
    }

    public ApiResponse get(String path, Map<String, String> query) {
        return send("GET", path, query, Map.of(), (byte[]) null, DEFAULT_REMOTE_IP);
    }

    public ApiResponse get(String path, String bearerToken) {
        return send("GET", path, Map.of(), bearerHeader(bearerToken), (byte[]) null, DEFAULT_REMOTE_IP);
    }

    public ApiResponse get(String path, Map<String, String> query, String bearerToken) {
        return send("GET", path, query, bearerHeader(bearerToken), (byte[]) null, DEFAULT_REMOTE_IP);
    }

    public ApiResponse get(String path, Map<String, String> query, Map<String, String> headers) {
        return send("GET", path, query, headers, (byte[]) null, DEFAULT_REMOTE_IP);
    }

    public ApiResponse post(String path, String jsonBody) {
        return send("POST", path, Map.of(), Map.of(), jsonBody, DEFAULT_REMOTE_IP);
    }

    public ApiResponse post(String path, String bearerToken, String jsonBody) {
        return send("POST", path, Map.of(), bearerHeader(bearerToken), jsonBody, DEFAULT_REMOTE_IP);
    }

    public ApiResponse post(String path, Map<String, String> headers, String jsonBody) {
        return send("POST", path, Map.of(), headers, jsonBody, DEFAULT_REMOTE_IP);
    }

    public ApiResponse post(String path, Map<String, String> query, Map<String, String> headers, String jsonBody) {
        return send("POST", path, query, headers, jsonBody, DEFAULT_REMOTE_IP);
    }

    public ApiResponse command(String commandName, String bearerToken, String idempotencyKey, String jsonBody) {
        Map<String, String> headers = new LinkedHashMap<>();
        if (bearerToken != null && !bearerToken.isBlank()) {
            headers.put(HttpHeaders.AUTHORIZATION, "Bearer " + bearerToken);
        }
        if (idempotencyKey != null && !idempotencyKey.isBlank()) {
            headers.put("Idempotency-Key", idempotencyKey);
        }
        return send("POST", "/api/commands/" + commandName, Map.of(), headers, jsonBody, DEFAULT_REMOTE_IP);
    }

    public ApiResponse command(String commandName, String bearerToken, String idempotencyKey, Object payload) {
        String encoded = payload instanceof String s ? s : codec.encode(payload);
        return command(commandName, bearerToken, idempotencyKey, encoded);
    }

    public ApiResponse command(String commandName, String bearerToken, Object payload) {
        return command(commandName, bearerToken, "idem-" + UUID.randomUUID(), payload);
    }

    public ApiResponse send(
            String method,
            String path,
            Map<String, String> query,
            Map<String, String> headers,
            String body) {
        return send(method, path, query, headers, body, DEFAULT_REMOTE_IP);
    }

    public ApiResponse send(
            String method,
            String path,
            Map<String, String> query,
            Map<String, String> headers,
            String body,
            String remoteIp) {
        byte[] bytes = body == null ? null : body.getBytes(StandardCharsets.UTF_8);
        return send(method, path, query, headers, bytes, remoteIp);
    }

    public ApiResponse send(
            String method,
            String path,
            Map<String, String> query,
            Map<String, String> headers,
            byte[] body,
            String remoteIp) {
        Objects.requireNonNull(method, "method");
        Objects.requireNonNull(path, "path");
        try {
            String basePath = path;
            String inlineQuery = null;
            int qIdx = path.indexOf('?');
            if (qIdx >= 0) {
                basePath = path.substring(0, qIdx);
                inlineQuery = path.substring(qIdx + 1);
            }

            URI pathUri = toPathUri(basePath);
            HttpMethod httpMethod = HttpMethod.valueOf(method.toUpperCase(Locale.ROOT));
            MockHttpServletRequestBuilder builder = MockMvcRequestBuilders.request(httpMethod, pathUri);

            if (inlineQuery != null && !inlineQuery.isEmpty()) {
                for (String pair : inlineQuery.split("&")) {
                    int eq = pair.indexOf('=');
                    String k = URLDecoder.decode(eq >= 0 ? pair.substring(0, eq) : pair, StandardCharsets.UTF_8);
                    String v = eq >= 0 ? URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8) : "";
                    builder.queryParam(k, v);
                }
            }
            if (query != null && !query.isEmpty()) {
                query.forEach((k, v) -> {
                    if (k != null) {
                        builder.queryParam(k, v == null ? "" : v);
                    }
                });
            }

            boolean hasContentType = false;
            boolean hasContentLength = false;
            if (headers != null && !headers.isEmpty()) {
                for (var entry : headers.entrySet()) {
                    String k = entry.getKey();
                    String v = entry.getValue();
                    if (k == null || v == null) {
                        continue;
                    }
                    String lk = k.toLowerCase(Locale.ROOT);
                    if ("content-type".equals(lk)) {
                        hasContentType = true;
                        builder.contentType(MediaType.parseMediaType(v));
                    } else {
                        if ("content-length".equals(lk)) {
                            hasContentLength = true;
                        }
                        builder.header(k, v);
                    }
                }
            }

            boolean bodyCapableMethod = httpMethod == HttpMethod.POST
                    || httpMethod == HttpMethod.PUT
                    || httpMethod == HttpMethod.PATCH;
            if (!hasContentType && bodyCapableMethod) {
                builder.contentType(JSON_UTF8);
            }

            if (body != null && body.length > 0) {
                builder.content(body);
            } else if (!hasContentLength && body != null) {
                builder.content(body);
            }

            String resolvedIp = (remoteIp == null || remoteIp.isBlank()) ? DEFAULT_REMOTE_IP : remoteIp;
            builder.with(req -> {
                req.setRemoteAddr(resolvedIp);
                return req;
            });

            MockHttpServletResponse res = mockMvc.perform(builder).andReturn().getResponse();
            Map<String, String> respHeaders = new LinkedHashMap<>();
            for (String name : res.getHeaderNames()) {
                respHeaders.put(name, res.getHeader(name));
            }
            byte[] respBytes = res.getContentAsByteArray();
            String respText = new String(respBytes, StandardCharsets.UTF_8);
            String ct = res.getContentType() != null ? res.getContentType() : "";
            return new ApiResponse(res.getStatus(), ct, Collections.unmodifiableMap(respHeaders), respBytes, respText);
        } catch (Exception ex) {
            throw new IllegalStateException("MockMvcApiDriver failed for " + method + " " + path, ex);
        }
    }

    private static URI toPathUri(String basePath) {
        try {
            return new URI(null, null, basePath, null, null);
        } catch (URISyntaxException ex) {
            throw new IllegalArgumentException("Invalid request path: " + basePath, ex);
        }
    }

    private static Map<String, String> bearerHeader(String token) {
        if (token == null || token.isBlank()) {
            return Map.of();
        }
        return Map.of(HttpHeaders.AUTHORIZATION, "Bearer " + token);
    }

    public record ApiResponse(
            int status,
            String contentType,
            Map<String, String> headers,
            byte[] body,
            String bodyText) {
        public ApiResponse {
            contentType = contentType == null ? "" : contentType;
            headers = headers == null ? Map.of() : headers;
            body = body == null ? new byte[0] : body.clone();
            bodyText = bodyText == null ? new String(body, StandardCharsets.UTF_8) : bodyText;
        }

        @Override
        public byte[] body() {
            return body.clone();
        }

        public String header(String name) {
            if (name == null) {
                return null;
            }
            String direct = headers.get(name);
            if (direct != null) {
                return direct;
            }
            for (var entry : headers.entrySet()) {
                if (entry.getKey().equalsIgnoreCase(name)) {
                    return entry.getValue();
                }
            }
            return null;
        }

        public String requestId() {
            return header("X-Request-Id");
        }

        @SuppressWarnings("unchecked")
        public Map<String, Object> jsonMap(Codec codec) {
            return (Map<String, Object>) codec.parse(bodyText);
        }

        public Object data(Codec codec) {
            return jsonMap(codec).get("data");
        }

        @SuppressWarnings("unchecked")
        public Map<String, Object> dataMap(Codec codec) {
            return (Map<String, Object>) data(codec);
        }

        public String code(Codec codec) {
            Object value = jsonMap(codec).get("code");
            return value == null ? null : value.toString();
        }

        public String txOutcome(Codec codec) {
            Object value = jsonMap(codec).get("txOutcome");
            return value == null ? null : value.toString();
        }
    }
}
