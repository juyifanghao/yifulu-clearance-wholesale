package com.yifulu.market.verification;

import com.yifulu.market.trigger.ApiRouter;
import java.util.*;

/**
 * API 契约与接口文档元数据的唯一权威来源（验证与导出层，零生产运行时开销）。
 *
 * <p>核心职责：
 * <ul>
 *   <li>维护全部 114 个 HTTP 接口的中文名称、稳定 operationId、Apifox 多级业务目录、鉴权作用域、幂等规则、业务约束、错误码与示例；</li>
 *   <li>维护全部 162 个公开 Schema（含枚举、请求模型、响应模型、聚合增强视图）的中文标题、模型说明、枚举业务语义及全量字段说明；</li>
 *   <li>在 {@link ApiSchemaExporter} 导出 {@code docs/api/openapi.json} 时执行双向强校验：新增路由/模型/字段/参数未补文档立即报错，
 *       已删除路由/模型遗留过期文档条目也立即报错。</li>
 * </ul>
 */
public final class ApiDocumentationCatalog {
    public static final String STANDARD_VERSION = "2026-11-30";

    public record OperationDoc(
            String operationId,
            String summary,
            String description,
            String folder,
            String authSummary,
            List<String> permissions,
            String idempotencyNote,
            List<String> constraints,
            List<String> errorCodes,
            String dataDescription,
            Map<String, Object> requestExample,
            Map<String, Object> responseExample) {}

    public record SchemaDoc(String title, String description, Map<String, String> fieldOverrides) {}

    public record EnumItemDoc(String value, String name, String description) {}

    public record EnumDoc(String title, String description, List<EnumItemDoc> items) {}

    public record ParamDoc(String description, Object example) {}

    public record ErrorDoc(int httpStatus, String meaning, String clientAdvice) {}

    public static final String F01 = "01 认证与账户管理";
    public static final String F02 = "02 企业与商户管理";
    public static final String F03 = "03 角色与权限管理";
    public static final String F04 = "04 商品与类目管理";
    public static final String F05 = "05 批发交易";
    public static final String F06 = "06 企业清仓";
    public static final String F07 = "07 库存管理";
    public static final String F08 = "08 购物车与结算";
    public static final String F09 = "09 订单管理";
    public static final String F10 = "10 支付与退款";
    public static final String F11 = "11 履约与物流";
    public static final String F12 = "12 售后与争议";
    public static final String F13 = "13 财务与发票";
    public static final String F14 = "14 供应商开放接口";
    public static final String F15 = "15 文件与凭证";
    public static final String F16 = "16 系统运维与安全";
    public static final String F17 = "17 通用查询与资源";

    public static final List<String> FOLDERS = List.of(
            F01, F02, F03, F04, F05, F06, F07, F08, F09, F10, F11, F12, F13, F14, F15, F16, F17);

    public static final Map<String, String> FOLDER_DESCRIPTIONS = buildFolderDescriptions();

    static final Map<String, OperationDoc> OPERATIONS = new LinkedHashMap<>();
    static final Map<String, SchemaDoc> SCHEMAS = new LinkedHashMap<>();
    static final Map<String, EnumDoc> ENUMS = new LinkedHashMap<>();
    static final Map<String, String> COMMON_FIELDS = new LinkedHashMap<>();
    static final Map<String, ParamDoc> PARAMETERS = new LinkedHashMap<>();
    static final Map<String, ErrorDoc> ERROR_CODES = new LinkedHashMap<>();

    static {
        registerErrorCodes();
        registerParameters();
        ApiOperationDocs.registerAll();
        ApiSchemaDocs.registerAll();
    }

    private ApiDocumentationCatalog() {
    }

    public static String opKey(String method, String path) {
        return method.toUpperCase(Locale.ROOT) + " " + path;
    }

    public static String folderRoot(String folder) {
        int slash = folder.indexOf('/');
        return slash < 0 ? folder : folder.substring(0, slash);
    }

    public static List<Map<String, Object>> openApiTags() {
        var tags = new ArrayList<Map<String, Object>>();
        for (String folder : FOLDERS) {
            var tag = new LinkedHashMap<String, Object>();
            tag.put("name", folder);
            tag.put("description", FOLDER_DESCRIPTIONS.get(folder));
            tags.add(tag);
        }
        return tags;
    }

    public static OperationDoc operation(String method, String path) {
        String key = opKey(method, path);
        OperationDoc doc = OPERATIONS.get(key);
        if (doc == null) {
            throw new IllegalStateException("缺少 API 接口文档元数据: " + key + "；请在 ApiOperationDocs 中补充");
        }
        return doc;
    }

    public static int operationOrder(String method, String path) {
        String key = opKey(method, path);
        int idx = 0;
        for (String existing : OPERATIONS.keySet()) {
            if (existing.equals(key)) {
                return idx;
            }
            idx++;
        }
        return Integer.MAX_VALUE;
    }

    public static int folderOrder(String folder) {
        String root = folderRoot(folder);
        int topIdx = FOLDERS.indexOf(root);
        if (topIdx < 0) {
            topIdx = FOLDERS.size();
        }
        var subOrder = new LinkedHashMap<String, Integer>();
        for (OperationDoc doc : OPERATIONS.values()) {
            if (folderRoot(doc.folder()).equals(root)) {
                subOrder.putIfAbsent(doc.folder(), subOrder.size());
            }
        }
        int subIdx = subOrder.getOrDefault(folder, subOrder.size());
        return topIdx * 1000 + subIdx;
    }

    public static SchemaDoc schema(String schemaName) {
        SchemaDoc doc = SCHEMAS.get(schemaName);
        if (doc == null) {
            throw new IllegalStateException("缺少数据模型文档元数据: " + schemaName + "；请在 ApiSchemaDocs 中补充");
        }
        return doc;
    }

    public static EnumDoc enumDoc(String enumName, List<String> actualConstants) {
        EnumDoc doc = ENUMS.get(enumName);
        if (doc == null) {
            throw new IllegalStateException("缺少枚举模型文档元数据: " + enumName + "；请在 ApiSchemaDocs 中补充");
        }
        List<String> documented = doc.items().stream().map(EnumItemDoc::value).toList();
        if (!documented.equals(actualConstants)) {
            throw new IllegalStateException(
                    "枚举文档与实际常量不一致 (" + enumName + "): documented=" + documented + ", actual=" + actualConstants);
        }
        return doc;
    }

    public static ParamDoc parameter(String location, String name) {
        return parameter(null, location, name);
    }

    public static ParamDoc parameter(String path, String location, String name) {
        if (path != null && !path.isBlank()) {
            ParamDoc scoped = PARAMETERS.get(path + ":" + location + ":" + name);
            if (scoped != null) {
                return scoped;
            }
        }
        String key = location + ":" + name;
        ParamDoc doc = PARAMETERS.get(key);
        if (doc == null) {
            throw new IllegalStateException(
                    "缺少请求参数文档元数据: " + key + "；请在 ApiDocumentationCatalog.registerParameters 中补充");
        }
        return doc;
    }

    public static String fieldDescription(String contextName, String fieldName) {
        SchemaDoc schemaDoc = SCHEMAS.get(contextName);
        if (schemaDoc != null) {
            String override = schemaDoc.fieldOverrides().get(fieldName);
            if (override != null) {
                return override;
            }
        }
        String common = COMMON_FIELDS.get(fieldName);
        if (common != null) {
            return common;
        }
        throw new IllegalStateException(
                "缺少模型字段中文说明: " + contextName + "." + fieldName + "；请在 ApiSchemaDocs 中补充专用覆盖或通用字段字典");
    }

    private static Map<String, Object> oas30NullSchema() {
        var nullBranch = new LinkedHashMap<String, Object>();
        nullBranch.put("type", "object");
        nullBranch.put("nullable", true);
        nullBranch.put("enum", Collections.singletonList(null));
        return nullBranch;
    }

    /**
     * 按 OpenAPI 3.0.3 规范附加字段说明与可空标记：
     * <ul>
     *   <li>禁止在 {@code $ref} 同级直接拼接 {@code description}/{@code nullable}；</li>
     *   <li>非空引用包装为 {@code allOf: [{ $ref: ... }]}；</li>
     *   <li>可空引用或无 {@code type} 的组合 Schema 包装为 {@code anyOf: [..., { type: object, nullable: true, enum: [null] }]}，
     *       避免在无 {@code type} 的 {@code allOf} 外层错误声明 {@code nullable: true}；</li>
     *   <li>内联含 {@code enum} 的可空标量同步将 {@code null} 加入 {@code enum} 列表。</li>
     * </ul>
     */
    public static Map<String, Object> attachDocAndNullability(
            Map<String, Object> baseSchema, String description, boolean nullable) {
        if (baseSchema.containsKey("$ref")) {
            Map<String, Object> pureRef = Map.of("$ref", baseSchema.get("$ref"));
            boolean effectiveNullable = nullable || Boolean.TRUE.equals(baseSchema.get("nullable"));
            if (effectiveNullable) {
                var wrapped = new LinkedHashMap<String, Object>();
                wrapped.put("anyOf", List.of(pureRef, oas30NullSchema()));
                if (description != null) {
                    wrapped.put("description", description);
                }
                return wrapped;
            }
            if (description == null) {
                return new LinkedHashMap<>(pureRef);
            }
            var wrapped = new LinkedHashMap<String, Object>();
            wrapped.put("allOf", List.of(pureRef));
            wrapped.put("description", description);
            return wrapped;
        }
        if (nullable) {
            if (baseSchema.containsKey("type")) {
                var copy = new LinkedHashMap<String, Object>(baseSchema);
                copy.put("nullable", true);
                if (copy.get("enum") instanceof List<?> enumValues && !enumValues.contains(null)) {
                    var withNull = new ArrayList<Object>(enumValues);
                    withNull.add(null);
                    copy.put("enum", Collections.unmodifiableList(withNull));
                }
                if (description != null) {
                    copy.putIfAbsent("description", description);
                }
                return copy;
            }
            var branch = new LinkedHashMap<String, Object>(baseSchema);
            branch.remove("nullable");
            var wrapped = new LinkedHashMap<String, Object>();
            if (branch.size() == 1 && branch.get("anyOf") instanceof List<?> existingAnyOf) {
                var merged = new ArrayList<Object>(existingAnyOf);
                merged.add(oas30NullSchema());
                wrapped.put("anyOf", Collections.unmodifiableList(merged));
            } else {
                wrapped.put("anyOf", List.of(branch, oas30NullSchema()));
            }
            if (description != null) {
                wrapped.put("description", description);
            }
            return wrapped;
        }
        var copy = new LinkedHashMap<String, Object>(baseSchema);
        if (description != null) {
            copy.putIfAbsent("description", description);
        }
        return copy;
    }

    /** 递归为对象 Schema（含组件模型、Enriched 视图及内联响应模型）注入字段级中文说明。 */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> enrichSchemaProperties(String contextName, Map<String, Object> rawSchema) {
        var copy = new LinkedHashMap<String, Object>(rawSchema);
        Object propsObj = copy.get("properties");
        if (propsObj instanceof Map<?, ?> propsMap) {
            var enrichedProps = new LinkedHashMap<String, Object>();
            for (var entry : propsMap.entrySet()) {
                String fieldName = (String) entry.getKey();
                var rawProp = (Map<String, Object>) entry.getValue();
                var propMap = attachDocAndNullability(
                        rawProp, fieldDescription(contextName, fieldName), false);
                enrichedProps.put(fieldName, enrichNestedNode(contextName + "." + fieldName, propMap));
            }
            copy.put("properties", enrichedProps);
        }
        if (copy.get("items") instanceof Map<?, ?> itemsMap) {
            copy.put("items",
                    enrichNestedNode(contextName + "[]", new LinkedHashMap<>((Map<String, Object>) itemsMap)));
        }
        if (copy.get("additionalProperties") instanceof Map<?, ?> addMap) {
            copy.put(
                    "additionalProperties",
                    enrichNestedNode(contextName + "{}", new LinkedHashMap<>((Map<String, Object>) addMap)));
        }
        return copy;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> enrichNestedNode(String contextName, Map<String, Object> node) {
        if (node.containsKey("properties") || node.containsKey("items")
                || node.get("additionalProperties") instanceof Map<?, ?>) {
            return enrichSchemaProperties(contextName, node);
        }
        if (node.get("anyOf") instanceof List<?> anyList) {
            var updated = new ArrayList<Object>();
            for (Object item : anyList) {
                if (item instanceof Map<?, ?> m) {
                    updated.add(enrichNestedNode(contextName, new LinkedHashMap<>((Map<String, Object>) m)));
                } else {
                    updated.add(item);
                }
            }
            node.put("anyOf", updated);
        }
        if (node.get("oneOf") instanceof List<?> oneList) {
            var updated = new ArrayList<Object>();
            for (Object item : oneList) {
                if (item instanceof Map<?, ?> m) {
                    updated.add(enrichNestedNode(contextName, new LinkedHashMap<>((Map<String, Object>) m)));
                } else {
                    updated.add(item);
                }
            }
            node.put("oneOf", updated);
        }
        return node;
    }

    public static String formatOperationDescription(OperationDoc doc, String accessContract) {
        var sb = new StringBuilder();
        sb.append(doc.description()).append("\n\n");
        sb.append("### 鉴权与数据作用域\n");
        sb.append("- **认证方式**：").append(doc.authSummary()).append("\n");
        if (!doc.permissions().isEmpty()) {
            sb.append("- **权限要求**：`")
                    .append(String.join("` / `", doc.permissions()))
                    .append("`\n");
        }
        sb.append("- **服务端授权契约（`x-access`）**：`").append(accessContract).append("`\n\n");

        sb.append("### 幂等与重试语义\n");
        sb.append("- ").append(doc.idempotencyNote()).append("\n\n");

        sb.append("### 业务约束与前置条件\n");
        for (String c : doc.constraints()) {
            sb.append("- ").append(c).append("\n");
        }
        sb.append("\n### 响应载荷说明\n");
        sb.append("- ").append(doc.dataDescription()).append("\n");

        if (!doc.errorCodes().isEmpty()) {
            sb.append("\n### 常见业务错误码\n");
            sb.append("| 错误码 (`code`) | HTTP 状态 | 触发条件 | 客户端处理建议 |\n");
            sb.append("| --- | :---: | --- | --- |\n");
            for (String code : doc.errorCodes()) {
                ErrorDoc err = ERROR_CODES.get(code);
                if (err == null) {
                    throw new IllegalStateException("未注册的业务错误码说明: " + code + "（接口 " + doc.operationId() + "）");
                }
                sb.append("| `")
                        .append(code)
                        .append("` | ")
                        .append(err.httpStatus())
                        .append(" | ")
                        .append(err.meaning())
                        .append(" | ")
                        .append(err.clientAdvice())
                        .append(" |\n");
            }
        }
        return sb.toString().stripTrailing();
    }

    public static Map<String, Object> errorEnvelopeSchema() {
        var props = new LinkedHashMap<String, Object>();
        props.put("requestId", Map.of("type", "string", "description", "服务端分配的请求追踪 ID（排查日志与客服核对凭据）"));
        props.put("code", Map.of("type", "string", "description", "稳定的机器可读业务错误码（如 UNAUTHORIZED、VERSION_CONFLICT）"));
        props.put("message", Map.of("type", "string", "description", "与错误码一致的简要标识；前端按本地错误字典映射展示文案"));
        var schema = new LinkedHashMap<String, Object>();
        schema.put("type", "object");
        schema.put("additionalProperties", false);
        schema.put("required", List.of("requestId", "code", "message"));
        schema.put("properties", props);
        return schema;
    }

    public static Map<String, Object> commandErrorEnvelopeSchema() {
        var props = new LinkedHashMap<String, Object>();
        props.put("requestId", Map.of("type", "string", "description", "服务端分配的请求追踪 ID（排查日志与客服核对凭据）"));
        props.put("code", Map.of("type", "string", "description", "稳定的机器可读业务错误码（如 UNAUTHORIZED、VERSION_CONFLICT）"));
        props.put("message", Map.of("type", "string", "description", "与错误码一致的简要标识；前端按本地错误字典映射展示文案"));
        props.put("txOutcome", Map.of(
                "type", "string",
                "enum", List.of("REJECTED", "UNKNOWN"),
                "description", "写命令失败时的服务端权威事务结论：REJECTED 表示业务明确拒收且未落库；UNKNOWN 表示事务结果待核实（需保留幂等键查单或受控重试）"));
        var schema = new LinkedHashMap<String, Object>();
        schema.put("type", "object");
        schema.put("additionalProperties", false);
        schema.put("required", List.of("requestId", "code", "message", "txOutcome"));
        schema.put("properties", props);
        return schema;
    }

    public static void validateCompletenessAndNoStaleEntries(
            Set<String> exportedOperationKeys,
            Set<String> exportedObjectSchemas,
            Set<String> exportedEnumSchemas,
            Map<String, Set<String>> exportedSchemaFields) {
        var issues = new TreeSet<String>();
        var seenOpIds = new HashMap<String, String>();
        for (var entry : OPERATIONS.entrySet()) {
            String key = entry.getKey();
            String opId = entry.getValue().operationId();
            String prev = seenOpIds.putIfAbsent(opId, key);
            if (prev != null) {
                issues.add("重复 operationId: " + opId + " (" + prev + " vs " + key + ")");
            }
            if (!exportedOperationKeys.contains(key)) {
                issues.add("过期接口文档条目: " + key);
            }
        }
        for (String name : SCHEMAS.keySet()) {
            if (!exportedObjectSchemas.contains(name)) {
                issues.add("过期对象模型文档条目: " + name);
            }
        }
        for (String name : ENUMS.keySet()) {
            if (!exportedEnumSchemas.contains(name)) {
                issues.add("过期枚举模型文档条目: " + name);
            }
        }
        for (var entry : SCHEMAS.entrySet()) {
            Set<String> actual = exportedSchemaFields.getOrDefault(entry.getKey(), Set.of());
            for (String field : entry.getValue().fieldOverrides().keySet()) {
                if (!actual.contains(field)) {
                    issues.add("过期模型字段覆盖: " + entry.getKey() + "." + field);
                }
            }
        }
        if (!issues.isEmpty()) {
            throw new IllegalStateException("API 文档元数据一致性校验失败: " + issues);
        }
    }

    static void registerOp(String method, String path, OperationDoc doc) {
        String key = opKey(method, path);
        if (OPERATIONS.putIfAbsent(key, doc) != null) {
            throw new IllegalStateException("重复注册接口文档: " + key);
        }
        if (!FOLDERS.contains(folderRoot(doc.folder()))) {
            throw new IllegalStateException("未知一级业务目录: " + doc.folder() + " (" + key + ")");
        }
    }

    static void registerSchema(String name, String title, String description, Map<String, String> overrides) {
        if (SCHEMAS.putIfAbsent(name, new SchemaDoc(title, description, Map.copyOf(overrides))) != null) {
            throw new IllegalStateException("重复注册对象模型文档: " + name);
        }
    }

    static void registerEnum(String name, String title, String description, List<EnumItemDoc> items) {
        if (ENUMS.putIfAbsent(name, new EnumDoc(title, description, List.copyOf(items))) != null) {
            throw new IllegalStateException("重复注册枚举文档: " + name);
        }
    }

    static Map<String, String> mapOfPairs(String... pairs) {
        if (pairs.length % 2 != 0) {
            throw new IllegalArgumentException("键值对数量必须为偶数");
        }
        var map = new LinkedHashMap<String, String>();
        for (int i = 0; i < pairs.length; i += 2) {
            if (map.put(pairs[i], pairs[i + 1]) != null) {
                throw new IllegalArgumentException("重复键: " + pairs[i]);
            }
        }
        return map;
    }

    private static Map<String, String> buildFolderDescriptions() {
        var m = new LinkedHashMap<String, String>();
        m.put(F01, "账号注册、密码登录、微信小程序登录、会话退出、当前权限上下文读取与自助注销。");
        m.put(F02, "商家入驻申请、平台准入审核、卖家身份配置、店铺主页维护与门店自提网点管理。");
        m.put(F03, "平台级与商家级角色定义、成员授权绑定及平台账号启停治理。");
        m.put(F04, "平台商品类目配置、清仓与批发挂牌提交复审、独立审核及上下架管理。");
        m.put(F05, "批发商品（SKU 阶梯价）创建、资料修订、阶梯改价及店铺混批门槛策略管理。");
        m.put(F06, "企业清仓批次发布、资料修订、买家议价询单、商家报价回复与现场看货预约。");
        m.put(F07, "商家本地库存手工盘点调整，以及历史遗留清仓实物盘点与返仓额度核实。");
        m.put(F08, "采购买家批发进货车查询、单品与多规格原子变更，以及统一服务端计价结算预览。");
        m.put(F09, "基于有效结算预览创建采购订单、未付订单主动取消及订单状态跟踪。");
        m.put(F10, "支付单创建、微信支付预下单/查单/关单/回调、对公银行水单上传与核验认领、原路或线下退款执行。");
        m.put(F11, "商家仓发货、代发供应商派单发货、运单号更正、电子面单取号、物流轨迹查询、门店 8 位提货码核销与买家收货。");
        m.put(F12, "买家发起售后、商家初审、平台争议仲裁、买家退货回填、商家收货验货及历史退款归属核定。");
        m.put(F13, "银行与微信流水窗口对账、供应商代发对账单导出（JSON/CSV）、买家发票抬头及自营电子蓝票/红冲管理。");
        m.put(F14, "合作代发供应商档案维护、门户成员绑定、开放回调 API 密钥签发轮换与外部 ERP 发货回传。");
        m.put(F15, "商品图片、营业资质、银行水单、售后举证与电子发票 PDF 上传及按资源归属鉴权下载。");
        m.put(F16, "系统健康与通道就绪探针、后台补偿与超时巡检作业触发、敏感聚合 PII 信封加密状态与在线轮转重加密。");
        m.put(F17, "公开商品目录检索、店铺公开主页、多角色运营与财务看板、统一分页列表查询及单资源详情读取。");
        return Collections.unmodifiableMap(m);
    }

    private static void registerParameters() {
        PARAMETERS.put("header:Idempotency-Key", new ParamDoc(
                "客户端生成的业务请求幂等键（建议 UUIDv4，1～100 字符）；网络超时重试必须复用原键，严禁不同业务载荷复用同一键。",
                "7c9e6679-7425-40de-944b-e07fc1f90ae7"));
        PARAMETERS.put("header:X-Supplier-Id", new ParamDoc("合作代发供应商 ID（与签发密钥所属供应商一致）。", "sup_demo_001"));
        PARAMETERS.put("header:X-Supplier-Key",
                new ParamDoc("合作代发供应商开放接口明文 API 密钥（仅走 HTTPS 请求头传输）。", "sk_sup_live_example"));
        PARAMETERS.put("header:Wechatpay-Serial", new ParamDoc("微信支付平台证书序列号，用于定位验签公钥。", "444F4864EA9B34415"));
        PARAMETERS.put("header:Wechatpay-Signature",
                new ParamDoc("微信支付 APIv3 请求体 Base64-SHA256-RSA 签名值。", "Base64Signature=="));
        PARAMETERS.put("header:Wechatpay-Timestamp", new ParamDoc("微信支付回调签名秒级 Unix 时间戳（超过时间窗拒绝）。", "1764489600"));
        PARAMETERS.put("header:Wechatpay-Nonce", new ParamDoc("微信支付回调防重放随机串。", "9b8a7c6d5e4f3a2b"));

        PARAMETERS.put("path:accountKey", new ParamDoc("服务端配置的微信收款账户路由键（用于区分直连或服务商子账户）。", "primary"));
        PARAMETERS.put("path:evidenceId", new ParamDoc("业务凭证或媒体文件 ID（由 `evidence.upload` 生成）。", "evi_001"));
        PARAMETERS.put("path:id", new ParamDoc("目标业务资源的唯一聚合 ID（对应指定 `view` 视图下的主键）。", "ord_001"));
        PARAMETERS.put("path:listingId", new ParamDoc("公开目录挂牌发布记录 ID（`Listing.id`）。", "lst_ws_001"));
        PARAMETERS.put("path:merchantId", new ParamDoc("商家作用域唯一 ID（`Merchant.id`）。", "mer_self_001"));
        PARAMETERS.put("path:orderId", new ParamDoc("交易订单唯一 ID（`TradeOrder.id`）。", "ord_001"));
        PARAMETERS.put("path:shipmentId", new ParamDoc("履约发货包裹或门店自提单唯一 ID（`Shipment.id`）。", "shp_001"));
        PARAMETERS.put("path:supplierId", new ParamDoc("合作代发供应商唯一 ID（`Supplier.id`）。", "sup_001"));
        PARAMETERS.put("path:view", new ParamDoc(
                "受控资源视图名称（如 `orders`、`listings`、`payments`、`shipments`、`aftersales`、`invoices` 等 29 种已注册视图）。",
                "orders"));

        PARAMETERS.put("query:batchLimit", new ParamDoc("单批在线 CAS 重加密的最大记录条数（正整数，省略时采用服务端安全默认批次）。", 100));
        PARAMETERS.put("query:category", new ParamDoc("商品类目编码过滤（如 `APPAREL`、`ELECTRONICS`）。", "APPAREL"));
        PARAMETERS.put("/api/catalog:query:cursor",
                new ParamDoc("上一页返回的 `nextCursor`（公开目录挂牌 ID 游标，按 `Listing.id` 稳定翻页）；首页查询省略。", "lst_ws_001"));
        PARAMETERS.put("query:cursor",
                new ParamDoc("上一页返回的 `nextCursor` 不透明分页游标（按更新时间倒序视图为 `updatedAtMillis:id` 复合游标，其余视图为聚合 ID）；首页查询省略。",
                        "1764489600000:ord_001"));
        PARAMETERS.put("query:enrich",
                new ParamDoc("传 `true` 时在单次只读事务内批量附带关联摘要（如商品详情、库存、店铺或订单摘要），消除列表 N+1 查询。", "true"));
        PARAMETERS.put("query:format",
                new ParamDoc("报表导出格式：默认 `json`（标准信封），传 `csv` 返回带 UTF-8 BOM 且防公式注入转义的表格文件。", "json"));
        PARAMETERS.put("query:from", new ParamDoc("对账起始时间（ISO-8601 时间戳或上海时区日期，闭区间起点）。", "2026-11-01T00:00:00Z"));
        PARAMETERS.put("query:merchantId", new ParamDoc("按指定商家作用域过滤的商家 ID（`scope=merchant` 时必填）。", "mer_self_001"));
        PARAMETERS.put("query:orderId", new ParamDoc("按关联交易订单 ID 精确筛选（适用于支付单、包裹、售后、发票等子资源查询）。", "ord_001"));
        PARAMETERS.put("query:q", new ParamDoc("商品标题或 SKU 编码关键字模糊检索词。", "纯棉卫衣"));
        PARAMETERS.put("query:saleMode", new ParamDoc("清仓销售方式过滤：`TAKE_ALL`（整批打包）或 `PIECE`（按件拆零）。", "TAKE_ALL"));
        PARAMETERS.put("query:scene", new ParamDoc("交易板块场景过滤：`WHOLESALE`（批发）或 `CLEARANCE`（企业清仓）。", "WHOLESALE"));
        PARAMETERS.put("query:scope", new ParamDoc(
                "查询权限作用域：`buyer`（默认本人）、`merchant`（商家工作台）、`supplier`（代发门户）或 `platform`（平台运营/财务）。", "merchant"));
        PARAMETERS.put("query:spuId", new ParamDoc("按同一批发标准产品编码（SPU）聚合筛选多规格报价。", "spu_hoodie_2026"));
        PARAMETERS.put("query:state",
                new ParamDoc("按目标资源的业务状态精确筛选（如订单 `ACTIVE`、售后 `APPLIED`、挂牌 `PUBLISHED`）。", "ACTIVE"));
        PARAMETERS.put("query:supplierId", new ParamDoc("按指定合作代发供应商 ID 筛选派单、包裹或对账明细。", "sup_001"));
        PARAMETERS.put("query:to", new ParamDoc("对账截止时间（ISO-8601 时间戳或上海时区日期，右开或闭区间终点）。", "2026-11-30T23:59:59Z"));
        PARAMETERS.put("query:view", new ParamDoc("通用查询目标视图名（必填，对应 `ReadView` 注册的 29 类业务视图之一）。", "orders"));
        PARAMETERS.put("query:command",
                new ParamDoc("目标写命令名称（对应 `POST /api/commands/{command}`，如 `order.place`、`payment.create`）。",
                        "order.place"));
        PARAMETERS.put("query:key",
                new ParamDoc("原写命令请求所使用的 `Idempotency-Key`（1～100 字符），用于按当前登录账号与命令精确只读检索已提交回执。",
                        "7c9e6679-7425-40de-944b-e07fc1f90ae7"));
        PARAMETERS.put("query:quoteId",
                new ParamDoc("可选结算预览单 ID（仅在查询 `order.place` 且回执 `NOT_FOUND` 时返回 `quoteStatus` 辅助恢复决策）。", "qt_001"));
        PARAMETERS.put("query:window",
                new ParamDoc("看板统计时间窗口：`24h`（近 24 小时）、`7d`（近 7 天）、`30d`（近 30 天）或 `all`（全量累计）。", "7d"));
    }

    private static void registerErrorCodes() {
        err("UNAUTHORIZED", 401, "未提供有效 Bearer 会话令牌、会话已过期注销，或供应商 API 密钥校验失败", "引导用户重新登录，或核对供应商 API 密钥");
        err("INVALID_CREDENTIALS", 401, "登录账号或密码不匹配", "提示用户核对账号密码，切勿自动高频重试");
        err("ACCOUNT_DISABLED", 403, "当前操作账号已被平台停用", "阻断操作并提示联系平台管理员核实账号状态");
        err("FORBIDDEN", 403, "当前会话缺少目标平台权限、商家成员权限或作用域不匹配", "刷新 `/api/me` 权限上下文并隐藏无权入口");
        err("SELF_APPROVAL_FORBIDDEN", 403, "利益冲突回避阻断：禁止申请人或同商户关联人自审本人准入、挂牌、报价或售后", "交由与目标主体无利益关联的独立审核人员处理");
        err("SELF_ARBITRATION_FORBIDDEN", 403, "利益冲突回避阻断：禁止与订单买卖双方关联的人员参与争议仲裁或历史盘点核定", "交由独立的平台售后仲裁人员处理");
        err("PRIVILEGE_ESCALATION_FORBIDDEN", 403, "越权赋权阻断：禁止授予超出操作人自身持有范围的权限码", "联系更高级别管理员在权限白名单范围内授权");
        err("MAKER_CHECKER_REQUIRED", 403, "关键资金/异常退款操作触发双人复核约束，发起人与复核人不能为同一账号",
                "交由另一位具备 `platform.payment.verify` 权限的独立财务人员复核");
        err("SUPPLIER_DISABLED", 403, "合作代发供应商处于停用状态，禁止执行门户或 API 履约操作", "联系所属商家启用供应商档案后再试");
        err("PC_STOREFRONT_DISABLED", 403, "当前运行环境已关闭免登录 PC 商城入口", "引导买家使用官方微信小程序访问");
        err("NOT_FOUND", 404, "目标资源不存在，或调用方无权访问该跨租户/他人资源（防枚举统一返回 404）", "核对资源 ID 与当前租户/买家身份，勿盲目重试");
        err("IDEMPOTENCY_CONFLICT", 409, "同一调用方与命令下复用了已有 `Idempotency-Key`，但请求业务载荷指纹不一致",
                "为新业务意图生成全新的 `Idempotency-Key`");
        err("VERSION_CONFLICT", 409, "聚合乐观锁版本冲突，或并发请求正在修改同一业务单据", "重新拉取最新资源状态与版本号后提示用户确认重试");
        err("CONTENT_VERSION_CONFLICT", 409, "商品挂牌内容版本已变更（如送审后改价或盘点找回件），与预期版本不一致",
                "重新读取最新商品内容或重新生成预览后再操作");
        err("UNIQUE_CLAIM_CONFLICT", 409, "唯一业务标识冲突（如登录名已注册、流水号/发票号已被占用或单件额度已核销）",
                "核对唯一单号是否重复录入，切勿用不同业务单据覆盖");
        err("ROLE_CODE_CONFLICT", 409, "同一作用域下自定义角色编码已存在", "更换角色编码或直接在既有角色上执行更新");
        err("DATABASE_RETRYABLE_CONFLICT", 409, "数据库锁等待超时或死锁冲突超出事务重试上限，且只读回查未命中已提交幂等回执",
                "写命令请保持原 `Idempotency-Key` 不变按指数退避安全重试");
        err("OUT_OF_STOCK", 409, "可售库存不足，无法完成结算预占或库存扣减", "刷新最新可售库存并提示买家下调采购数量");
        err("CHECKOUT_CHANGED_REPREVIEW", 409, "结算预览生成后商品价格、混批策略、披露版本或自提网点状态已变更",
                "重新调用 `checkout.preview` 获取最新服务端计价并请买家二次确认");
        err("CART_CHANGED_REPREVIEW", 409, "进货车中待结算商品已被减量、移除或取消勾选，当前结算快照已失效",
                "重新拉取 `GET /api/cart` 同步最新选中商品，有剩余商品时重新预览并请买家确认，无剩余商品时返回进货车");
        err("REFUND_CANCEL_STATE_CONFLICT", 409, "退款单已进入渠道执行、结果未知或已完成状态，禁止取消释放预算",
                "先通过渠道查单或对账确认真实退款结果，严禁强行取消");
        err("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", 409, "账号仍存在未完结订单、未结支付/退款或进行中售后，禁止自助注销",
                "提示用户先完结在途交易与售后单据后再申请注销");
        err("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE", 409, "绑定了商家或代发供应商身份的账号禁止直接自助注销",
                "先由管理员解除成员绑定或完成主体交接");
        err("LAST_ADMIN_CANNOT_BE_REMOVED", 409, "系统至少须保留一名启用的平台超级管理员（`ADMIN`）",
                "先授权新的平台管理员后再调整原管理员角色或状态");
        err("ADMIN_CANNOT_BE_CHANGED_HERE", "目标账号持有 `ADMIN` 超级管理员身份，禁止通过普通角色授予或启停接口直接变更",
                "请先通过受保底约束的角色绑定治理流程交接管理员权限");
        err("SELF_DISABLE_FORBIDDEN", "禁止操作人直接停用当前登录的本人账号", "交由其他平台超级管理员执行账号状态治理");
        err("IDEMPOTENCY_TYPE_CONFLICT", 409, "同一幂等键已落库的结果聚合类型与当前请求命令声明的结果类型不一致",
                "核对命令名称与幂等键绑定关系，禁止跨命令复用同一幂等键");
        err("UNKNOWN_COMMAND", 422, "请求的写命令名称未在受控命令目录中注册",
                "对照 OpenAPI 命令目录核对 `command` 参数拼写");
        err("INVALID_IDEMPOTENCY_KEY", "写命令请求头缺少必填 `Idempotency-Key`，或长度超出 1～100 字符有效范围",
                "生成合法的唯一 UUID 作为 `Idempotency-Key` 后发起请求");
        err("INVALID_REQUEST", "HTTP 请求报文格式非法（如非法 `Content-Length`、重复查询参数或底层请求解码参数异常，返回 400）",
                "修正请求头、查询参数或合法 JSON 报文体；原非法报文重试不会成功");
        err("INVALID_JSON", "请求 JSON 语法格式错误、字段类型不匹配、包含未知字段或缺失必填原始类型字段",
                "对照接口 JSON Schema 修正请求体结构与字段类型后重试");
        err("LOGIN_ALREADY_EXISTS", "提交注册的登录账号名已被既有账号占用", "提示用户更换登录名或直接前往登录入口");
        err("WECHAT_CODE_REJECTED", "微信小程序临时登录凭证 `code` 无效、已过期或已被使用",
                "引导小程序重新调用 `wx.login` 获取新 `code` 后重试");
        err("NEGOTIATION_DISABLED", "目标企业清仓批次未开启议价（`negotiable=false`），不支持发起议价询单",
                "引导买家按一口价直接发起结算预览");
        err("LISTING_NOT_PUBLISHED", "目标商品挂牌当前未处于已审核上架（`PUBLISHED`）可售状态",
                "刷新公开商品目录或确认挂牌是否已下架");
        err("LISTING_EXPIRED", "目标清仓批次已超过有效截止时间", "刷新目录列表并选购有效期内的商品");
        err("APPOINTMENT_ALREADY_REPLIED", "该现场看货预约单已被商家回复处理或已取消，不可重复回复",
                "刷新看货预约单详情确认最新状态");
        err("CANNOT_REMOVE_RESERVED_STOCK", "库存扣减后在库数量将低于当前未结订单预占库存（`reserved`）",
                "核对在途未付或待发订单预占量后再调整库存");
        err("INVALID_CART_MUTATION", "批量进货车变更项同时传入或同时缺失绝对数量 `quantity` 与增减量 `delta`",
                "每条变更项须二选一提供 `quantity` 或 `delta`");
        err("BANK_PAYMENT_NOT_PENDING", "目标支付单非对公银行转账渠道或未处于待付（`PENDING`）状态",
                "刷新订单支付单列表，确认渠道与状态后再提交银行水单");
        err("TEST_CHANNEL_DISABLED", "当前运行环境处于生产模式或未开启非生产测试收款开关，禁止调用测试支付确认",
                "仅允许在非生产自动化验证环境中显式开启测试支付后使用");
        err("ORDER_NOT_CLOSING", "关联订单未处于待核实关单（`CLOSING`）状态，不允许执行渠道关单放库存",
                "先由买家发起取消或超时任务进入 `CLOSING` 状态后再核实关单");
        err("PAYMENT_STATE_CONFLICT", "支付单当前状态已变更（如已实付或已关闭），与当前关单/支付操作冲突",
                "重新查询支付单与关联订单最新状态");
        err("PAYMENT_RESULT_UNKNOWN", "外部支付渠道返回处理中（`USERPAYING`）或网络结果未知，严禁提前关单释放库存",
                "保持 `CLOSING`/`PENDING` 状态，等待后续主动查单或巡检确认渠道终态");
        err("WECHAT_LOGIN_REQUIRED", "当前买家账号尚未绑定微信 OpenID，无法发起微信小程序 JSAPI 预下单",
                "引导买家先在小程序端完成微信授权登录绑定");
        err("NOT_WECHAT_PAYMENT", "目标支付单并非微信支付（`WECHAT`）渠道，或原支付单尚未实付成功",
                "核对支付单渠道与状态后再调用对应渠道接口");
        err("INVALID_SIMULATED_OUTCOME", "演示沙箱模拟支付结果枚举非法（仅允许 `SUCCESS`/`CLOSED`/`FAIL`/`PAYERROR`）",
                "按非生产沙箱契约传入合法的模拟结果枚举值");
        err("WECHAT_REFUND_ABNORMAL", "该笔微信退款单已处于渠道确认终态异常（`ABNORMAL`），不可继续走原路退款",
                "交由独立财务通过 `/api/wechat/refund-abnormal-resolve` 登记线下打款收口");
        err("REFUND_NOT_ABNORMAL", "目标微信退款单尚未进入渠道确认的 `ABNORMAL` 终态异常，禁止线下打款绕过对账",
                "先通过主动查单或后台巡检确认微信退款真实终态");
        err("WECHAT_SIGNATURE_INVALID", "微信回调请求头缺少签名字段、平台证书序列号不受信任或 RSA 验签失败",
                "核对微信支付平台证书配置与原始未篡改请求报文");
        err("WECHAT_TIMESTAMP_INVALID", "微信回调请求头时间戳偏离服务器时间超过防重放窗口（±300 秒）",
                "校准服务器时钟并拒绝过期重放通知");
        err("WECHAT_ACCOUNT_MISMATCH", "微信渠道报文中的商户号或 AppID 与本地绑定收款账户配置不一致",
                "核对多商户微信支付账户路由与收款主体配置");
        err("PICKUP_CODE_UNAVAILABLE", "目标包裹非门店自提方式、未处于 `READY` 待提状态或已超过自提有效期",
                "刷新包裹详情核实自提状态或联系商家延长自提有效期");
        err("ORDER_NOT_ACTIVE", "关联订单未处于 `ACTIVE` 履约中状态，不允许新增确认收货件数",
                "刷新订单详情确认当前订单主状态");
        err("CLEARANCE_DIRECT_BUY_ONLY", "企业清仓批次不支持加入批发进货车，仅支持直接发起结算预览",
                "引导买家在清仓详情页直接点击立即结算或发起议价");
        err("MIXED_THRESHOLD_NOT_MET", 422, "同店混批商品未达到混批政策要求的最低总件数或最低总金额门槛", "提示买家凑单至混批门槛后再结算");
        err("BELOW_MINIMUM", 422, "单品采购数量未达到起订量（MOQ）且未满足同店混批豁免条件", "按商品 `minOrderQty` 上调采购数量或凑满同组混批门槛");
        err("INVALID_PURCHASE_STEP", 422, "采购数量不符合商品加购步长（`purchaseStep`）整数倍约束", "按商品加购步长整数倍调整数量");
        err("ONE_MERCHANT_PER_ORDER", 422, "单次结算预览或交易订单包含多个商家的商品（违反一单一卖家原则）", "按商家分组拆分为独立结算预览与订单提交");
        err("ONE_SCENE_PER_ORDER", 422, "单次结算预览混合了批发与企业清仓不同板块商品", "按交易板块拆分结算");
        err("CHECKOUT_QUOTE_EXPIRED", 422, "结算预览单已超过有效期", "重新调用 `checkout.preview` 获取最新结算预览");
        err("QUOTE_EXPIRED_OR_UNAVAILABLE", 422, "清仓议价报价单已过期或当前不可接受", "重新发起询价或请商家重新签发有效期内的报价");
        err("INVALID_MERCHANT_STATE", 422, "商家档案当前状态不允许执行该准入、暂停或恢复操作", "刷新商家详情确认最新准入与经营状态");
        err("MERCHANT_NOT_ACTIVE", 422, "所属商家当前未处于 `ACTIVE` 正常经营状态", "核实商家准入是否通过或是否已被暂停经营");
        err("INVALID_LISTING_STATE", 422, "商品挂牌当前状态不允许执行重提、审核或下架操作", "刷新挂牌详情确认当前所处审核生命周期状态");
        err("INVALID_QUOTE_STATE", 422, "清仓议价单当前状态不允许执行报价、接受或撤回操作", "刷新议价单详情确认最新状态");
        err("INVALID_APPOINTMENT_STATE", 422, "现场看货预约单当前状态不允许执行回复或取消操作", "刷新看货预约详情确认最新状态");
        err("NO_PENDING_LEGACY_FULFILLMENT", 422, "该库存项不存在待核实的历史清仓履约阻塞订单（历史盘点兼容层已退役）",
                "无需再执行历史清仓履约核实操作");
        err("NO_LEGACY_STOCK_REVIEW", 422, "该库存项不存在待盘点的历史遗留清仓记录（历史盘点兼容层已退役）",
                "无需再执行历史清仓盘点登记操作");
        err("NOT_LEGACY_RESTOCK_SOURCE", 422, "目标售后单不属于历史返仓兼容来源（历史返仓兼容层已退役）",
                "无需再执行历史清仓返仓逐件核实操作");
        err("HISTORICAL_REFUND_QUANTITY_EXCEEDED", 422, "不存在可分配的历史未归属退款件数（历史归属兼容层已退役）",
                "现代售后单均在发起时明确绑定来源池与包裹，无需补录历史归属");
        err("ORDER_NOT_CANCELLABLE", 422, "订单已付款、已进入关单核实或已终结，不允许直接取消放库存",
                "若在途渠道待核实请走关单核查，若已实付请走售后退款流程");
        err("ORDER_EXPIRED", 422, "订单已超过支付截止时间或银行水单上传期限，库存锁定已失效", "提示买家返回商品页或进货单重新下单结算");
        err("ORDER_NOT_PAYABLE", 422, "订单当前非待支付未收款状态，不允许发起或确认支付", "刷新订单状态避免重复支付");
        err("ORDER_NOT_PAID", 422, "订单尚未确认实付到账，不允许发起售后或开具发票", "先完成付款并确认订单收款状态已更新为 `PAID`");
        err("ORDER_NOT_FULFILLABLE", 422, "订单未处于 `ACTIVE + PAID` 可发货状态，不允许发运或取面单", "核实订单是否已实付且未被关闭");
        err("VOUCHER_ALREADY_REVIEWED", 422, "该笔银行转账水单已完成核验或随支付单关闭，不可重复审批", "刷新水单与关联支付单状态");
        err("PAYMENT_NOT_PENDING", 422, "支付单已完结或已关闭，不可重复提交水单或确认", "刷新订单最新支付单列表");
        err("REFUND_QUANTITY_EXCEEDED", 422, "申请或归属的退货退款件数超出订单对应行或对应包裹剩余可退上限", "核对订单退款预算账本中的剩余可退件数");
        err("REFUND_AMOUNT_EXCEEDED", 422, "申请或确认的退款金额超出订单或原支付单剩余可退余额守恒上限", "核对已退金额与实付净额，严禁超额退款");
        err("REFUND_NOT_REQUESTED", 422, "退款单未处于待复核执行（`REQUESTED`）状态", "刷新退款单状态确认是否已被处理或取消");
        err("REFUND_ALREADY_CONFIRMED", 422, "目标退款单已完成退款或已取消关闭，不可重复确认线下退款事实", "刷新退款单详情核实当前状态");
        err("REFUND_FACT_MISMATCH", 422, "确认的退款金额或归属订单/支付单/买家/商家主体与退款单核准事实不一致", "逐项核对退款金额分与原支付订单归属，严禁串单确认");
        err("WECHAT_REFUND_STATE_UNKNOWN", 422, "微信退款单未处于渠道确认终态异常（`ABNORMAL`/`CLOSED`），禁止线下打款收口",
                "等待后台巡检或主动查单确认渠道真实终态后再处理");
        err("DISPATCH_NOT_SHIPPABLE", 422, "代发派单已完成发货或已取消，不可继续回传发货", "刷新派单详情核对剩余可发件数");
        err("EMPTY_SHIPMENT", 422, "发货数量映射缺省、为空对象或未包含任何有效待发商品行", "至少提交一个正整数待发商品行数量映射（`quantities`）");
        err("EMPTY_RECEIPT", 422, "签收累计数量映射缺省、为空对象或未包含任何有效商品行", "至少提交一个包裹商品行的累计实收件数映射（`cumulative`）");
        err("INVALID_QUANTITY", 422, "提交的商品数量为空、非正整数或超过单次允许上限", "核对并传入 1～1,000,000 范围内的有效正整数件数");
        err("INVALID_RECEIPT_QUANTITY", 422, "提交的累计实收件数为空、小于历史已签收件数或超出包裹对应行发货总数", "核对包裹该行历史已签收与实发总数，传入单调不减的有效累计件数");
        err("INVALID_SHIPMENT_LINE", 422, "提交的商品行标识为空或不属于当前目标包裹的发货明细", "核对包裹商品行 `lineId` 后重新提交");
        err("SHIPMENT_TRACKING_LOCKED", 422, "包裹已签收或非在途快递状态，运单号已锁定禁止更正", "仅允许在买家确认收货前对在途快递包裹更正一次运单号");
        err("PICKUP_ALREADY_USED_OR_UNAVAILABLE", 422, "自提包裹已核销、已取消或非门店待自提状态", "刷新包裹详情核实自提状态");
        err("INVALID_PICKUP_CODE", 422, "输入的 8 位门店自提码格式非法或与待提包裹不匹配", "请买家出示本人订单详情中的最新 8 位数字提货码");
        err("WECHAT_SHIPPING_NOT_RETRYABLE", 422, "微信发货同步单已成功或正在上传中，当前无需或不可手动重投", "刷新同步单状态查看最新同步结果");
        err("INVALID_AFTERSALES_STATE", 422, "售后单当前阶段不允许执行初审、申诉、退货回填或验货操作", "刷新售后单详情与时间线确认当前阶段");
        err("AFTERSALES_CANNOT_WITHDRAW", 422, "售后单已进入退款执行或已完结阶段，禁止买家单方撤回", "刷新售后单详情查看最新退款进展");
        err("AFTERSALES_NOT_APPROVED", 422, "售后单尚未达到审核通过（`APPROVED`）状态，不可创建退款单", "先完成商家初审/验货或平台仲裁通过");
        err("INVOICE_ALREADY_EXISTS", 422, "该订单已存在处理中或已开具的有效发票单，禁止重复申请", "前往发票记录查看既有开票进度，全额红冲后方可重申");
        err("INVOICE_NOT_REQUESTED", 422, "发票申请单未处于待开票（`REQUESTED`）状态，不允许执行开具或驳回", "刷新发票单状态");
        err("INVOICE_NOT_RED_FLUSH_REQUIRED", 422, "发票单当前未处于待红字冲销状态", "核实原蓝票与关联退款状态");
        err("RATE_LIMITED", 429, "触发接口防刷或门店提货码防爆破限流保护", "按退避策略稍后重试，并核实输入提货码是否正确");
        err("PAYMENT_CHANNEL_NOT_ENABLED", 503, "当前环境未启用所请求的支付渠道或测试通道开关处于关闭状态",
                "检查 `/api/health` 披露的已启用支付方式或联系运维配置渠道凭证");
        err("WECHAT_PAY_NOT_CONFIGURED", 503, "当前环境未配置微信小程序登录或微信支付 APIv3 商户密钥凭证",
                "检查 `/api/health` 微信通道状态或由运维补齐微信商户配置");
        err("WAYBILL_NOT_CONFIGURED", 503, "电子面单外部网关未配置（生产环境默认 fail-closed 阻断未配置调用）",
                "改用手工录入运单号发货，或由运维配置电子面单网关");
        err("LOGISTICS_TRACKING_NOT_CONFIGURED", 503, "物流轨迹外部查询网关未配置",
                "引导用户通过承运商官网凭运单号查询，或由运维配置物流轨迹网关");
    }

    private static void err(String code, int expectedStatus, String meaning, String advice) {
        int actualStatus = ApiRouter.httpStatus(code);
        if (expectedStatus != actualStatus) {
            throw new IllegalStateException(
                    "错误码 HTTP 状态声明与生产 ApiRouter.httpStatus 不一致: " + code + " (" + expectedStatus + " vs "
                            + actualStatus + ")");
        }
        err(code, meaning, advice);
    }

    private static void err(String code, String meaning, String advice) {
        ERROR_CODES.put(code, new ErrorDoc(ApiRouter.httpStatus(code), meaning, advice));
    }

    public static void main(String[] args) {
        for (String code : args) {
            System.out.println(code + "=" + ApiRouter.httpStatus(code));
        }
    }
}
