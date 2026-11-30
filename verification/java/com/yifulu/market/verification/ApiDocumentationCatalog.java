package com.yifulu.market.verification;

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

    /** 递归为对象 Schema（含组件模型、Enriched 视图及内联响应模型）注入字段级中文说明。 */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> enrichSchemaProperties(String contextName, Map<String, Object> rawSchema) {
        var copy = new LinkedHashMap<String, Object>(rawSchema);
        Object propsObj = copy.get("properties");
        if (propsObj instanceof Map<?, ?> propsMap) {
            var enrichedProps = new LinkedHashMap<String, Object>();
            for (var entry : propsMap.entrySet()) {
                String fieldName = (String) entry.getKey();
                var propMap = new LinkedHashMap<String, Object>((Map<String, Object>) entry.getValue());
                propMap.putIfAbsent("description", fieldDescription(contextName, fieldName));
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
        PARAMETERS.put("query:cursor", new ParamDoc("上一页返回的 `nextCursor` 复合分页游标；首页查询省略。", "1764489600000:ord_001"));
        PARAMETERS.put("query:enrich",
                new ParamDoc("传 `true` 时在单次只读事务内批量附带关联摘要（如商品详情、库存、店铺或订单摘要），消除列表 N+1 查询。", "true"));
        PARAMETERS.put("query:format",
                new ParamDoc("报表导出格式：默认 `json`（标准信封），传 `csv` 返回带 UTF-8 BOM 且防公式注入转义的表格文件。", "json"));
        PARAMETERS.put("query:from", new ParamDoc("对账起始时间（ISO-8601 时间戳或上海时区日期，闭区间起点）。", "2026-11-01T00:00:00Z"));
        PARAMETERS.put("query:merchantId", new ParamDoc("按指定商家作用域过滤的商家 ID（`scope=merchant` 时必填）。", "mer_self_001"));
        PARAMETERS.put("query:orderId", new ParamDoc("按关联交易订单 ID 精确筛选（适用于支付单、包裹、售后、发票等子资源查询）。", "ord_001"));
        PARAMETERS.put("query:q", new ParamDoc("商品标题或 SKU 编码关键字模糊检索词。", "纯棉卫衣"));
        PARAMETERS.put("query:saleMode", new ParamDoc("清仓销售方式过滤：`LOT`（整批打包）或 `UNIT`（按件拆零）。", "LOT"));
        PARAMETERS.put("query:scene", new ParamDoc("交易板块场景过滤：`WHOLESALE`（批发）或 `CLEARANCE`（企业清仓）。", "WHOLESALE"));
        PARAMETERS.put("query:scope", new ParamDoc(
                "查询权限作用域：`buyer`（默认本人）、`merchant`（商家工作台）、`supplier`（代发门户）或 `platform`（平台运营/财务）。", "merchant"));
        PARAMETERS.put("query:spuId", new ParamDoc("按同一批发标准产品编码（SPU）聚合筛选多规格报价。", "spu_hoodie_2026"));
        PARAMETERS.put("query:state", new ParamDoc("按目标资源的业务状态精确筛选（如订单 `PAID`、售后 `APPLIED`、挂牌 `PUBLISHED`）。", "PAID"));
        PARAMETERS.put("query:supplierId", new ParamDoc("按指定合作代发供应商 ID 筛选派单、包裹或对账明细。", "sup_001"));
        PARAMETERS.put("query:to", new ParamDoc("对账截止时间（ISO-8601 时间戳或上海时区日期，右开或闭区间终点）。", "2026-11-30T23:59:59Z"));
        PARAMETERS.put("query:view", new ParamDoc("通用查询目标视图名（必填，对应 `ReadView` 注册的 29 类业务视图之一）。", "orders"));
        PARAMETERS.put("query:window", new ParamDoc("看板统计时间窗口：`7d`（近 7 天）、`30d`（近 30 天）或 `all`（全量累计，财务总览使用）。", "7d"));
    }

    private static void registerErrorCodes() {
        err("UNAUTHORIZED", 401, "未提供有效 Bearer 会话令牌、会话已过期注销，或供应商 API 密钥校验失败", "引导用户重新登录，或核对供应商 API 密钥");
        err("INVALID_CREDENTIALS", 401, "登录账号或密码不匹配", "提示用户核对账号密码，切勿自动高频重试");
        err("ACCOUNT_DISABLED", 403, "当前操作账号已被平台停用", "阻断操作并提示联系平台管理员核实账号状态");
        err("FORBIDDEN", 403, "当前会话缺少目标平台权限、商家成员权限或作用域不匹配", "刷新 `/api/me` 权限上下文并隐藏无权入口");
        err("MAKER_CHECKER_REQUIRED", 403, "关键资金/异常退款操作触发双人复核约束，发起人与复核人不能为同一账号",
                "交由另一位具备 `platform.payment.verify` 权限的独立财务人员复核");
        err("SUPPLIER_DISABLED", 403, "合作代发供应商处于停用状态，禁止执行门户或 API 履约操作", "联系所属商家启用供应商档案后再试");
        err("PC_STOREFRONT_DISABLED", 403, "当前运行环境已关闭免登录 PC 商城入口", "引导买家使用官方微信小程序访问");
        err("NOT_FOUND", 404, "目标资源不存在，或调用方无权访问该跨租户/他人资源（防枚举统一返回 404）", "核对资源 ID 与当前租户/买家身份，勿盲目重试");
        err("IDEMPOTENCY_KEY_REQUIRED", 422, "写命令请求头缺少必填的 `Idempotency-Key`", "生成唯一 UUID 作为 `Idempotency-Key` 后发起请求");
        err("IDEMPOTENCY_CONFLICT", 409, "同一调用方与命令下复用了已有 `Idempotency-Key`，但请求业务载荷指纹不一致",
                "为新业务意图生成全新的 `Idempotency-Key`");
        err("VERSION_CONFLICT", 409, "聚合乐观锁版本冲突，或并发请求正在修改同一业务单据", "重新拉取最新资源状态与版本号后提示用户确认重试");
        err("UNIQUE_CLAIM_CONFLICT", 409, "唯一业务标识冲突（如登录名已注册、流水号/发票号/外部运单号已被占用）", "核对唯一单号是否重复录入，切勿用不同业务单据覆盖");
        err("OUT_OF_STOCK", 409, "可售库存不足，无法完成结算预占或库存扣减", "刷新最新可售库存并提示买家下调采购数量");
        err("PRICE_CHANGED_REPREVIEW_REQUIRED", 409, "结算预览生成后商品价格、混批策略或内容版本发生变更",
                "重新调用 `checkout.preview` 获取最新服务端计价并请买家二次确认");
        err("QUOTE_EXPIRED_REPREVIEW_REQUIRED", 409, "结算预览单或议价单已超过有效期", "重新发起结算预览或重新申请商家报价");
        err("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", 409, "账号仍存在未完结订单、未结支付/退款或进行中售后，禁止自助注销", "提示用户先完结在途交易与售后单据后再申请注销");
        err("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE", 409, "绑定了商家或代发供应商身份的账号禁止直接自助注销", "先由管理员解除成员绑定或完成主体交接");
        err("LAST_ADMIN_CANNOT_BE_REMOVED", 409, "系统至少须保留一名启用的平台超级管理员（`ADMIN`）", "先授权新的平台管理员后再调整原管理员角色或状态");
        err("INVALID_REQUEST", 422, "请求 JSON 结构、字段长度、格式、枚举值或必填项未通过严格契约校验", "根据字段约束修正输入参数，原请求重试不会成功");
        err("MIXED_THRESHOLD_NOT_MET", 422, "同店混批商品未达到混批政策要求的最低总件数或最低总金额门槛", "提示买家凑单至混批门槛后再结算");
        err("MOQ_OR_STEP_INVALID", 422, "采购数量未达到起订量（MOQ）或不符合加购步长整数倍要求", "按商品 `minOrderQty` 与 `purchaseStep` 调整数量");
        err("CROSS_MERCHANT_CHECKOUT_FORBIDDEN", 422, "单笔结算预览或交易订单包含多个商家的商品（违反一单一卖家原则）", "按商家分组拆分为独立结算预览与订单提交");
        err("INVALID_STATE_TRANSITION", 422, "单据当前业务状态不允许执行该操作（如已取消订单付款、已完结售后重复裁决）", "刷新单据详情确认最新状态");
        err("REFUND_BUDGET_EXCEEDED", 422, "申请或确认的退款件数/金额超出订单剩余可退预算守恒上限", "核对订单已退金额与可退余额，防止超额退款");
        err("RATE_LIMITED", 429, "触发接口防刷或门店提货码防爆破限流保护", "按退避策略稍后重试，并核实输入提货码是否正确");
        err("PAYMENT_CHANNEL_NOT_ENABLED", 503, "当前环境未启用所请求的支付渠道或沙箱开关处于关闭状态", "检查 `/api/health` 披露的已启用支付方式或联系运维配置渠道凭证");
        err("WAYBILL_NOT_CONFIGURED", 503, "电子面单外部网关未配置（生产环境默认 fail-closed 阻断未配置调用）", "改用手工录入运单号发货，或由运维配置电子面单网关");
        err("LOGISTICS_NOT_CONFIGURED", 503, "物流轨迹外部查询网关未配置", "引导用户通过承运商官网凭运单号查询，或配置物流轨迹网关");
    }

    private static void err(String code, int status, String meaning, String advice) {
        ERROR_CODES.put(code, new ErrorDoc(status, meaning, advice));
    }
}
