package com.yifulu.market.verification;
import com.yifulu.market.api.dto.DedicatedRequests;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.CheckoutPreviewResponseDTO;
import com.yifulu.market.api.dto.TradeOrderResponseDTO;
import com.yifulu.market.api.dto.FinanceOrderResponseDTO;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import java.lang.reflect.*;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
/** 从真正注册的命令与 record 导出契约；无网络调用。不是 Spring 启动验证。 */
public final class ApiSchemaExporter {
    static final Map<String, Object> definitions = new TreeMap<>();
    static Object schema(Type type) {
        return schema(type, null);
    }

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
            definitions.computeIfAbsent(enumName, ignored -> Map.of("type", "string", "enum",
                    Arrays.stream(c.getEnumConstants()).map(x -> ((Enum<?>) x).name()).toList()));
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
            var props = new LinkedHashMap<String, Object>();
            var required = new ArrayList<String>();
            definitions.put(name, Map.of());
            for (var component : c.getRecordComponents()) {
                Object v = schema(component.getGenericType());
                boolean optional = isOptional(name, component.getName());
                if (optional || nullableResponse(name, component.getName())) {
                    var nullable = new LinkedHashMap<String, Object>();
                    nullable.putAll((Map<String, Object>) v);
                    nullable.put("nullable", true);
                    v = nullable;
                }
                if (!optional)
                    required.add(component.getName());
                props.put(component.getName(), v);
            }
            definitions.put(name,
                    Map.of("type", "object", "additionalProperties", false, "properties", props, "required", required));
        }
        return Map.of("$ref", "#/components/schemas/" + name);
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
    static Map<String, Object> response(Object dataSchema) {
        return Map
                .of("200",
                        Map.of("description", "成功，data 使用当前操作的响应契约", "content",
                                Map.of("application/json", Map.of("schema",
                                        Map.of("type", "object", "required", List.of("requestId", "data"), "properties",
                                                Map.of("requestId", Map.of("type", "string"), "data", dataSchema))))),
                        "default", Map.of("description", "错误：401/403/404/409/422/429/503/500；查看code和requestId"));
    }

    static Map<String, Object> commandResponse(Object dataSchema) {
        var props = new LinkedHashMap<String, Object>();
        props.put("requestId", Map.of("type", "string"));
        props.put("txOutcome", Map.of("type", "string", "enum", List.of("COMMITTED", "REJECTED", "UNKNOWN")));
        props.put("replayed", Map.of("type", "boolean"));
        props.put("data", dataSchema);
        return Map.of(
                "200",
                Map.of("description", "写命令提交或幂等重放成功，txOutcome=COMMITTED", "content",
                        Map.of("application/json", Map.of("schema",
                                Map.of("type", "object", "required",
                                        List.of("requestId", "txOutcome", "replayed", "data"),
                                        "properties", props)))),
                "default",
                Map.of("description", "写命令失败；查看code、requestId与服务端权威txOutcome(REJECTED|UNKNOWN)"));
    }
    static Map<String, Object> operation(Object input, boolean idem) {
        var op = new LinkedHashMap<String, Object>();
        op.put("responses", response(Map.of()));
        if (input != null)
            op.put("requestBody",
                    Map.of("required", true, "content", Map.of("application/json", Map.of("schema", input))));
        if (idem)
            op.put("parameters", List.of(Map.of("name", "Idempotency-Key", "in", "header", "required", true, "schema",
                    Map.of("type", "string", "minLength", 1, "maxLength", 100))));
        return op;
    }
    private static Object responseModel(Class<?> type) {
        CommandContractVerification.verifyType(type);
        return schema(type);
    }

    private static Object readSchema(boolean page) {
        var reads = new com.yifulu.market.trigger.ReadContracts(new RecordJsonCodec());
        var models = new LinkedHashSet<Object>();
        for (var view : com.yifulu.market.cases.ReadView.values()) {
            for (boolean buyer : List.of(true, false)) {
                var plain = reads.resource(view, buyer)
                        .schema(ApiSchemaExporter::responseModel);
                models.add(plain);
                if (page) {
                    var enriched = reads.row(view, buyer, true)
                            .schema(ApiSchemaExporter::responseModel);
                    if (!plain.equals(enriched)) {
                        String name = "Enriched" + view.name() + (buyer ? "Buyer" : "Staff");
                        definitions.put(name, enriched);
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

    public static void main(String[] args) throws Exception {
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
                op.put("responses", commandResponse(variants.size() == 1 ? variants.get(0) : Map.of("oneOf", variants)));
                op.put("x-access", spec.access());
                op.put("operationId", name.replace('.', '_'));
                op.put("summary", name);
                op.put("tags", List.of(name.substring(0, name.indexOf('.'))));
                paths.put("/api/commands/" + name, Map.of("post", op));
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
                paths.put("/api/auth/" + action, Map.of("post", op));
            }
            paths.put("/api/auth/logout", Map.of("post", operation(null, false)));
            for (String path : List.of("/api/health", "/api/categories", "/api/me", "/api/dashboard", "/api/cart",
                    "/api/catalog", "/api/query")) {
                var op = operation(null, false);
                if (path.equals("/api/query")) {
                    op.put("x-access", "ReadAccessPolicy.listScope by view and scope, with per-row visibility");
                    op.put("responses", response(readSchema(true)));
                }
                if (path.equals("/api/health") || path.equals("/api/categories") || path.equals("/api/catalog"))
                    op.put("security", List.of());
                if (path.equals("/api/categories") || path.equals("/api/dashboard") || path.equals("/api/catalog")
                        || path.equals("/api/query")) {
                    var params = new ArrayList<Object>();
                    List<String> keys = path.endsWith("categories")
                            ? List.of("scene")
                            : path.endsWith("dashboard")
                                    ? List.of("scope", "merchantId", "window")
                                    : path.endsWith("catalog")
                                            ? List.of("scene", "category", "saleMode", "spuId", "q", "merchantId",
                                                    "cursor")
                                            : List.of("view", "scope", "merchantId", "supplierId", "cursor", "state",
                                                    "orderId", "enrich");
                    for (String q : keys)
                        params.add(Map.of("name", q, "in", "query", "required", false, "schema",
                                Map.of("type", "string")));
                    op.put("parameters", params);
                }
                paths.put(path, Map.of("get", op));
            }
            for (String path : List.of("/api/catalog/{listingId}", "/api/shops/{merchantId}",
                    "/api/resources/{view}/{id}", "/api/evidence/{id}", "/api/pickup-code/{shipmentId}",
                    "/api/shipments/{shipmentId}/tracking", "/api/media/{listingId}/{evidenceId}",
                    "/api/order-media/{orderId}/{evidenceId}")) {
                var op = operation(null, false);
                var params = new ArrayList<Object>();
                for (var part : path.split("/"))
                    if (part.startsWith("{"))
                        params.add(Map.of("name", part.substring(1, part.length() - 1), "in", "path", "required", true,
                                "schema", Map.of("type", "string")));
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
                    case "/api/order-media/{orderId}/{evidenceId}" -> op.put("x-access",
                            "order owner, merchant.order.read, merchant.order.ship, merchant.pickup.verify, merchant.aftersales.read or merchant.aftersales.review or platform.order.read/aftersales.decide; image linked by order snapshot");
                }
                if (path.startsWith("/api/resources/"))
                    op.put("responses", response(readSchema(false)));
                if (path.startsWith("/api/evidence/"))
                    op.put("responses",
                            Map.of("200", Map.of("description", "授权文件二进制（JPEG/PNG/电子发票PDF），非JSON envelope", "content",
                                    Map.of("image/jpeg", Map.of("schema", Map.of("type", "string", "format", "binary")),
                                            "image/png", Map.of("schema", Map.of("type", "string", "format", "binary")),
                                            "application/pdf",
                                            Map.of("schema", Map.of("type", "string", "format", "binary"))))));
                else if (path.startsWith("/api/media/") || path.startsWith("/api/order-media/"))
                    op.put("responses",
                            Map.of("200", Map.of("description", "授权图片二进制，JPEG/PNG，非JSON envelope", "content",
                                    Map.of("image/jpeg", Map.of("schema", Map.of("type", "string", "format", "binary")),
                                            "image/png",
                                            Map.of("schema", Map.of("type", "string", "format", "binary"))))));
                paths.put(path, Map.of("get", op));
            }
            for (String action : List.of("prepay", "query", "close", "refund")) {
                var op = operation(schema(action.equals("refund")
                        ? DedicatedRequests.RefundReference.class
                        : DedicatedRequests.PaymentReference.class), false);
                if (action.equals("close"))
                    op.put("responses", response(Map.of("oneOf",
                            List.of(schema(TradeOrderResponseDTO.class), schema(FinanceOrderResponseDTO.class)))));
                paths.put("/api/wechat/" + action, Map.of("post", op));
            }
            var abnormalResolve = operation(schema(DedicatedRequests.AbnormalRefundResolution.class), true);
            abnormalResolve.put("summary", "微信原路退款终态异常(ABNORMAL/CLOSED)经双人复核登记线下打款凭证收口");
            paths.put("/api/wechat/refund-abnormal-resolve", Map.of("post", abnormalResolve));
            var simulated = operation(schema(DedicatedRequests.SimulatedPayment.class), false);
            simulated.put("summary", "仅演示：模拟微信支付渠道结果(SUCCESS/CLOSED/FAIL)");
            simulated.put("description",
                    "仅在LIVE_MODE=false且WECHAT_PAY_SIMULATOR_ENABLED=true时存在，否则404。仅限订单买家本人；更新模拟渠道状态并经WechatPaymentCases查单与事实校验入账，绝不直接改写TradeOrder。模拟结果不是真实资金凭证。");
            paths.put("/api/wechat/simulator/pay", Map.of("post", simulated));
            paths.put("/api/admin/run-jobs", Map.of("post", operation(null, false)));
            var piiStatusOp = operation(null, false);
            piiStatusOp.put("summary", "查询敏感聚合快照信封加密与存量明文迁移状态（仅ADMIN）");
            paths.put("/api/admin/pii-encryption-status", Map.of("get", piiStatusOp));
            var reencryptPii = operation(schema(DedicatedRequests.ReencryptPiiRequest.class), false);
            reencryptPii.put("requestBody", Map.of("required", false, "content",
                    Map.of("application/json", Map.of("schema", schema(DedicatedRequests.ReencryptPiiRequest.class)))));
            reencryptPii.put("parameters", List.of(Map.of("name", "batchLimit", "in", "query", "required", false,
                    "schema", Map.of("type", "integer", "format", "int32"))));
            reencryptPii.put("summary", "按当前PII_ACTIVE_KEY_ID在线CAS批量重加密敏感聚合快照（仅ADMIN）");
            paths.put("/api/admin/reencrypt-pii", Map.of("post", reencryptPii));
            var pickupLookup = operation(schema(ScalarRequests.PickupLookup.class), false);
            pickupLookup.put("summary", "门店按8位提货码查询待核销自提包裹预览");
            paths.put("/api/pickup-code/lookup", Map.of("post", pickupLookup));
            var waybillIssue = operation(schema(ScalarRequests.WaybillIssue.class), false);
            waybillIssue.put("parameters", List.of(Map.of("name", "Idempotency-Key", "in", "header", "required", false,
                    "schema", Map.of("type", "string", "maxLength", 100), "description",
                    "同一发货批次重试沿用同键。旧客户端省略时按请求内容和同一发货方的累计已发件数去重")));
            waybillIssue.put("summary", "按订单或代发派单申请电子面单号与热敏打单载荷（未配置返回503；SIMULATOR仅限LIVE_MODE=false）");
            paths.put("/api/waybills/issue", Map.of("post", waybillIssue));
            var rotateKey = operation(null, false);
            rotateKey.put("parameters", List.of(
                    Map.of("name", "supplierId", "in", "path", "required", true, "schema", Map.of("type", "string"))));
            rotateKey.put("summary", "签发或轮换供应商回传 API 密钥（仅本次返回明文，不落库）");
            paths.put("/api/suppliers/{supplierId}/api-key", Map.of("post", rotateKey));
            var supApiShip = operation(schema(ScalarRequests.SupplierApiShip.class), false);
            supApiShip.put("security", List.of());
            supApiShip.put("summary", "供应商外部 ERP / 打单系统回调回传物流单号（按 externalShipmentNo 幂等）");
            supApiShip.put("parameters", List.of(
                    Map.of("name", "X-Supplier-Id", "in", "header", "required", true, "schema",
                            Map.of("type", "string")),
                    Map.of("name", "X-Supplier-Key", "in", "header", "required", true, "schema",
                            Map.of("type", "string"))));
            paths.put("/api/supplier-api/shipments", Map.of("post", supApiShip));
            var supRecon = operation(null, false);
            supRecon.put("summary", "按供应商导出代发订单对账明细（支持 json / csv）");
            var reconParams = new ArrayList<Object>();
            for (String q : List.of("merchantId", "supplierId", "from", "to", "format"))
                reconParams
                        .add(Map.of("name", q, "in", "query", "required", false, "schema", Map.of("type", "string")));
            supRecon.put("parameters", reconParams);
            paths.put("/api/reports/supplier-reconciliation", Map.of("get", supRecon));
            var notification = operation(
                    Map.of("type", "object", "description", "微信V3原始JSON，必须原样验证HTTP头签名后解密resource。"), false);
            notification.put("security", List.of());
            notification.put("x-access", "configured payment account and verified WeChat notification");
            var headers = new ArrayList<Object>();
            headers.add(
                    Map.of("name", "accountKey", "in", "path", "required", true, "schema", Map.of("type", "string")));
            for (String h : List.of("Wechatpay-Serial", "Wechatpay-Signature", "Wechatpay-Timestamp",
                    "Wechatpay-Nonce"))
                headers.add(Map.of("name", h, "in", "header", "required", true, "schema", Map.of("type", "string")));
            notification.put("parameters", headers);
            notification.put("responses", Map.of("204", Map.of("description", "验证及处理成功，无body"), "default",
                    Map.of("description", "不可信或处理失败；微信可按协议重试")));
            paths.put("/api/wechat/notify/{accountKey}", Map.of("post", notification));
        }
        for (var endpoint : com.yifulu.market.trigger.SpecialContract.values()) {
            var methods = (Map<?, ?>) paths.get(endpoint.path);
            var op = (Map<String, Object>) methods.get(endpoint.method.toLowerCase(Locale.ROOT));
            op.put("x-access", endpoint.access);
            Object data = endpoint.response.schema(ApiSchemaExporter::responseModel);
            if (endpoint == com.yifulu.market.trigger.SpecialContract.CLOSE) {
                // Preserve the published disjoint buyer/finance oneOf.
                continue;
            }
            var responses = new LinkedHashMap<>(response(data));
            if (endpoint == com.yifulu.market.trigger.SpecialContract.HEALTH)
                responses.put("503", responses.get("200"));
            if (endpoint == com.yifulu.market.trigger.SpecialContract.REPORT) {
                var success = new LinkedHashMap<>((Map<String, Object>) responses.get("200"));
                var content = new LinkedHashMap<>((Map<String, Object>) success.get("content"));
                content.put("text/csv", Map.of("schema", Map.of("type", "string")));
                success.put("content", content);
                responses.put("200", success);
            }
            op.put("responses", responses);
        }
        paths.forEach((path, methods) -> ((Map<?, ?>) methods).forEach((method, operation) -> {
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
        var doc = Map.of("openapi", "3.0.3", "info",
                Map.of("title", "易富路独立清仓/批发候选API", "version", "2.1.0-candidate", "description",
                        "生成自已注册命令和record；业务资格、状态机详见SDD。金额整数分，quantity销售单位。此文件不表示外部通道验收通过。"),
                "servers", List.of(Map.of("url", "http://127.0.0.1:8080", "description", "仅本地验收；部署换HTTPS")), "security",
                List.of(Map.of("bearerAuth", List.of())), "paths", paths, "components", Map.of("schemas", definitions,
                        "securitySchemes", Map.of("bearerAuth", Map.of("type", "http", "scheme", "bearer"))));
        Files.createDirectories(out.toAbsolutePath().getParent());
        var json = new RecordJsonCodec();
        Files.writeString(out, json.encode(doc));
        Files.writeString(out.resolveSibling("command-registry.json"), json.encode(commands));
        System.out.println("OpenAPI generated: " + commands.size() + " commands, " + paths.size() + " paths, "
                + definitions.size() + " schemas");
    }
}
