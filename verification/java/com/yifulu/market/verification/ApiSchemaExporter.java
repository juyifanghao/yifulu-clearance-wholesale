package com.yifulu.market.verification;

import com.yifulu.market.api.dto.CheckoutPreviewResponseDTO;
import com.yifulu.market.api.dto.DedicatedRequests;
import com.yifulu.market.api.dto.FinanceOrderResponseDTO;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.TradeOrderResponseDTO;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import java.lang.reflect.*;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;

/** 从真正注册的命令、专用路由与 record 导出商业级 OpenAPI 3.0.3 契约（内置文档完备性与零过期门禁）；无网络调用。 */
public final class ApiSchemaExporter {
    static final Map<String, Object> definitions = new TreeMap<>();

    static Object schema(Type type) {
        return schema(type, null);
    }

    @SuppressWarnings("unchecked")
    private static Object schema(Type type, String publishedName) {
        if (type instanceof ParameterizedType p) {
            Type[] a = p.getActualTypeArguments();
            if (p.getRawType() == Map.class)
                return Map.of("type", "object", "additionalProperties", schema(a[1]));
            return Map.of("type", "array", "items", schema(a[0]), "uniqueItems", p.getRawType() == Set.class);
        }
        Class<?> c = (Class<?>) type;
        if (c == String.class)
            return Map.of("type", "string");
        if (c == boolean.class || c == Boolean.class)
            return Map.of("type", "boolean");
        if (c == int.class || c == Integer.class)
            return Map.of("type", "integer", "format", "int32");
        if (c == long.class || c == Long.class)
            return Map.of("type", "integer", "format", "int64");
        if (c == Instant.class)
            return Map.of("type", "string", "format", "date-time");
        if (c.isEnum()) {
            String enumName = c.getEnclosingClass() == null
                    ? c.getSimpleName()
                    : c.getEnclosingClass().getSimpleName() + c.getSimpleName();
            List<String> constants = Arrays.stream(c.getEnumConstants()).map(x -> ((Enum<?>) x).name()).toList();
            definitions.computeIfAbsent(enumName, ignored -> buildEnumSchema(enumName, constants));
            return Map.of("$ref", "#/components/schemas/" + enumName);
        }
        if (!c.isRecord())
            return Map.of("type", "object");
        String name = publishedName;
        if (name == null) {
            Class<?> owner = c.getEnclosingClass();
            if (owner == DedicatedRequests.class)
                name = "ApiRouter" + c.getSimpleName();
            else if (owner == ScalarRequests.class)
                name = "Commands" + c.getSimpleName();
            else
                name = owner == null ? c.getSimpleName() : owner.getSimpleName() + c.getSimpleName();
        }
        if (!definitions.containsKey(name)) {
            var schemaDoc = ApiDocumentationCatalog.schema(name);
            var props = new LinkedHashMap<String, Object>();
            var required = new ArrayList<String>();
            definitions.put(name, Map.of());
            for (var component : c.getRecordComponents()) {
                String fieldName = component.getName();
                var raw = (Map<String, Object>) schema(component.getGenericType());
                boolean optional = isOptional(name, fieldName);
                boolean nullable = optional || nullableResponse(name, fieldName);
                var prop = ApiDocumentationCatalog.attachDocAndNullability(
                        raw, ApiDocumentationCatalog.fieldDescription(name, fieldName), nullable);
                if (!optional)
                    required.add(fieldName);
                props.put(fieldName, prop);
            }
            var model = new LinkedHashMap<String, Object>();
            model.put("title", schemaDoc.title());
            model.put("description", schemaDoc.description());
            model.put("type", "object");
            model.put("additionalProperties", false);
            model.put("properties", props);
            if (!required.isEmpty())
                model.put("required", required);
            definitions.put(name, model);
        }
        return Map.of("$ref", "#/components/schemas/" + name);
    }

    private static Map<String, Object> buildEnumSchema(String enumName, List<String> constants) {
        var enumDoc = ApiDocumentationCatalog.enumDoc(enumName, constants);
        var apifoxItems = new ArrayList<Map<String, String>>();
        var sb = new StringBuilder(enumDoc.description()).append("\n\n可选枚举值：\n");
        for (var item : enumDoc.items()) {
            sb.append("- `").append(item.value()).append("`（").append(item.name()).append("）：")
                    .append(item.description()).append("\n");
            var entry = new LinkedHashMap<String, String>();
            entry.put("value", item.value());
            entry.put("name", item.name());
            entry.put("description", item.description());
            apifoxItems.add(entry);
        }
        var res = new LinkedHashMap<String, Object>();
        res.put("title", enumDoc.title());
        res.put("description", sb.toString().stripTrailing());
        res.put("type", "string");
        res.put("enum", constants);
        res.put("x-apifox-enum", apifoxItems);
        return res;
    }

    private static boolean nullableResponse(String model, String field) {
        return switch (model) {
            case "CommandResponsesAfterSalesCase" -> Set.of("returnCarrier", "returnTracking").contains(field);
            case "CommandResponsesListing" -> field.equals("publishedAt");
            case "CommandResponsesShipment" ->
                Set.of("pickupExpiresAt", "pickupLocation", "carrier", "trackingNo").contains(field);
            case "ReadResponsesInvoiceDocument" -> Set.of("amountCents", "verifiedAt").contains(field);
            case "ReadResponsesInvoice", "CommandResponsesInvoiceRequest" ->
                Set.of("issuedAt", "redFlushedAt").contains(field);
            case "CommandResponsesQuotation" -> Set.of("expiresAt", "orderId").contains(field);
            case "CommandResponsesPaymentOrder" -> Set.of("providerTradeNo", "paidAt", "voucherDeadlineAt",
                    "verificationDeadlineAt", "prepayRequestedAt").contains(field);
            case "CommandResponsesPaymentVoucher" -> Set.of("reviewedBy", "bankReference", "payerNote").contains(field);
            case "CommandResponsesRefundOrder" -> Set.of("providerRefundNo", "confirmedAt", "authorizedAt",
                    "providerRefundedAt", "afterSalesId", "authorizedBy").contains(field);
            case "CommandResponsesReconciliation" ->
                Set.of("periodStart", "periodEnd", "channel", "payeeRef").contains(field);
            case "CommandResponsesWechatShippingSync" -> Set.of("syncedAt", "nextAttemptAt").contains(field);
            case "ReadResponsesDispatchLine", "CommandResponsesWholesaleOffer", "CommandResponsesClearanceLot" ->
                field.equals("supplierCostCents");
            default -> false;
        };
    }

    static boolean isOptional(String schemaName, String field) {
        if (schemaName.equals("CommandsAfterSalesReview") && field.equals("returnDisposition"))
            return true;
        if (schemaName.equals("CommandsAfterSalesOpen") && Set.of("refundPool", "shipmentId").contains(field))
            return true;
        if (Set.of("manufactureYear", "quotationId", "ownershipDeclaration", "specs", "selected").contains(field))
            return true;
        return switch (schemaName) {
            case "CommandsRecordLegacyStocktake" -> field.equals("units") || field.equals("originalUnits");
            case "CommandsAttributeHistoricalRefund" ->
                Set.of("afterSalesId", "refundReceiptEvidenceId", "carrierEvidenceId").contains(field);
            case "CommandsMerchantReview" -> field.equals("sellerType");
            case "CommandsPickupPointCreate" -> field.equals("businessHours");
            case "CommandsPickupPointUpdate" -> field.equals("businessHours") || field.equals("enabled");
            case "CommandsCartItemMutation" -> Set.of("quantity", "delta", "selected").contains(field);
            case "FinanceOrderLineResponseDTO" -> field.equals("supplierCostCents");
            case "CommandsCartBatchChange" -> field.equals("expectedVersion");
            case "CommandsPreview" -> field.equals("pickupPointId") || field.equals("fromCart");
            case "CommandsShip" -> Set.of("pickupLocation", "carrierCode").contains(field);
            case "CommandsClearanceCreate", "CommandsClearanceRevise", "CommandsWholesaleCreate",
                    "CommandsWholesaleRevise" ->
                Set.of("fulfillmentMode", "supplierId", "supplierSkuCode", "supplierCostCents").contains(field);
            case "CommandsDispatchShip", "CommandsSupplierApiShip", "CommandsCorrectTracking" ->
                field.equals("carrierCode");
            case "CommandsSupplierCreate", "CommandsSupplierUpdate" ->
                Set.of("contactName", "contactPhone", "note").contains(field);
            case "Delivery" ->
                Set.of("address", "pickupPointId", "pickupPointName", "pickupPointPhone", "pickupPointHours")
                        .contains(field);
            case "CommandsInvoiceProfileSave" ->
                Set.of("profileId", "taxId", "email", "bankName", "bankAccount", "registerAddress", "registerPhone")
                        .contains(field);
            case "CommandsInvoiceRequestCreate" -> Set.of("profileId", "invoiceType", "buyerKind", "title", "taxId",
                    "email", "bankName", "bankAccount", "registerAddress", "registerPhone").contains(field);
            case "CommandsInvoiceMarkRedFlushed" ->
                Set.of("redFlushEvidenceId", "actualRedAmountCents").contains(field);
            case "CommandsWaybillIssue" -> Set.of("merchantId", "orderId", "supplierId", "dispatchId").contains(field);
            case "CommandsBankVerify" -> field.equals("receivedAt") || field.equals("note");
            case "CommandsBankClaim" -> field.equals("note");
            case "CommandsReturnInspect" -> field.equals("approved");
            case "CommandsRefundConfirm", "ApiRouterAbnormalRefundResolution" -> field.equals("refundedAt");
            case "CommandsStatementRow" ->
                Set.of("providerTradeNo", "entryType", "channel", "payeeRef", "providerRefundNo", "occurredAt")
                        .contains(field);
            case "CommandsReconcile" ->
                Set.of("periodStart", "periodEnd", "channel", "payeeRef").contains(field);
            case "ApiRouterReencryptPiiRequest" -> field.equals("batchLimit");
            default -> false;
        };
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> response(Object dataSchema) {
        Object documentedData = dataSchema;
        if (dataSchema instanceof Map<?, ?> dataMap && !dataMap.isEmpty()) {
            var enriched = ApiDocumentationCatalog.enrichSchemaProperties(
                    "InlineData", new LinkedHashMap<>((Map<String, Object>) dataMap));
            documentedData = ApiDocumentationCatalog.attachDocAndNullability(
                    enriched, ApiDocumentationCatalog.fieldDescription("InlineEnvelope", "data"), false);
        }
        var envelopeProps = new LinkedHashMap<String, Object>();
        envelopeProps.put("requestId", Map.of(
                "type", "string",
                "description", ApiDocumentationCatalog.fieldDescription("InlineEnvelope", "requestId")));
        envelopeProps.put("data", documentedData);

        var envelopeSchema = new LinkedHashMap<String, Object>();
        envelopeSchema.put("type", "object");
        envelopeSchema.put("additionalProperties", false);
        envelopeSchema.put("required", List.of("requestId", "data"));
        envelopeSchema.put("properties", envelopeProps);

        var res = new LinkedHashMap<String, Object>();
        res.put("200", Map.of(
                "description", "请求处理成功，`data` 返回当前接口声明的受控业务载荷",
                "content", Map.of("application/json", Map.of("schema", envelopeSchema))));
        res.put("default", Map.of(
                "description",
                "业务或鉴权拒绝响应（401 未认证 / 403 无权限或双人复核阻断 / 404 资源不存在或跨租户隔离 / 409 版本或幂等或库存冲突 / 422 参数或状态非法 / 429 触发限流 / 503 外部通道未启用）；通过 `code` 与 `requestId` 定位",
                "content",
                Map.of("application/json", Map.of("schema", ApiDocumentationCatalog.errorEnvelopeSchema()))));
        return res;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> commandResponse(Object dataSchema) {
        Object documentedData = dataSchema;
        if (dataSchema instanceof Map<?, ?> dataMap && !dataMap.isEmpty()) {
            var enriched = ApiDocumentationCatalog.enrichSchemaProperties(
                    "InlineData", new LinkedHashMap<>((Map<String, Object>) dataMap));
            documentedData = ApiDocumentationCatalog.attachDocAndNullability(
                    enriched, ApiDocumentationCatalog.fieldDescription("InlineEnvelope", "data"), false);
        }
        var envelopeProps = new LinkedHashMap<String, Object>();
        envelopeProps.put("requestId", Map.of(
                "type", "string",
                "description", ApiDocumentationCatalog.fieldDescription("InlineEnvelope", "requestId")));
        envelopeProps.put("txOutcome", Map.of(
                "type", "string",
                "enum", List.of("COMMITTED", "REJECTED", "UNKNOWN"),
                "description", ApiDocumentationCatalog.fieldDescription("InlineEnvelope", "txOutcome")));
        envelopeProps.put("replayed", Map.of(
                "type", "boolean",
                "description", ApiDocumentationCatalog.fieldDescription("InlineEnvelope", "replayed")));
        envelopeProps.put("data", documentedData);

        var envelopeSchema = new LinkedHashMap<String, Object>();
        envelopeSchema.put("type", "object");
        envelopeSchema.put("additionalProperties", false);
        envelopeSchema.put("required", List.of("requestId", "txOutcome", "replayed", "data"));
        envelopeSchema.put("properties", envelopeProps);

        var res = new LinkedHashMap<String, Object>();
        res.put("200", Map.of(
                "description", "写命令提交或幂等重放成功，服务端返回权威 `txOutcome=COMMITTED` 与受控业务载荷 `data`",
                "content", Map.of("application/json", Map.of("schema", envelopeSchema))));
        res.put("default", Map.of(
                "description",
                "写命令被拒收或状态待核实（401/403/404/409/422/429/503/500）；通过 `code`、`requestId` 与服务端权威 `txOutcome`（REJECTED|UNKNOWN）决策恢复",
                "content",
                Map.of("application/json", Map.of("schema", ApiDocumentationCatalog.commandErrorEnvelopeSchema()))));
        return res;
    }

    static Map<String, Object> param(String name, String in, boolean required, Map<String, Object> paramSchema) {
        return param(null, name, in, required, paramSchema);
    }

    static Map<String, Object> param(String path, String name, String in, boolean required,
            Map<String, Object> paramSchema) {
        var doc = ApiDocumentationCatalog.parameter(path, in, name);
        var m = new LinkedHashMap<String, Object>();
        m.put("name", name);
        m.put("in", in);
        m.put("required", required);
        m.put("description", doc.description());
        m.put("schema", paramSchema);
        if (doc.example() != null) {
            m.put("example", doc.example());
        }
        return m;
    }
    static Map<String, Object> operation(Object input, boolean idem) {
        var op = new LinkedHashMap<String, Object>();
        op.put("responses", response(Map.of()));
        if (input != null) {
            var media = new LinkedHashMap<String, Object>();
            media.put("schema", input);
            op.put("requestBody", Map.of("required", true, "content", Map.of("application/json", media)));
        }
        if (idem) {
            op.put("parameters", List.of(param(
                    "Idempotency-Key", "header", true, Map.of("type", "string", "minLength", 1, "maxLength", 100))));
        }
        return op;
    }

    private static Object responseModel(Class<?> type) {
        CommandContractVerification.verifyType(type);
        return schema(type);
    }

    @SuppressWarnings("unchecked")
    private static Object readSchema(boolean page) {
        var reads = new com.yifulu.market.trigger.ReadContracts(new RecordJsonCodec());
        var models = new LinkedHashSet<Object>();
        for (var view : com.yifulu.market.cases.ReadView.values()) {
            for (boolean buyer : List.of(true, false)) {
                var plain = reads.resource(view, buyer).schema(ApiSchemaExporter::responseModel);
                models.add(plain);
                if (page) {
                    var enriched = reads.row(view, buyer, true).schema(ApiSchemaExporter::responseModel);
                    if (!plain.equals(enriched)) {
                        String name = "Enriched" + view.name() + (buyer ? "Buyer" : "Staff");
                        var schemaDoc = ApiDocumentationCatalog.schema(name);
                        var enrichedMap = ApiDocumentationCatalog.enrichSchemaProperties(
                                name, new LinkedHashMap<>((Map<String, Object>) enriched));
                        var full = new LinkedHashMap<String, Object>();
                        full.put("title", schemaDoc.title());
                        full.put("description", schemaDoc.description());
                        full.putAll(enrichedMap);
                        definitions.put(name, full);
                        models.add(Map.of("$ref", "#/components/schemas/" + name));
                    }
                }
            }
        }
        var row = Map.of("anyOf", List.copyOf(models));
        return page
                ? Map.of("type", "object", "required", List.of("items", "nextCursor"),
                        "additionalProperties", false, "properties",
                        Map.of("items", Map.of("type", "array", "items", row),
                                "nextCursor", Map.of("type", "string", "nullable", true)))
                : row;
    }

    @SuppressWarnings("unchecked")
    private static void applyOperationDocs(Map<String, Object> paths) {
        var exportedOpKeys = new LinkedHashSet<String>();
        paths.forEach((path, methodsObj) -> {
            var methods = (Map<String, Object>) methodsObj;
            methods.forEach((method, opObj) -> {
                var op = (Map<String, Object>) opObj;
                exportedOpKeys.add(ApiDocumentationCatalog.opKey(method, path));
                var doc = ApiDocumentationCatalog.operation(method, path);
                String access = (String) op.get("x-access");
                String topTag = ApiDocumentationCatalog.folderRoot(doc.folder());
                op.put("operationId", doc.operationId());
                op.put("summary", doc.summary());
                op.put("description", ApiDocumentationCatalog.formatOperationDescription(doc, access));
                op.put("tags", List.of(topTag));
                op.put("x-apifox-folder", doc.folder());

                if (doc.requestExample() != null && op.get("requestBody") instanceof Map<?, ?> rb) {
                    var rbCopy = new LinkedHashMap<String, Object>((Map<String, Object>) rb);
                    var contentCopy = new LinkedHashMap<String, Object>((Map<String, Object>) rbCopy.get("content"));
                    if (contentCopy.get("application/json") instanceof Map<?, ?> jsonMedia) {
                        var mediaCopy = new LinkedHashMap<String, Object>((Map<String, Object>) jsonMedia);
                        mediaCopy.put("example", doc.requestExample());
                        contentCopy.put("application/json", mediaCopy);
                        rbCopy.put("content", contentCopy);
                        op.put("requestBody", rbCopy);
                    }
                }
                if (doc.responseExample() != null && op.get("responses") instanceof Map<?, ?> resps) {
                    var respsCopy = new LinkedHashMap<String, Object>((Map<String, Object>) resps);
                    if (respsCopy.get("200") instanceof Map<?, ?> r200) {
                        var r200Copy = new LinkedHashMap<String, Object>((Map<String, Object>) r200);
                        if (r200Copy.get("content") instanceof Map<?, ?> rContent
                                && rContent.get("application/json") instanceof Map<?, ?> jsonMedia) {
                            var contentCopy = new LinkedHashMap<String, Object>((Map<String, Object>) rContent);
                            var mediaCopy = new LinkedHashMap<String, Object>((Map<String, Object>) jsonMedia);
                            var envEx = new LinkedHashMap<String, Object>();
                            envEx.put("requestId", "req_20261130_example");
                            if (mediaCopy.get("schema") instanceof Map<?, ?> envSchema
                                    && envSchema.get("properties") instanceof Map<?, ?> envProps
                                    && envProps.containsKey("txOutcome")) {
                                envEx.put("txOutcome", "COMMITTED");
                                envEx.put("replayed", false);
                            }
                            envEx.put("data", doc.responseExample());
                            mediaCopy.put("example", envEx);
                            contentCopy.put("application/json", mediaCopy);
                            r200Copy.put("content", contentCopy);
                            respsCopy.put("200", r200Copy);
                            op.put("responses", respsCopy);
                        }
                    }
                }
            });
        });

        var exportedObjects = new LinkedHashSet<String>();
        var exportedEnums = new LinkedHashSet<String>();
        var exportedFields = new LinkedHashMap<String, Set<String>>();
        definitions.forEach((name, defObj) -> {
            var def = (Map<String, Object>) defObj;
            if (def.containsKey("enum")) {
                exportedEnums.add(name);
            } else {
                exportedObjects.add(name);
                var props = (Map<String, Object>) def.getOrDefault("properties", Map.of());
                exportedFields.put(name, Set.copyOf(props.keySet()));
            }
        });
        ApiDocumentationCatalog.validateCompletenessAndNoStaleEntries(
                exportedOpKeys, exportedObjects, exportedEnums, exportedFields);
    }

    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        definitions.clear();
        Path out = Path.of(args.length == 0 ? "docs/api/openapi.json" : args[0]);
        var paths = new TreeMap<String, Object>();
        var commands = new TreeMap<String, Object>();
        try (var f = new CoreVerification.Fixture()) {
            f.commands.commands().forEach(spec -> {
                String name = spec.name();
                var type = spec.publishedType();
                var input = schema(type, "Commands" + spec.publishedName());
                var op = operation(input, true);
                var variants = spec.responseTypes().stream().map(ApiSchemaExporter::responseModel).toList();
                op.put("responses",
                        commandResponse(variants.size() == 1 ? variants.get(0) : Map.of("oneOf", variants)));
                op.put("x-access", spec.access());
                op.put("operationId", name.replace('.', '_'));
                paths.put("/api/commands/" + name, new LinkedHashMap<>(Map.of("post", op)));
                commands.put(name, Map.of("javaType", "com.yifulu.market.cases.Commands$" + spec.publishedName(),
                        "schema", input));
            });
            for (String action : List.of("register", "login", "wechat")) {
                var op = operation(
                        schema(action.equals("wechat")
                                ? DedicatedRequests.WechatCode.class
                                : DedicatedRequests.Credentials.class),
                        false);
                op.put("security", List.of());
                paths.put("/api/auth/" + action, new LinkedHashMap<>(Map.of("post", op)));
            }
            paths.put("/api/auth/logout", new LinkedHashMap<>(Map.of("post", operation(null, false))));
            for (String path : List.of("/api/health", "/api/categories", "/api/me", "/api/dashboard", "/api/cart",
                    "/api/catalog", "/api/query", "/api/command-receipts")) {
                var op = operation(null, false);
                if (path.equals("/api/query")) {
                    op.put("x-access", "ReadAccessPolicy.listScope by view and scope, with per-row visibility");
                    op.put("responses", response(readSchema(true)));
                }
                if (path.equals("/api/health") || path.equals("/api/categories") || path.equals("/api/catalog"))
                    op.put("security", List.of());
                if (path.equals("/api/categories") || path.equals("/api/dashboard") || path.equals("/api/catalog")
                        || path.equals("/api/query") || path.equals("/api/command-receipts")) {
                    var params = new ArrayList<Object>();
                    List<String> keys = path.endsWith("categories")
                            ? List.of("scene")
                            : path.endsWith("dashboard")
                                    ? List.of("scope", "merchantId", "window")
                                    : path.endsWith("catalog")
                                            ? List.of("scene", "category", "saleMode", "spuId", "q", "merchantId",
                                                    "cursor")
                                            : path.endsWith("command-receipts")
                                                    ? List.of("command", "key", "quoteId")
                                                    : List.of("view", "scope", "merchantId", "supplierId", "cursor",
                                                            "state", "orderId", "enrich");
                    for (String q : keys)
                        params.add(param(path, q, "query",
                                path.endsWith("command-receipts") && !q.equals("quoteId"),
                                Map.of("type", "string")));
                    op.put("parameters", params);
                }
                paths.put(path, new LinkedHashMap<>(Map.of("get", op)));
            }
            for (String path : List.of("/api/catalog/{listingId}", "/api/shops/{merchantId}",
                    "/api/shops/{merchantId}/logo",
                    "/api/resources/{view}/{id}", "/api/evidence/{id}", "/api/pickup-code/{shipmentId}",
                    "/api/orders/{orderId}/aftersales-pools",
                    "/api/shipments/{shipmentId}/tracking", "/api/media/{listingId}/{evidenceId}",
                    "/api/order-media/{orderId}/{evidenceId}")) {
                var op = operation(null, false);
                var params = new ArrayList<Object>();
                for (var part : path.split("/"))
                    if (part.startsWith("{"))
                        params.add(param(part.substring(1, part.length() - 1), "path", true, Map.of("type", "string")));
                op.put("parameters", params);
                if (path.startsWith("/api/media/") || path.startsWith("/api/catalog/")
                        || path.startsWith("/api/shops/"))
                    op.put("security", List.of());
                switch (path) {
                    case "/api/resources/{view}/{id}" -> op.put("x-access",
                            "ReadAccessPolicy.authorizeResource by view, resource ownership, tenant and permissions");
                    case "/api/evidence/{id}" ->
                        op.put("x-access", "evidence purpose, ownership or authorized associated resource");
                    case "/api/media/{listingId}/{evidenceId}" ->
                        op.put("x-access", "public catalog eligibility and image referenced by listing");
                    case "/api/shops/{merchantId}/logo" ->
                        op.put("x-access",
                                "public active shop eligibility and product-purpose logoRef referenced by storefront");
                    case "/api/order-media/{orderId}/{evidenceId}" -> op.put("x-access",
                            "order owner, merchant.order.read, merchant.order.ship, merchant.pickup.verify, merchant.aftersales.read or merchant.aftersales.review or platform.order.read/aftersales.decide; image linked by order snapshot");
                }
                if (path.startsWith("/api/resources/"))
                    op.put("responses", response(readSchema(false)));
                if (path.startsWith("/api/evidence/"))
                    op.put("responses",
                            Map.of("200", Map.of("description", "授权文件二进制流（JPEG/PNG/电子发票PDF），非 JSON envelope", "content",
                                    Map.of("image/jpeg", Map.of("schema", Map.of("type", "string", "format", "binary")),
                                            "image/png", Map.of("schema", Map.of("type", "string", "format", "binary")),
                                            "application/pdf",
                                            Map.of("schema", Map.of("type", "string", "format", "binary")))),
                                    "default", Map.of("description", "未认证（401）、无权限（403）或资源不存在/跨租户隔离（404）",
                                            "content", Map.of("application/json",
                                                    Map.of("schema", ApiDocumentationCatalog.errorEnvelopeSchema())))));
                else if (path.startsWith("/api/media/") || path.startsWith("/api/order-media/")
                        || path.endsWith("/logo"))
                    op.put("responses",
                            Map.of("200", Map.of("description", "授权商品或店铺图片二进制流（JPEG/PNG），非 JSON envelope", "content",
                                    Map.of("image/jpeg", Map.of("schema", Map.of("type", "string", "format", "binary")),
                                            "image/png",
                                            Map.of("schema", Map.of("type", "string", "format", "binary")))),
                                    "default", Map.of("description", "挂牌/店铺未公开或无访问权限返回 401/404",
                                            "content", Map.of("application/json",
                                                    Map.of("schema", ApiDocumentationCatalog.errorEnvelopeSchema())))));
                paths.put(path, new LinkedHashMap<>(Map.of("get", op)));
            }
            for (String action : List.of("prepay", "query", "close", "refund")) {
                var op = operation(schema(action.equals("refund")
                        ? DedicatedRequests.RefundReference.class
                        : DedicatedRequests.PaymentReference.class), false);
                if (action.equals("close"))
                    op.put("responses", response(Map.of("oneOf",
                            List.of(schema(TradeOrderResponseDTO.class), schema(FinanceOrderResponseDTO.class)))));
                paths.put("/api/wechat/" + action, new LinkedHashMap<>(Map.of("post", op)));
            }
            var abnormalResolve = operation(schema(DedicatedRequests.AbnormalRefundResolution.class), true);
            paths.put("/api/wechat/refund-abnormal-resolve", new LinkedHashMap<>(Map.of("post", abnormalResolve)));
            var simulated = operation(schema(DedicatedRequests.SimulatedPayment.class), false);
            paths.put("/api/wechat/simulator/pay", new LinkedHashMap<>(Map.of("post", simulated)));
            paths.put("/api/admin/run-jobs", new LinkedHashMap<>(Map.of("post", operation(null, false))));
            var piiStatusOp = operation(null, false);
            paths.put("/api/admin/pii-encryption-status", new LinkedHashMap<>(Map.of("get", piiStatusOp)));
            var reencryptPii = operation(schema(DedicatedRequests.ReencryptPiiRequest.class), false);
            reencryptPii.put("requestBody", Map.of("required", false, "content",
                    Map.of("application/json", Map.of("schema", schema(DedicatedRequests.ReencryptPiiRequest.class)))));
            reencryptPii.put("parameters", List.of(
                    param("batchLimit", "query", false, Map.of("type", "integer", "format", "int32"))));
            paths.put("/api/admin/reencrypt-pii", new LinkedHashMap<>(Map.of("post", reencryptPii)));
            var pickupLookup = operation(schema(ScalarRequests.PickupLookup.class), false);
            paths.put("/api/pickup-code/lookup", new LinkedHashMap<>(Map.of("post", pickupLookup)));
            var waybillIssue = operation(schema(ScalarRequests.WaybillIssue.class), false);
            waybillIssue.put("parameters", List.of(
                    param("Idempotency-Key", "header", false, Map.of("type", "string", "maxLength", 100))));
            paths.put("/api/waybills/issue", new LinkedHashMap<>(Map.of("post", waybillIssue)));
            var rotateKey = operation(null, false);
            rotateKey.put("parameters", List.of(param("supplierId", "path", true, Map.of("type", "string"))));
            paths.put("/api/suppliers/{supplierId}/api-key", new LinkedHashMap<>(Map.of("post", rotateKey)));
            var supApiShip = operation(schema(ScalarRequests.SupplierApiShip.class), false);
            supApiShip.put("security", List.of(Map.of("supplierIdHeader", List.of(), "supplierApiKey", List.of())));
            supApiShip.put("parameters", List.of(
                    param("X-Supplier-Id", "header", true, Map.of("type", "string")),
                    param("X-Supplier-Key", "header", true, Map.of("type", "string"))));
            paths.put("/api/supplier-api/shipments", new LinkedHashMap<>(Map.of("post", supApiShip)));
            var supRecon = operation(null, false);
            var reconParams = new ArrayList<Object>();
            for (String q : List.of("merchantId", "supplierId", "from", "to", "format"))
                reconParams.add(param(q, "query", false, Map.of("type", "string")));
            supRecon.put("parameters", reconParams);
            paths.put("/api/reports/supplier-reconciliation", new LinkedHashMap<>(Map.of("get", supRecon)));
            var notification = operation(
                    Map.of("type", "object", "description", "微信支付 APIv3 原始加密通知报文（服务端原样读取字节流验签后解密 resource）。"), false);
            notification.put("security", List.of());
            notification.put("x-access", "configured payment account and verified WeChat notification");
            var headers = new ArrayList<Object>();
            headers.add(param("accountKey", "path", true, Map.of("type", "string")));
            for (String h : List.of("Wechatpay-Serial", "Wechatpay-Signature", "Wechatpay-Timestamp",
                    "Wechatpay-Nonce"))
                headers.add(param(h, "header", true, Map.of("type", "string")));
            notification.put("parameters", headers);
            notification.put("responses", Map.of("204", Map.of("description", "平台证书验签及业务幂等处理成功，无响应体"), "default",
                    Map.of("description", "签名不可信、商户不匹配或临时处理失败；微信支付服务器按官方退避策略重投",
                            "content", Map.of("application/json",
                                    Map.of("schema", ApiDocumentationCatalog.errorEnvelopeSchema())))));
            paths.put("/api/wechat/notify/{accountKey}", new LinkedHashMap<>(Map.of("post", notification)));
        }
        for (var endpoint : com.yifulu.market.trigger.SpecialContract.values()) {
            var methods = (Map<String, Object>) paths.get(endpoint.path);
            var op = (Map<String, Object>) methods.get(endpoint.method.toLowerCase(Locale.ROOT));
            op.put("x-access", endpoint.access);
            Object data = endpoint.response.schema(ApiSchemaExporter::responseModel);
            if (endpoint == com.yifulu.market.trigger.SpecialContract.CLOSE) {
                continue;
            }
            var responses = new LinkedHashMap<>(
                    endpoint == com.yifulu.market.trigger.SpecialContract.WAYBILL
                            || endpoint == com.yifulu.market.trigger.SpecialContract.ABNORMAL
                                    ? commandResponse(data)
                                    : response(data));
            if (endpoint == com.yifulu.market.trigger.SpecialContract.HEALTH)
                responses.put("503", responses.get("200"));
            if (endpoint == com.yifulu.market.trigger.SpecialContract.REPORT) {
                var success = new LinkedHashMap<>((Map<String, Object>) responses.get("200"));
                var content = new LinkedHashMap<>((Map<String, Object>) success.get("content"));
                content.put("text/csv", Map.of("schema", Map.of(
                        "type", "string", "description", "带 UTF-8 BOM 且经过防公式注入转义的供应商代发对账单 CSV 文本")));
                success.put("content", content);
                responses.put("200", success);
            }
            op.put("responses", responses);
        }

        applyOperationDocs(paths);
        Map<String, Object> orderedPaths = orderPathsByBusinessDomain(paths);

        orderedPaths.forEach((path, methods) -> ((Map<?, ?>) methods).forEach((method, operation) -> {
            var op = (Map<?, ?>) operation;
            if (!(op.get("x-access") instanceof String access) || access.isBlank())
                throw new IllegalStateException("Missing access contract for " + method + " " + path);
            var responses = (Map<?, ?>) op.get("responses");
            if (responses.containsKey("204"))
                return;
            var success = (Map<?, ?>) responses.get("200");
            var content = (Map<?, ?>) success.get("content");
            if (content.containsKey("application/json")) {
                var media = (Map<?, ?>) content.get("application/json");
                var envelope = (Map<?, ?>) media.get("schema");
                var props = (Map<?, ?>) envelope.get("properties");
                if (!(props.get("data") instanceof Map<?, ?> data) || data.isEmpty())
                    throw new IllegalStateException("Missing success contract for " + method + " " + path);
            }
        }));

        var info = new LinkedHashMap<String, Object>();
        info.put("title", "易富路 B2B 企业清仓与批发交易平台 API");
        info.put("version", "2.1.0-candidate");
        info.put("description",
                "由 `ApiSchemaExporter` + `ApiDocumentationCatalog` 从真实注册命令、专用路由与 DTO/Record 自动生成的商业级 OpenAPI 3.0.3 契约（可直接导入或通过 GitHub 自动同步至 Apifox）。\n"
                        + "- **金额单位**：统一为人民币整数分（`*Cents`）。\n"
                        + "- **数量单位**：统一为整数销售单位（件/批/箱）。\n"
                        + "- **写操作幂等**：所有 `/api/commands/*` 均强制校验 `Idempotency-Key` 请求头。\n"
                        + "- **验收边界**：本契约代表真实服务端路由与数据模型，不代表微信实付或外部物流网关生产验收已签收。");

        var doc = new OrderedObject();
        doc.put("openapi", "3.0.3");
        doc.put("info", info);
        doc.put("servers",
                List.of(Map.of("url", "http://127.0.0.1:8080", "description", "本地开发与验收宿主；生产环境请替换为受控 HTTPS 网关域名")));
        doc.put("security", List.of(Map.of("bearerAuth", List.of())));
        doc.put("tags", ApiDocumentationCatalog.openApiTags());
        doc.put("paths", orderedPaths);
        var securitySchemes = new LinkedHashMap<String, Object>();
        securitySchemes.put("bearerAuth", Map.of(
                "type", "http",
                "scheme", "bearer",
                "description",
                "登录后获取的会话令牌：`Authorization: Bearer <token>`；操作人身份严格由服务端会话解析，绝不采信请求体中的用户或租户伪造字段。"));
        securitySchemes.put("supplierIdHeader", Map.of(
                "type", "apiKey",
                "in", "header",
                "name", "X-Supplier-Id",
                "description", "供应商开放接口调用方标识，需与 `X-Supplier-Key` 所属合作供应商一致。"));
        securitySchemes.put("supplierApiKey", Map.of(
                "type", "apiKey",
                "in", "header",
                "name", "X-Supplier-Key",
                "description", "供应商开放接口 API 密钥，经服务端哈希校验后仅授予该供应商的代发发货作用域。"));
        doc.put("components", Map.of(
                "schemas", definitions,
                "securitySchemes", securitySchemes));

        Files.createDirectories(out.toAbsolutePath().getParent());
        var json = new RecordJsonCodec();
        Files.writeString(out, encodeOrderedJson(doc, json));
        Files.writeString(out.resolveSibling("command-registry.json"), json.encode(commands));
        System.out.println("OpenAPI generated: " + commands.size() + " commands, " + orderedPaths.size() + " paths, "
                + definitions.size() + " schemas");
    }

    private static final class OrderedObject extends LinkedHashMap<String, Object> {
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> orderPathsByBusinessDomain(Map<String, Object> paths) {
        record PathRank(String path, int folderOrder, int opOrder, Map<String, Object> methods) {}
        var ranked = new ArrayList<PathRank>(paths.size());
        for (var entry : paths.entrySet()) {
            String path = entry.getKey();
            var methods = (Map<String, Object>) entry.getValue();
            var orderedMethods = new OrderedObject();
            var methodEntries = new ArrayList<>(methods.entrySet());
            methodEntries.sort(Comparator
                    .comparingInt(
                            (Map.Entry<String, Object> e) -> ApiDocumentationCatalog.operationOrder(e.getKey(), path))
                    .thenComparing(Map.Entry::getKey));
            int minFolderOrder = Integer.MAX_VALUE;
            int minOpOrder = Integer.MAX_VALUE;
            for (var m : methodEntries) {
                orderedMethods.put(m.getKey(), m.getValue());
                var opMap = (Map<?, ?>) m.getValue();
                String folder = opMap.get("x-apifox-folder") instanceof String s ? s : "";
                minFolderOrder = Math.min(minFolderOrder, ApiDocumentationCatalog.folderOrder(folder));
                minOpOrder = Math.min(minOpOrder, ApiDocumentationCatalog.operationOrder(m.getKey(), path));
            }
            ranked.add(new PathRank(path, minFolderOrder, minOpOrder, orderedMethods));
        }
        ranked.sort(Comparator.comparingInt(PathRank::folderOrder)
                .thenComparingInt(PathRank::opOrder)
                .thenComparing(PathRank::path));
        var orderedPaths = new OrderedObject();
        for (var item : ranked) {
            orderedPaths.put(item.path(), item.methods());
        }
        return orderedPaths;
    }

    private static String encodeOrderedJson(Object value, RecordJsonCodec scalarEncoder) {
        var out = new StringBuilder();
        writeOrderedJson(value, out, scalarEncoder, 0);
        return out.toString();
    }

    private static void writeOrderedJson(Object value, StringBuilder out, RecordJsonCodec scalarEncoder, int depth) {
        if (depth > 64) {
            throw new IllegalStateException("JSON nesting exceeds depth 64");
        }
        if (value instanceof OrderedObject ordered) {
            out.append('{');
            boolean first = true;
            for (var e : ordered.entrySet()) {
                if (!first) {
                    out.append(',');
                }
                first = false;
                out.append(scalarEncoder.encode(e.getKey()));
                out.append(':');
                writeOrderedJson(e.getValue(), out, scalarEncoder, depth + 1);
            }
            out.append('}');
            return;
        }
        if (value instanceof Map<?, ?> map) {
            out.append('{');
            boolean first = true;
            var sorted = new TreeMap<String, Object>();
            map.forEach((k, v) -> {
                if (!(k instanceof String key)) {
                    throw new IllegalStateException("Non-string JSON map key: " + k);
                }
                sorted.put(key, v);
            });
            for (var e : sorted.entrySet()) {
                if (!first) {
                    out.append(',');
                }
                first = false;
                out.append(scalarEncoder.encode(e.getKey()));
                out.append(':');
                writeOrderedJson(e.getValue(), out, scalarEncoder, depth + 1);
            }
            out.append('}');
            return;
        }
        if (value instanceof Iterable<?> values) {
            out.append('[');
            boolean first = true;
            var list = new ArrayList<Object>();
            values.forEach(list::add);
            if (value instanceof Set<?>) {
                list.sort(Comparator.comparing(item -> encodeOrderedJson(item, scalarEncoder)));
            }
            for (Object item : list) {
                if (!first) {
                    out.append(',');
                }
                first = false;
                writeOrderedJson(item, out, scalarEncoder, depth + 1);
            }
            out.append(']');
            return;
        }
        out.append(scalarEncoder.encode(value));
    }
}
