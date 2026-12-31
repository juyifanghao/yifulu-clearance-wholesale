package com.yifulu.market.app.spring;

import com.yifulu.market.api.dto.common.DeliveryMethod;
import com.yifulu.market.api.dto.common.FulfillmentMode;
import com.yifulu.market.api.dto.common.MarketScene;
import com.yifulu.market.api.dto.common.SellerType;
import com.yifulu.market.api.dto.common.ApiCommandErrorResponseDTO;
import com.yifulu.market.api.dto.common.ApiCommandResponseDTO;
import com.yifulu.market.api.dto.common.ApiDataResponseDTO;
import com.yifulu.market.api.dto.common.ApiErrorResponseDTO;
import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.api.dto.common.PageResponseDTO;
import com.yifulu.market.cases.operations.ReadView;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ReadContracts;
import com.yifulu.market.trigger.http.CommandEndpoint;
import com.yifulu.market.types.Codec;
import io.swagger.v3.core.converter.ModelConverters;
import io.swagger.v3.core.converter.ResolvedSchema;
import io.swagger.v3.core.jackson.ModelResolver;
import io.swagger.v3.core.jackson.TypeNameResolver;
import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.Paths;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.media.ArraySchema;
import io.swagger.v3.oas.models.media.BooleanSchema;
import io.swagger.v3.oas.models.media.ComposedSchema;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.media.MediaType;
import io.swagger.v3.oas.models.media.ObjectSchema;
import io.swagger.v3.oas.models.media.Schema;
import io.swagger.v3.oas.models.media.StringSchema;
import io.swagger.v3.oas.models.responses.ApiResponse;
import io.swagger.v3.oas.models.responses.ApiResponses;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import io.swagger.v3.oas.models.servers.Server;
import java.io.InputStream;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springdoc.core.customizers.OperationCustomizer;
import org.springdoc.core.providers.ObjectMapperProvider;
import org.springdoc.core.utils.SpringDocUtils;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.Resource;
import org.springframework.http.ResponseEntity;
import org.springframework.web.method.HandlerMethod;

/**
 * Springdoc OpenAPI 3.0.3 自动扫描配置（生产默认关闭，由 {@code SPRINGDOC_ENABLED} 受控开启）：
 * <ol>
 *   <li>忽略经 {@link AuthenticatedActorResolver} 注入的 {@link Actor} 控制器参数；</li>
 *   <li>声明 Bearer 会话认证与供应商 API Key 安全方案；</li>
 *   <li>统一为嵌套 DTO 提供无冲突的稳定 Schema 名称；</li>
 *   <li>为 {@link CommandEndpoint} 端点自动包装 {@link ApiCommandResponseDTO} 响应信封，
 *       为普通 {@link HttpData} 端点包装 {@link ApiDataResponseDTO} 信封，并注册 {@link ReadContracts} 查询视图模型。</li>
 * </ol>
 */
@Configuration
@ConditionalOnProperty(name = "springdoc.api-docs.enabled", havingValue = "true")
public class MarketOpenApiConfig {
    private static final String API_DTO_PACKAGE = "com.yifulu.market.api.dto";
    private static final String APPLICATION_JSON = "application/json";

    static {
        SpringDocUtils.getConfig().addRequestWrapperToIgnore(Actor.class);
    }

    private final Map<String, Class<?>> resolvedSchemaClasses = new ConcurrentHashMap<>();

    @Bean
    public OpenAPI marketOpenApi() {
        var components = new Components()
                .addSecuritySchemes("bearerAuth", new SecurityScheme()
                        .type(SecurityScheme.Type.HTTP)
                        .scheme("bearer")
                        .description("登录后获取的会话令牌：Authorization: Bearer <token>"))
                .addSecuritySchemes("supplierIdHeader", new SecurityScheme()
                        .type(SecurityScheme.Type.APIKEY)
                        .in(SecurityScheme.In.HEADER)
                        .name("X-Supplier-Id")
                        .description("供应商开放接口调用方标识"))
                .addSecuritySchemes("supplierApiKey", new SecurityScheme()
                        .type(SecurityScheme.Type.APIKEY)
                        .in(SecurityScheme.In.HEADER)
                        .name("X-Supplier-Key")
                        .description("供应商开放接口 API 密钥"));

        return new OpenAPI()
                .openapi("3.0.3")
                .info(new Info()
                        .title("依芙路尾货清仓与小额批发平台 API")
                        .version("2.1.0-candidate")
                        .description("由 springdoc-openapi 自动扫描 14 个原生强类型 Spring MVC Controller 生成的 OpenAPI 3.0.3 契约。"))
                .servers(List.of(new Server()
                        .url("http://127.0.0.1:8080")
                        .description("本地开发与验收宿主")))
                .addSecurityItem(new SecurityRequirement().addList("bearerAuth"))
                .components(components);
    }

    @Bean
    public ModelResolver marketModelResolver(ObjectMapperProvider objectMapperProvider) {
        TypeNameResolver resolver = new TypeNameResolver() {
            @Override
            protected String nameForClass(Class<?> cls, Set<Options> options) {
                String custom = resolveMarketSchemaName(cls);
                if (custom != null) {
                    resolvedSchemaClasses.put(custom, cls);
                    return custom;
                }
                return super.nameForClass(cls, options);
            }
        };
        return new ModelResolver(objectMapperProvider.jsonMapper(), resolver);
    }

    @Bean
    public OperationCustomizer marketEnvelopeOperationCustomizer() {
        return (operation, handlerMethod) -> {
            boolean commandEndpoint = handlerMethod.hasMethodAnnotation(CommandEndpoint.class);
            boolean wrapDataEnvelope = !commandEndpoint && shouldWrapAsDataEnvelope(handlerMethod);
            ApiResponses responses = operation.getResponses();
            if (responses == null) {
                responses = new ApiResponses();
                operation.setResponses(responses);
            }
            if (commandEndpoint) {
                wrapOkResponse(responses, true);
                responses.putIfAbsent("default", errorApiResponse(
                        "ApiCommandErrorResponseDTO",
                        "写命令被拒收或状态待核实，返回 code、requestId 与权威 txOutcome"));
            } else {
                if (wrapDataEnvelope) {
                    wrapOkResponse(responses, false);
                } else {
                    normalizeBinaryResourceResponseSchema(handlerMethod, responses);
                }
                responses.putIfAbsent("default", errorApiResponse(
                        "ApiErrorResponseDTO",
                        "业务或鉴权拒绝响应，通过 code 与 requestId 定位"));
            }
            return operation;
        };
    }

    @Bean
    public OpenApiCustomizer marketOpenApiCustomizer(Codec codec, ModelResolver modelResolver) {
        return openApi -> {
            openApi.setOpenapi("3.0.3");
            Components components = openApi.getComponents();
            if (components == null) {
                components = new Components();
                openApi.setComponents(components);
            }
            Map<String, Schema> existingSchemas = components.getSchemas();
            final Map<String, Schema> schemas = existingSchemas != null ? existingSchemas : new LinkedHashMap<>();
            components.setSchemas(schemas);

            var converters = new ModelConverters();
            converters.addConverter(modelResolver);

            registerJavaType(converters, schemas, ApiErrorResponseDTO.class);
            registerJavaType(converters, schemas, ApiCommandErrorResponseDTO.class);
            registerEnumSchema(schemas, DeliveryMethod.class);
            registerEnumSchema(schemas, FulfillmentMode.class);
            registerEnumSchema(schemas, MarketScene.class);
            registerEnumSchema(schemas, SellerType.class);

            var reads = new ReadContracts(codec);
            for (ReadView view : ReadView.values()) {
                for (boolean buyer : List.of(true, false)) {
                    Object plain = reads.resource(view, buyer)
                            .schema(cls -> resolveReadSchemaRef(converters, schemas, cls));
                    Object enriched = reads.row(view, buyer, true)
                            .schema(cls -> resolveReadSchemaRef(converters, schemas, cls));
                    if (!plain.equals(enriched) && enriched instanceof Map<?, ?> enrichedMap) {
                        String name = "Enriched" + view.name() + (buyer ? "Buyer" : "Staff");
                        schemas.put(name, convertMapToSchema(enrichedMap));
                    }
                }
            }

            for (Map.Entry<String, Class<?>> entry : resolvedSchemaClasses.entrySet()) {
                Schema<?> schema = schemas.get(entry.getKey());
                if (schema != null && entry.getValue().isRecord()) {
                    Schema<?> normalized = applyRecordWireContract(entry.getKey(), entry.getValue(), schema);
                    schemas.put(entry.getKey(), normalized);
                }
            }

            if (openApi.getPaths() != null) {
                Paths sortedPaths = new Paths();
                new TreeMap<>(openApi.getPaths()).forEach(sortedPaths::addPathItem);
                openApi.setPaths(sortedPaths);
            }
            components.setSchemas(new TreeMap<>(schemas));
        };
    }

    static String resolveMarketSchemaName(Class<?> cls) {
        if (cls == null) {
            return null;
        }
        String pkg = cls.getPackageName();
        if (!API_DTO_PACKAGE.equals(pkg) && !pkg.startsWith(API_DTO_PACKAGE + ".")) {
            return null;
        }
        Class<?> enclosing = cls.getEnclosingClass();
        if (enclosing == null) {
            return cls.getSimpleName();
        }
        if (cls.isEnum()) {
            return cls.getSimpleName();
        }
        return enclosing.getSimpleName() + cls.getSimpleName();
    }

    private Object resolveReadSchemaRef(ModelConverters converters, Map<String, Schema> schemas, Class<?> cls) {
        if (cls == Instant.class) {
            return Map.of("type", "string", "format", "date-time");
        }
        registerJavaType(converters, schemas, cls);
        String name = resolveMarketSchemaName(cls);
        if (name == null) {
            name = cls.getSimpleName();
        }
        return Map.of("$ref", "#/components/schemas/" + name);
    }

    private void registerJavaType(ModelConverters converters, Map<String, Schema> schemas, Class<?> cls) {
        ResolvedSchema resolved = converters.readAllAsResolvedSchema(cls);
        if (resolved == null) {
            return;
        }
        if (resolved.referencedSchemas != null) {
            resolved.referencedSchemas.forEach(schemas::putIfAbsent);
        }
        if (resolved.schema != null) {
            String name = resolveMarketSchemaName(cls);
            if (name != null) {
                resolvedSchemaClasses.put(name, cls);
                schemas.putIfAbsent(name, resolved.schema);
            }
        }
    }

    private static void registerEnumSchema(Map<String, Schema> schemas, Class<? extends Enum<?>> enumClass) {
        StringSchema schema = new StringSchema();
        List<String> values = Arrays.stream(enumClass.getEnumConstants()).map(Enum::name).toList();
        schema.setEnum(values);
        schemas.put(enumClass.getSimpleName(), schema);
    }

    private static void wrapOkResponse(ApiResponses responses, boolean commandEnvelope) {
        ApiResponse ok = responses.get("200");
        if (ok == null) {
            ok = new ApiResponse().description("OK");
            responses.addApiResponse("200", ok);
        }
        Content content = ok.getContent();
        MediaType media = content != null ? content.get(APPLICATION_JSON) : null;
        if (media == null && content != null && !content.isEmpty()) {
            media = content.values().iterator().next();
        }
        Schema<?> dataSchema = media != null && media.getSchema() != null ? media.getSchema() : new ObjectSchema();

        ObjectSchema envelope = new ObjectSchema();
        envelope.setAdditionalProperties(false);
        envelope.addProperty("requestId", new StringSchema());
        if (commandEnvelope) {
            StringSchema txOutcome = new StringSchema();
            txOutcome.setEnum(List.of("COMMITTED", "REJECTED", "UNKNOWN"));
            envelope.addProperty("txOutcome", txOutcome);
            envelope.addProperty("replayed", new BooleanSchema());
            envelope.addProperty("data", dataSchema);
            envelope.setRequired(List.of("requestId", "txOutcome", "replayed", "data"));
        } else {
            envelope.addProperty("data", dataSchema);
            envelope.setRequired(List.of("requestId", "data"));
        }

        Content wrappedContent = new Content()
                .addMediaType(APPLICATION_JSON, new MediaType().schema(envelope));
        ok.setContent(wrappedContent);
    }

    private static ApiResponse errorApiResponse(String schemaName, String description) {
        Schema<?> ref = new Schema<>().$ref("#/components/schemas/" + schemaName);
        return new ApiResponse()
                .description(description)
                .content(new Content().addMediaType(APPLICATION_JSON, new MediaType().schema(ref)));
    }

    private static void normalizeBinaryResourceResponseSchema(HandlerMethod handlerMethod, ApiResponses responses) {
        Type unwrapped = unwrapResponseEntityType(
                handlerMethod.getReturnType().getGenericParameterType(),
                handlerMethod.getReturnType().getParameterType());
        Class<?> rawClass = resolveRawClass(unwrapped);
        if (rawClass == null || !Resource.class.isAssignableFrom(rawClass)) {
            return;
        }
        ApiResponse ok = responses.get("200");
        if (ok == null || ok.getContent() == null) {
            return;
        }
        for (MediaType media : ok.getContent().values()) {
            Schema<?> schema = media.getSchema();
            if (schema != null && "string".equals(schema.getType()) && "binary".equals(schema.getFormat())) {
                schema.setFormat("byte");
            }
        }
    }

    private static boolean shouldWrapAsDataEnvelope(HandlerMethod handlerMethod) {
        Type unwrapped = unwrapResponseEntityType(
                handlerMethod.getReturnType().getGenericParameterType(),
                handlerMethod.getReturnType().getParameterType());
        Class<?> rawClass = resolveRawClass(unwrapped);
        if (rawClass == null
                || rawClass == void.class
                || rawClass == Void.class
                || rawClass == byte[].class
                || rawClass == String.class
                || CharSequence.class.isAssignableFrom(rawClass)
                || Resource.class.isAssignableFrom(rawClass)
                || InputStream.class.isAssignableFrom(rawClass)
                || rawClass == ApiDataResponseDTO.class
                || rawClass == ApiCommandResponseDTO.class
                || rawClass == ApiErrorResponseDTO.class
                || rawClass == ApiCommandErrorResponseDTO.class) {
            return false;
        }
        if (HttpData.class.isAssignableFrom(rawClass) || PageResponseDTO.class.equals(rawClass)) {
            return true;
        }
        if (unwrapped instanceof ParameterizedType parameterized
                && (List.class.isAssignableFrom(rawClass) || Set.class.isAssignableFrom(rawClass))
                && parameterized.getActualTypeArguments().length == 1) {
            Class<?> elementClass = resolveRawClass(parameterized.getActualTypeArguments()[0]);
            return elementClass != null && HttpData.class.isAssignableFrom(elementClass);
        }
        return false;
    }

    private static Type unwrapResponseEntityType(Type genericType, Class<?> parameterType) {
        if (ResponseEntity.class.isAssignableFrom(parameterType)) {
            if (genericType instanceof ParameterizedType parameterized
                    && parameterized.getActualTypeArguments().length == 1) {
                return parameterized.getActualTypeArguments()[0];
            }
            return Object.class;
        }
        return genericType != null ? genericType : parameterType;
    }

    private static Class<?> resolveRawClass(Type type) {
        if (type instanceof Class<?> clazz) {
            return clazz;
        }
        if (type instanceof ParameterizedType parameterized && parameterized.getRawType() instanceof Class<?> raw) {
            return raw;
        }
        return null;
    }

    @SuppressWarnings("unchecked")
    private static Schema<?> applyRecordWireContract(String schemaName, Class<?> recordClass, Schema<?> schema) {
        Schema<?> target = schema;
        if ((target.getProperties() == null || target.getProperties().isEmpty())
                && target instanceof ComposedSchema composed
                && composed.getAllOf() != null) {
            for (Schema<?> part : composed.getAllOf()) {
                if (part != null && part.getProperties() != null && !part.getProperties().isEmpty()) {
                    Schema<Object> flattened = new Schema<>();
                    flattened.setType("object");
                    flattened.setProperties(new LinkedHashMap<>(part.getProperties()));
                    target = flattened;
                    break;
                }
            }
        }
        Map<String, Schema> props = target.getProperties();
        if (props == null || props.isEmpty()) {
            return target;
        }
        var required = new ArrayList<String>();
        for (RecordComponent component : recordClass.getRecordComponents()) {
            String field = component.getName();
            Schema<?> propSchema = props.get(field);
            if (propSchema == null) {
                continue;
            }
            boolean optional = isWireOptionalField(schemaName, field);
            if (!optional) {
                required.add(field);
            }
            if ((optional || isWireNullableField(schemaName, field, component.getType()))
                    && propSchema.get$ref() == null) {
                propSchema.setNullable(true);
            }
        }
        if (!required.isEmpty()) {
            required.sort(String::compareTo);
            target.setRequired(required);
        } else {
            target.setRequired(null);
        }
        if ("FreightPolicyResponseDTO".equals(schemaName)) {
            target.setNullable(true);
        }
        return target;
    }

    private static boolean isWireNullableField(String schemaName, String field, Class<?> fieldType) {
        if (fieldType == Long.class || fieldType == Integer.class || fieldType == Boolean.class) {
            return true;
        }
        return switch (schemaName) {
            case "AfterSalesCaseResponseDTO" -> Set.of("returnCarrier", "returnTracking").contains(field);
            case "ListingResponseDTO" -> "publishedAt".equals(field);
            case "ShipmentResponseDTO" ->
                Set.of("pickupExpiresAt", "pickupLocation", "carrier", "trackingNo").contains(field);
            case "InvoiceDocumentResponseDTO" -> Set.of("amountCents", "verifiedAt").contains(field);
            case "InvoiceResponseDTO", "InvoiceRequestResponseDTO" ->
                Set.of("issuedAt", "redFlushedAt").contains(field);
            case "QuotationResponseDTO" -> Set.of("expiresAt", "orderId").contains(field);
            case "PaymentOrderResponseDTO" -> Set.of("providerTradeNo", "paidAt", "voucherDeadlineAt",
                    "verificationDeadlineAt", "prepayRequestedAt",
                    "claimMakerBy", "claimMakerRef", "claimMakerReceivedAt").contains(field);
            case "PaymentVoucherResponseDTO" -> Set.of("reviewedBy", "bankReference", "payerNote",
                    "preVerifiedBy", "preVerifiedAmountCents", "preVerifiedReceivedAt").contains(field);
            case "RefundOrderResponseDTO" -> Set.of("providerRefundNo", "confirmedAt", "authorizedAt",
                    "providerRefundedAt", "afterSalesId", "authorizedBy").contains(field);
            case "ReconciliationResponseDTO" ->
                Set.of("periodStart", "periodEnd", "channel", "payeeRef").contains(field);
            case "WechatShippingSyncResponseDTO" -> Set.of("syncedAt", "nextAttemptAt").contains(field);
            case "DispatchLineResponseDTO" -> "supplierCostCents".equals(field);
            case "ClearanceLotResponseDTO" ->
                "supplierCostCents".equals(field) || "publishedAt".equals(field);
            case "WholesaleOfferResponseDTO" ->
                "supplierCostCents".equals(field) || "publishedAt".equals(field);
            case "AssetLineResponseDTO", "AssetLineRequestDTO", "CatalogItemResponseDTOPublicAssetDTO" ->
                "allocatedPriceCents".equals(field);
            case "BuyerOrderLineResponseDTO", "FinanceOrderLineResponseDTO" ->
                "quotationId".equals(field) || "supplierCostCents".equals(field);
            case "TradeOrderResponseDTO", "FinanceOrderResponseDTO" ->
                "disclosureAckAt".equals(field) || "taxPolicySnapshot".equals(field);
            case "EvidenceResponseDTO" -> "publicUrl".equals(field);
            case "PageResponseDTO" -> "nextCursor".equals(field);
            default -> false;
        };
    }

    private static boolean isWireOptionalField(String schemaName, String field) {
        if (Set.of("manufactureYear", "quotationId", "ownershipDeclaration", "specs", "selected").contains(field)) {
            return true;
        }
        return switch (schemaName) {
            case "DisclosureRequestDTO", "DisclosureResponseDTO" -> "flawHotspots".equals(field);
            case "FlawHotspotDTO" -> "evidenceId".equals(field);
            case "AssetLineRequestDTO", "AssetLineResponseDTO", "CatalogItemResponseDTOPublicAssetDTO" ->
                "allocatedPriceCents".equals(field) || "assetRef".equals(field);
            case "BuyerApprovalSheetRequestDTO" ->
                Set.of("deliveryMethod", "pickupPointId", "buyerOrgName").contains(field);
            case "AfterSalesReviewRequestDTO" ->
                Set.of("returnDisposition", "counterOffer", "approvedOrCounterLineAmountsCents").contains(field);
            case "AfterSalesOpenRequestDTO" -> Set.of(
                    "quantities", "refundPool", "shipmentId", "resolutionMode", "requestedLineAmountsCents",
                    "assetClaims").contains(field);
            case "AfterSalesCounterConfirmRequestDTO" -> "note".equals(field);
            case "AttributeHistoricalRefundRequestDTO" ->
                Set.of("afterSalesId", "refundReceiptEvidenceId", "carrierEvidenceId").contains(field);
            case "MerchantReviewRequestDTO" -> "sellerType".equals(field);
            case "PickupPointCreateRequestDTO" ->
                "businessHours".equals(field) || "supportsHeavyClearance".equals(field);
            case "PickupPointUpdateRequestDTO" ->
                Set.of("businessHours", "enabled", "supportsHeavyClearance").contains(field);
            case "CartItemMutationRequestDTO" -> Set.of("quantity", "delta", "selected").contains(field);
            case "FinanceOrderLineResponseDTO" -> "supplierCostCents".equals(field);
            case "HealthResponseDTO" ->
                Set.of("bankPayee", "siteNotice", "bankDualCheckThresholdCents").contains(field);
            case "CartBatchChangeRequestDTO" -> "expectedVersion".equals(field);
            case "PreviewRequestDTO" -> "pickupPointId".equals(field) || "fromCart".equals(field);
            case "PlaceOrderRequestDTO" ->
                Set.of("pickupPointId", "fromCart", "expectedPreviewId", "purchasePurpose", "disclosureAcknowledged",
                        "confirmDuplicate").contains(field);
            case "AppointmentCreateRequestDTO" -> "contactPhone".equals(field);
            case "ListingArchiveRequestDTO", "OrderExtendDeadlineRequestDTO" ->
                "reason".equals(field);
            case "OrderUpdateAddressRequestDTO" ->
                "reason".equals(field) || "phone".equals(field);
            case "StorefrontFreightPolicySaveRequestDTO" ->
                Set.of("defaultPolicy", "listingPolicies", "listingId", "policy", "removeListingPolicy")
                        .contains(field);
            case "FreightPolicyRequestDTO" -> !"mode".equals(field);
            case "OrderQuoteFreightRequestDTO" -> "handlingTerms".equals(field) || "note".equals(field);
            case "OrderConfirmFreightRequestDTO" -> "expectedTotalCents".equals(field);
            case "StorefrontFreightConfigResponseDTO" -> "defaultPolicy".equals(field);
            case "ShipRequestDTO" -> Set.of("pickupLocation", "carrierCode").contains(field);
            case "ClearanceCreateRequestDTO",
                    "ClearanceReviseRequestDTO" ->
                Set.of("fulfillmentMode", "supplierId", "supplierSkuCode", "supplierCostCents",
                        "baseUnit", "unitsPerPackage", "publishImmediately", "allowedPickupPointIds").contains(field);
            case "WholesaleCreateRequestDTO",
                    "WholesaleReviseRequestDTO" ->
                Set.of("fulfillmentMode", "supplierId", "supplierSkuCode", "supplierCostCents",
                        "baseUnit", "unitsPerPackage", "sampleUnitPriceCents", "maxSampleQty",
                        "publishImmediately").contains(field);
            case "DispatchShipRequestDTO", "SupplierApiShipRequestDTO", "CorrectTrackingRequestDTO" ->
                "carrierCode".equals(field);
            case "SupplierCreateRequestDTO", "SupplierUpdateRequestDTO" ->
                Set.of("contactName", "contactPhone", "note").contains(field);
            case "DeliveryRequestDTO" ->
                Set.of("address", "pickupPointId", "pickupPointName", "pickupPointPhone", "pickupPointHours")
                        .contains(field);
            case "InvoiceProfileSaveRequestDTO" ->
                Set.of("profileId", "taxId", "email", "bankName", "bankAccount", "registerAddress", "registerPhone")
                        .contains(field);
            case "InvoiceRequestCreateRequestDTO" -> Set.of("profileId", "invoiceType", "buyerKind", "title",
                    "taxId", "email", "bankName", "bankAccount", "registerAddress", "registerPhone").contains(field);
            case "InvoiceMarkRedFlushedRequestDTO" ->
                Set.of("redFlushEvidenceId", "actualRedAmountCents").contains(field);
            case "WaybillIssueRequestDTO" ->
                Set.of("merchantId", "orderId", "supplierId", "dispatchId").contains(field);
            case "BankVerifyRequestDTO" -> "receivedAt".equals(field) || "note".equals(field);
            case "BankClaimRequestDTO" -> "note".equals(field);
            case "ReturnInspectRequestDTO" -> "approved".equals(field);
            case "RefundConfirmRequestDTO", "AbnormalRefundResolutionRequestDTO" ->
                "refundedAt".equals(field);
            case "StatementRowRequestDTO" ->
                Set.of("providerTradeNo", "entryType", "channel", "payeeRef", "providerRefundNo", "occurredAt")
                        .contains(field);
            case "ReconcileRequestDTO" ->
                Set.of("periodStart", "periodEnd", "channel", "payeeRef").contains(field);
            case "BulkListingImportRequestDTO" ->
                Set.of("wholesaleRows", "clearanceRows").contains(field);
            case "WholesaleImportRowDTO" ->
                Set.of("spuId", "mixedGroupId", "specs").contains(field);
            case "ReencryptPiiRequestDTO" -> "batchLimit".equals(field);
            default -> false;
        };
    }

    @SuppressWarnings("unchecked")
    private static Schema<?> convertMapToSchema(Map<?, ?> raw) {
        if (raw.get("$ref") instanceof String ref) {
            return new Schema<>().$ref(ref);
        }
        if (raw.get("anyOf") instanceof List<?> anyOfList) {
            ComposedSchema composed = new ComposedSchema();
            for (Object variant : anyOfList) {
                if (variant instanceof Map<?, ?> variantMap) {
                    composed.addAnyOfItem(convertMapToSchema(variantMap));
                }
            }
            return composed;
        }
        if (raw.get("allOf") instanceof List<?> allOfList) {
            ComposedSchema composed = new ComposedSchema();
            for (Object variant : allOfList) {
                if (variant instanceof Map<?, ?> variantMap) {
                    composed.addAllOfItem(convertMapToSchema(variantMap));
                }
            }
            return composed;
        }
        String type = raw.get("type") instanceof String s ? s : null;
        Schema<Object> schema;
        if ("array".equals(type)) {
            ArraySchema arraySchema = new ArraySchema();
            if (raw.get("items") instanceof Map<?, ?> itemsMap) {
                arraySchema.setItems(convertMapToSchema(itemsMap));
            }
            schema = (Schema<Object>) (Schema<?>) arraySchema;
        } else {
            schema = new Schema<>();
            if (type != null) {
                schema.setType(type);
            }
        }
        if (raw.get("format") instanceof String format) {
            schema.setFormat(format);
        }
        if (Boolean.TRUE.equals(raw.get("nullable"))) {
            schema.setNullable(true);
        }
        if (raw.get("enum") instanceof List<?> enumList) {
            schema.setEnum(new ArrayList<>(enumList));
        }
        if (raw.get("additionalProperties") instanceof Map<?, ?> additionalMap) {
            schema.setAdditionalProperties(convertMapToSchema(additionalMap));
        } else if (raw.get("additionalProperties") instanceof Boolean additionalBool) {
            schema.setAdditionalProperties(additionalBool);
        }
        if (raw.get("properties") instanceof Map<?, ?> propsMap) {
            Map<String, Schema> sortedProps = new TreeMap<>();
            propsMap.forEach((k, v) -> {
                if (k instanceof String key && v instanceof Map<?, ?> propMap) {
                    sortedProps.put(key, convertMapToSchema(propMap));
                }
            });
            schema.setProperties(sortedProps);
        }
        if (raw.get("required") instanceof List<?> reqList) {
            List<String> reqs = reqList.stream().map(Object::toString).sorted().toList();
            if (!reqs.isEmpty()) {
                schema.setRequired(reqs);
            }
        }
        return schema;
    }
}
