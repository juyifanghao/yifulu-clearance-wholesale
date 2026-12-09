package com.yifulu.market.verification;

import static com.yifulu.market.verification.ApiDocumentationCatalog.*;

import java.util.*;

/**
 * 全部 114 个 HTTP 操作（80 个写命令 + 34 个专用读写路由）的业务文档注册表。
 */
final class ApiOperationDocs {
    private ApiOperationDocs() {
    }

    static void registerAll() {
        registerF01AuthAndIdentity();
        registerF02MerchantAndStorefront();
        registerF03RoleAndPermission();
        registerF04CatalogLifecycle();
        registerF05Wholesale();
        registerF06Clearance();
        registerF07Inventory();
        registerF08CartAndCheckout();
        registerF09Order();
        registerF10PaymentAndRefund();
        registerF11FulfillmentAndLogistics();
        registerF12AfterSales();
        registerF13FinanceAndInvoice();
        registerF14SupplierOpenApi();
        registerF15EvidenceAndMedia();
        registerF16SystemOpsAndSecurity();
        registerF17UnifiedQueryAndPublicRead();
    }

    private static void cmd(
            String name,
            String summary,
            String folder,
            String description,
            String auth,
            List<String> perms,
            List<String> constraints,
            List<String> errors,
            String dataDesc) {
        cmdEx(name, summary, folder, description, auth, perms, constraints, errors, dataDesc, null, null);
    }

    private static void cmdEx(
            String name,
            String summary,
            String folder,
            String description,
            String auth,
            List<String> perms,
            List<String> constraints,
            List<String> errors,
            String dataDesc,
            Map<String, Object> reqEx,
            Map<String, Object> respEx) {
        var mergedErrors = new ArrayList<String>();
        mergedErrors.add("UNAUTHORIZED");
        mergedErrors.add("INVALID_IDEMPOTENCY_KEY");
        mergedErrors.add("IDEMPOTENCY_CONFLICT");
        mergedErrors.add("DATABASE_RETRYABLE_CONFLICT");
        for (String e : errors) {
            if (!mergedErrors.contains(e)) {
                mergedErrors.add(e);
            }
        }
        registerOp(
                "POST",
                "/api/commands/" + name,
                new OperationDoc(
                        name.replace('.', '_'),
                        summary,
                        description,
                        folder,
                        auth,
                        perms,
                        "必填请求头 `Idempotency-Key`（1～100 字符）；同一调用方以相同幂等键与相同请求载荷重试时，经现时权限复核后原样返回已提交回执，不会重复产生业务副作用；同键异参返回 `409 IDEMPOTENCY_CONFLICT`。",
                        constraints,
                        mergedErrors,
                        dataDesc,
                        reqEx,
                        respEx));
    }

    private static void route(
            String method,
            String path,
            String opId,
            String summary,
            String folder,
            String description,
            String auth,
            List<String> perms,
            String idem,
            List<String> constraints,
            List<String> errors,
            String dataDesc,
            Map<String, Object> reqEx,
            Map<String, Object> respEx) {
        registerOp(
                method,
                path,
                new OperationDoc(
                        opId, summary, description, folder, auth, perms, idem, constraints, errors, dataDesc, reqEx,
                        respEx));
    }

    // ==================== 01 认证与账户管理 ====================
    private static void registerF01AuthAndIdentity() {
        route("POST", "/api/auth/register", "auth_register", "注册用户账号并签发会话", F01 + "/账号与会话",
                "创建新的平台用户账号并立即签发 Bearer 会话令牌，默认具备普通采购买家身份。",
                "公开接口（免 Bearer 令牌）", List.of(),
                "非幂等回执接口：登录名全局唯一，重复提交已注册登录名会返回 `422 LOGIN_ALREADY_EXISTS`（并发抢注返回 `409 UNIQUE_CLAIM_CONFLICT`）。",
                List.of("登录名需满足非空格式要求且不得使用系统保留账号前缀。", "密码满足最小安全长度要求，服务端仅存储单向密码学哈希。"),
                List.of("LOGIN_ALREADY_EXISTS", "UNIQUE_CLAIM_CONFLICT", "PC_STOREFRONT_DISABLED", "INVALID_JSON",
                        "INVALID_REQUEST", "RATE_LIMITED"),
                "返回新建用户 ID、平台角色列表与新签发的 Bearer 会话令牌。",
                Map.of("login", "buyer_hangzhou_01", "password", "StrongPass#2026"),
                Map.of("userId", "usr_01", "token", "tok_live_example", "platformRoles", List.of()));

        route("POST", "/api/auth/login", "auth_login", "账号密码登录", F01 + "/账号与会话",
                "校验登录名与密码并签发新的 Bearer 会话令牌；在生产模式下受密码登录开关策略约束。",
                "公开接口（免 Bearer 令牌）", List.of(),
                "每次成功调用均生成独立的新会话令牌，无命令回执。",
                List.of("已停用账号或密码错误统一返回 `401 INVALID_CREDENTIALS`（防止枚举账号状态）。", "连续错误尝试受服务端速率限制保护。"),
                List.of("INVALID_CREDENTIALS", "INVALID_JSON", "INVALID_REQUEST", "RATE_LIMITED"),
                "返回用户 ID、平台角色集合及 Bearer 会话令牌。",
                Map.of("login", "buyer_hangzhou_01", "password", "StrongPass#2026"),
                Map.of("userId", "usr_01", "token", "tok_live_example", "platformRoles", List.of()));

        route("POST", "/api/auth/wechat", "auth_wechat", "微信小程序授权登录", F01 + "/账号与会话",
                "使用新独立微信小程序前端获取的临时登录凭证 `code` 换取平台会话令牌，自动关联或创建买家账号并记录微信 OpenID（用于后续微信支付与发货信息同步）。",
                "公开接口（免 Bearer 令牌，服务端向微信网关核验 code）", List.of(),
                "微信临时 `code` 为一次性凭证，不可重放。",
                List.of("必须使用新独立小程序 AppID 产生的有效 `code`。", "微信登录通道未配置时返回 `503 WECHAT_PAY_NOT_CONFIGURED`。"),
                List.of("WECHAT_CODE_REJECTED", "ACCOUNT_DISABLED", "WECHAT_PAY_NOT_CONFIGURED", "INVALID_JSON",
                        "INVALID_REQUEST", "RATE_LIMITED"),
                "返回绑定微信身份的用户 ID、平台角色列表与会话令牌。",
                Map.of("code", "081aBcDe2fGhIj4kLmNo6pQrSt8uVwXy"),
                null);

        route("POST", "/api/auth/logout", "auth_logout", "退出当前登录会话", F01 + "/账号与会话",
                "立即吊销当前请求头携带的 Bearer 会话令牌，不影响该用户名下其他设备的独立会话。",
                "需要有效 Bearer 会话令牌", List.of(),
                "吊销后若再次携带同一旧令牌重试，会因会话已失效返回 `401 UNAUTHORIZED`。",
                List.of("操作者身份严格取自当前 Authorization 请求头。"),
                List.of("UNAUTHORIZED"),
                "返回 `{ \"loggedOut\": true }` 确认当前会话已销毁。",
                null,
                Map.of("loggedOut", true));

        route("GET", "/api/me", "auth_me", "获取当前登录用户与权限上下文", F01 + "/账号与会话",
                "读取当前会话所属账号的实时权限快照，包括可访问的工作空间、平台角色、平台权限码、所属商家列表及所属代发供应商列表。",
                "需要有效 Bearer 会话令牌", List.of(),
                "只读查询接口，安全可重复调用；每次均按最新授权版本号实时计算，权限被撤销后立即反映。",
                List.of("账号被停用后调用将返回 `403 ACCOUNT_DISABLED`。", "前端工作台切换商家或菜单显隐应以本接口返回值为准，服务端仍做最终鉴权。"),
                List.of("UNAUTHORIZED", "ACCOUNT_DISABLED"),
                "返回当前账号 ID、登录名、工作空间集合、平台与商家/供应商作用域明细。",
                null, null);

        cmdEx("identity.deleteAccount", "自助注销个人买家账号", F01 + "/账户安全",
                "买家主动申请注销当前个人账号，脱敏个人身份信息并一次性吊销该账号全部活跃登录会话。",
                "需要有效 Bearer 会话令牌（仅限本人账号）", List.of(),
                List.of(
                        "`confirmation` 字段必须精确传入大写确认词 `DELETE`。",
                        "已绑定商家成员或合作代发供应商身份的账号禁止自助注销。",
                        "存在未完结订单、待处理支付/退款或未结售后单时禁止注销，确保交易与财务审计链完整。"),
                List.of("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE", "ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                        "INVALID_REQUEST"),
                "返回已脱敏并停用的用户账号摘要；首次成功后原会话立即失效。",
                Map.of("confirmation", "DELETE"), null);
    }

    // ==================== 02 企业与商户管理 ====================
    private static void registerF02MerchantAndStorefront() {
        cmdEx("merchant.apply", "提交商家入驻申请", F02 + "/商家准入",
                "企业或个体工商户提交法定主体名称、主营类目与营业执照凭证申请入驻平台，进入待平台独立审核状态。",
                "需要有效 Bearer 会话令牌", List.of(),
                List.of("必须先通过 `evidence.upload`（用途 `QUALIFICATION`）上传资质文件并引用该凭证 ID。", "在 Mode-A 自营试点阶段受允许入驻模式门禁约束。"),
                List.of("FORBIDDEN", "INVALID_REQUEST", "VERSION_CONFLICT"),
                "返回处于待准入审核（`APPLIED`）状态的商家档案。",
                Map.of("legalName", "广州易富路服饰有限公司", "categories", List.of("APPAREL"), "qualificationRef",
                        "evi_qual_001"),
                null);

        cmd("merchant.resubmit", "驳回后重新提交商家入驻资料", F02 + "/商家准入",
                "入驻申请被驳回后，商家主账号更新经营类目或营业资质凭证并重新发起准入审核。",
                "需要有效 Bearer 会话令牌（仅限该商家主账号 `ownerId`）", List.of(),
                List.of("仅处于已驳回状态的商家档案允许重新提交。", "更新后的资质凭证必须归属当前申请人。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_MERCHANT_STATE", "INVALID_REQUEST"),
                "返回重新进入待准入审核（`APPLIED`）状态的商家档案。");

        cmdEx("merchant.review", "平台审核商家入驻申请", F02 + "/商家准入",
                "平台商家审核员独立审查入驻资质，决定通过或驳回，并在通过时核定合法收款主体标识（`payeeRef`）与卖家身份类型（自营/工厂/普通商行）。",
                "需要平台权限且须满足利益冲突回避（审核人不得为申请人本人或该商家成员）", List.of("platform.merchant.review"),
                List.of("审核人不能自审本人提交或本人任职的商家申请。", "通过时核定的 `sellerType` 必须符合当前运行环境允许的卖家类型列表。"),
                List.of("FORBIDDEN", "SELF_APPROVAL_FORBIDDEN", "NOT_FOUND", "INVALID_MERCHANT_STATE",
                        "INVALID_REQUEST"),
                "返回更新为已启用（`ACTIVE`）或已驳回（`REJECTED`）的商家档案。",
                Map.of("merchantId", "mer_001", "approve", true, "payeeRef", "COMPANY_MAIN_BANK", "reason",
                        "营业执照与对公账户核验一致", "sellerType", "SELF_OPERATED"),
                null);

        cmd("merchant.sellerType", "调整商家卖家身份类型", F02 + "/商家治理",
                "平台审核员变更已入驻商家的卖家标签（`SELF_OPERATED` 自营 / `FACTORY` 源头工厂 / `MERCHANT` 实力商行），并同步刷新公开店铺与目录投影。",
                "需要平台商家审核权限（独立于目标商家）", List.of("platform.merchant.review"),
                List.of("变更原因必填并写入不可篡改的审核记录快照。", "受当前站点配置的 `ALLOWED_SELLER_TYPES` 约束。"),
                List.of("FORBIDDEN", "SELF_APPROVAL_FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回更新卖家类型后的商家档案。");

        cmd("merchant.suspend", "暂停商家经营资格", F02 + "/商家治理",
                "平台风控或运营人员暂停违规或资质到期商家的经营资格，阻断新增挂牌上架与新订单交易。",
                "需要平台商家审核权限", List.of("platform.merchant.review"),
                List.of("暂停后已有在途已付订单仍须按履约与售后规则完结，不会静默抹除历史责任。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_MERCHANT_STATE"),
                "返回已暂停（`SUSPENDED`）状态的商家档案。");

        cmd("merchant.restore", "恢复已暂停商家经营资格", F02 + "/商家治理",
                "商家完成整改复核后，由平台审核员恢复其正常经营状态。",
                "需要平台商家审核权限", List.of("platform.merchant.review"),
                List.of("仅处于暂停状态的商家可恢复，且必须填写恢复原因留痕。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_MERCHANT_STATE"),
                "返回恢复为正常（`ACTIVE`）状态的商家档案。");

        cmd("merchant.storefront", "保存商家店铺主页配置", F02 + "/店铺与自提网点",
                "创建或更新商家的公开店铺名称、品牌 Logo 凭证、店铺简介、客服电话及默认自提地址。",
                "需要目标商家的店铺编辑权限", List.of("merchant.shop.edit"),
                List.of("商家必须处于正常启用状态。", "引用的 Logo 凭证须为已上传的有效图片凭证。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回最新保存的店铺主页配置（`Storefront`）。");

        cmd("merchant.pickupPointCreate", "新增商家门店自提网点", F02 + "/店铺与自提网点",
                "为商家新增线下门店或仓库自提网点，供买家在支持自提（`PICKUP`）的商品结算时选择。",
                "需要目标商家店铺编辑、发货或自提核销权限之一",
                List.of("merchant.shop.edit", "merchant.order.ship", "merchant.pickup.verify"),
                List.of("新建网点默认处于启用状态，公开店铺与商品详情页仅披露启用中的自提网点。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回新建的自提网点档案（`PickupPoint`）。");

        cmd("merchant.pickupPointUpdate", "修改或启停商家门店自提网点", F02 + "/店铺与自提网点",
                "修改既有门店自提网点的名称、地址、联系电话、营业时间或启用状态。",
                "需要网点所属商家的店铺、发货或自提核销权限",
                List.of("merchant.shop.edit", "merchant.order.ship", "merchant.pickup.verify"),
                List.of("停用自提网点不会篡改已成单历史订单中的自提地址快照，但会拦截尚未成单的结算预览下单。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST", "VERSION_CONFLICT"),
                "返回更新后的自提网点档案。");
    }

    // ==================== 03 角色与权限管理 ====================
    private static void registerF03RoleAndPermission() {
        cmd("merchant.member", "设置商家成员预设角色", F03 + "/成员与角色绑定",
                "商家管理员添加、修改或移除本店员工的商家预设角色集合，变更后实时递增该用户的权限修订号。",
                "需要目标商家的员工管理权限", List.of("merchant.staff.manage"),
                List.of("不允许移除或降权商家所有者本人的核心归属关系。", "角色变更立即在 `/api/me` 与后续接口鉴权中生效。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回更新成员表后的商家档案。");

        cmd("role.create", "创建自定义角色定义", F03 + "/角色定义",
                "在平台作用域（`PLATFORM`）或指定商家作用域（`MERCHANT`）下创建包含受控权限码集合的角色定义。",
                "平台角色需 `ADMIN`；商家角色需对应商家的 `merchant.staff.manage` 且不得超出自身持有权限",
                List.of("ADMIN", "merchant.staff.manage"),
                List.of("权限码必须全部来自服务端 `PermissionCatalog` 白名单，且前缀必须与 `scopeType` 一致（防止跨作用域提权）。"),
                List.of("FORBIDDEN", "PRIVILEGE_ESCALATION_FORBIDDEN", "ROLE_CODE_CONFLICT", "INVALID_REQUEST"),
                "返回新建的角色定义（`RoleDefinition`）。");

        cmd("role.update", "更新自定义角色权限或启用状态", F03 + "/角色定义",
                "修改自定义角色的名称、权限码集合或启用状态；系统内置预设角色受不可变保护。",
                "平台角色需 `ADMIN`；商家角色需对应商家的 `merchant.staff.manage`",
                List.of("ADMIN", "merchant.staff.manage"),
                List.of("系统预设角色禁止篡改或停用。", "停用角色后，绑定该角色的所有成员立即失去由该角色授予的权限。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回更新后的角色定义。");

        cmd("role.binding", "绑定或解绑用户角色", F03 + "/成员与角色绑定",
                "将指定角色授予目标用户或撤销绑定，支持平台级与单商家租户级作用域隔离。",
                "平台绑定需 `ADMIN`；商家绑定需目标商家的 `merchant.staff.manage`",
                List.of("ADMIN", "merchant.staff.manage"),
                List.of("禁止通过解除绑定导致系统失去最后一名有效 `ADMIN`。", "撤权后原会话无需重新登录即刻失去对应接口访问权。"),
                List.of("FORBIDDEN", "NOT_FOUND", "LAST_ADMIN_CANNOT_BE_REMOVED", "INVALID_REQUEST"),
                "返回更新后的角色绑定记录（`RoleBinding`）。");

        cmd("platform.roles", "设置用户平台内置角色", F03 + "/平台账号治理",
                "平台超级管理员直接维护非超级管理员用户账号的平台预设角色集合（`REVIEWER`、`FINANCE`、`SUPPORT`）。",
                "仅限平台超级管理员（`ADMIN`）", List.of("ADMIN"),
                List.of("不允许通过本接口直接变更持有 `ADMIN` 身份的账号（返回 `422 ADMIN_CANNOT_BE_CHANGED_HERE`）。"),
                List.of("FORBIDDEN", "NOT_FOUND", "ADMIN_CANNOT_BE_CHANGED_HERE", "INVALID_REQUEST"),
                "返回更新平台角色后的用户账号信息。");

        cmd("platform.userStatus", "启用或停用平台用户账号", F03 + "/平台账号治理",
                "平台超级管理员冻结违规账号或恢复已冻结账号，必须登记治理原因以备审计。",
                "仅限平台超级管理员（`ADMIN`）", List.of("ADMIN"),
                List.of("严禁停用本人账号（`SELF_DISABLE_FORBIDDEN`）或直接停用 `ADMIN` 账号（`ADMIN_CANNOT_BE_CHANGED_HERE`）。",
                        "停用后该账号的所有在途会话访问受保护接口均会被 `403 ACCOUNT_DISABLED` 拦截。"),
                List.of("FORBIDDEN", "SELF_DISABLE_FORBIDDEN", "NOT_FOUND", "ADMIN_CANNOT_BE_CHANGED_HERE"),
                "返回更新启用状态后的用户账号信息。");
    }

    // ==================== 04 商品与类目管理 ====================
    private static void registerF04CatalogLifecycle() {
        cmd("category.save", "创建或更新平台商品类目", F04 + "/类目配置",
                "平台类目运营维护全局标准商品类目编码、中文名称、父级类目、适用板块（清仓/批发）、排序权重与启用状态。",
                "需要平台目录管理权限", List.of("platform.catalog.manage"),
                List.of("类目为全站共享字典，按 `code` 幂等创建或更新。", "`scenes` 至少指定一个合法交易板块（`CLEARANCE` 或 `WHOLESALE`）。"),
                List.of("FORBIDDEN", "INVALID_REQUEST"),
                "返回保存后的商品类目定义（`Category`）。");

        cmd("listing.resubmit", "商品修订后重新提交上架审核", F04 + "/商品审核与上下架",
                "挂牌被驳回或下架修订后，商家将其重新提交至平台审核队列。",
                "清仓挂牌需 `merchant.clearance.edit`；批发挂牌需 `merchant.wholesale.edit`",
                List.of("merchant.clearance.edit", "merchant.wholesale.edit"),
                List.of("所属商家必须处于正常经营状态，且关联库存或批次未失效。"),
                List.of("FORBIDDEN", "NOT_FOUND", "MERCHANT_NOT_ACTIVE", "INVALID_LISTING_STATE"),
                "返回处于待审核（`PENDING_REVIEW`）状态的目录挂牌记录（`Listing`）。");

        cmdEx("listing.review", "平台独立审核商品挂牌", F04 + "/商品审核与上下架",
                "平台商品审核员按挂牌所属场景（清仓或批发）审查商品披露、资质与定价合规性，核对内容版本号（`expectedContentVersion`）后批准上架或驳回。",
                "清仓需 `platform.clearance.review`；批发需 `platform.wholesale.review`（且须与商家保持利益冲突独立）",
                List.of("platform.clearance.review", "platform.wholesale.review"),
                List.of(
                        "`expectedContentVersion` 必须等于挂牌当前内容版本，防止审核期间商家改价或盘点找回件导致“审旧上新”。",
                        "存在来源未明待成色复审找回件的清仓挂牌必须人工核实披露后方可批准。",
                        "审核当时的完整商品与供应商成本快照将固化写入 `ReviewRecord`。"),
                List.of("FORBIDDEN", "SELF_APPROVAL_FORBIDDEN", "NOT_FOUND", "CONTENT_VERSION_CONFLICT",
                        "INVALID_LISTING_STATE"),
                "返回更新为已发布（`PUBLISHED`）或已驳回（`REJECTED`）的挂牌记录，并同步公开检索投影。",
                Map.of("listingId", "lst_ws_001", "approve", true, "expectedContentVersion", 1, "reason",
                        "阶梯价与实拍图合规，准予上架"),
                null);

        cmd("listing.suspend", "下架已发布商品挂牌", F04 + "/商品审核与上下架",
                "商家主动下架商品或平台目录管理员强制下架违规商品，下架后立即从公开商城目录移除，不影响已成单历史交易快照。",
                "所属场景商家编辑权限或平台 `platform.catalog.manage`",
                List.of("merchant.clearance.edit", "merchant.wholesale.edit", "platform.catalog.manage"),
                List.of("下架原因必填；下架后买家进货车中对应条目将标记为不可结算，但历史已购买家仍可通过订单快照访问商品图片。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_LISTING_STATE"),
                "返回已下架（`SUSPENDED`）的挂牌记录。");
    }

    private static Map<String, Object> ex(Object... pairs) {
        var map = new LinkedHashMap<String, Object>();
        for (int i = 0; i < pairs.length; i += 2) {
            map.put((String) pairs[i], pairs[i + 1]);
        }
        return Collections.unmodifiableMap(map);
    }

    // ==================== 05 批发交易 ====================
    private static void registerF05Wholesale() {
        cmdEx("wholesale.create", "创建批发商品（SKU）并初始化挂牌", F05 + "/批发商品管理",
                "商家发布支持阶梯批发价、起订量（MOQ）、加购步长及可选同店混批组的批发 SKU，同时原子初始化库存聚合与待审目录挂牌。",
                "需要目标商家的批发创建权限", List.of("merchant.wholesale.create"),
                List.of(
                        "阶梯价（`tiers`）按起批数量递增且单价均为正整数分，服务端是唯一计价权威。",
                        "若选择代发履约（`SUPPLIER_DROPSHIP`），必须绑定本店启用中的合作供应商且配送方式仅限快递（`SHIP`）。",
                        "新建后需经 `listing.review` 独立审核通过方对买家公开销售。"),
                List.of("FORBIDDEN", "INVALID_REQUEST", "UNIQUE_CLAIM_CONFLICT"),
                "返回新建的批发商品聚合快照（`WholesaleOffer`）。",
                ex(
                        "merchantId", "mer_self_001",
                        "spuId", "spu_hoodie_2026",
                        "skuCode", "HD-BLK-XL",
                        "title", "380g重磅纯棉连帽卫衣 黑色 XL",
                        "category", "APPAREL",
                        "unit", "件",
                        "minOrderQty", 10,
                        "purchaseStep", 5,
                        "tiers",
                        List.of(Map.of("threshold", 10, "unitPriceCents", 4500),
                                Map.of("threshold", 50, "unitPriceCents", 3900)),
                        "mixedGroupId", "",
                        "stock", 500,
                        "deliveryMethods", List.of("SHIP", "PICKUP"),
                        "deliveryFeeCents", 1500,
                        "description", "紧密赛络纺不起球，支持门店自提与大货发运",
                        "images", List.of("evi_img_001"),
                        "specs", Map.of("颜色", "黑色", "尺码", "XL"),
                        "fulfillmentMode", "COMPANY_WAREHOUSE"),
                null);

        cmd("wholesale.revise", "修订批发商品资料与履约配置", F05 + "/批发商品管理",
                "基于乐观锁版本号修改批发商品标题、图文说明、规格属性、运费、交付方式或代发供应商信息，并推进挂牌内容版本重新进入待审状态。",
                "需要目标商家的批发编辑权限", List.of("merchant.wholesale.edit"),
                List.of("传入的 `expectedVersion` 必须匹配当前批发商品版本。", "修订内容后内容版本号递增，防止未经复审的新内容直接曝光，且不影响已下单快照。"),
                List.of("FORBIDDEN", "NOT_FOUND", "VERSION_CONFLICT", "INVALID_REQUEST"),
                "返回修订后的批发商品详情。");

        cmd("wholesale.reprice", "调整批发商品起订量、步长与阶梯价", F05 + "/批发商品管理",
                "商家在不改动图文披露的前提下更新批发 SKU 的起订量、加购步长和阶梯单价；若买家已生成旧价结算预览，下单时将强制拦截并要求按新价二次确认。",
                "需要目标商家的批发编辑权限", List.of("merchant.wholesale.edit"),
                List.of("各阶梯单价必须为正整数分且阈值合法。", "已成交订单锁定下单时价格快照，不受后续改价影响。"),
                List.of("FORBIDDEN", "NOT_FOUND", "VERSION_CONFLICT", "INVALID_REQUEST"),
                "返回更新阶梯价后的批发商品详情。");

        cmd("wholesale.mixed", "创建店铺批发混批门槛策略", F05 + "/混批策略",
                "为商家创建同店跨 SKU 混批规则，支持按总件数（`QUANTITY`）或总货款金额分（`AMOUNT`）设定门槛，并可配置满混批后是否豁免单 SKU 起订量。",
                "需要目标商家的批发创建权限", List.of("merchant.wholesale.create"),
                List.of("当 `thresholdType=QUANTITY` 时必须指定统一的计量单位 `quantityUnit`，关联该混批组的各 SKU 单位须一致。",
                        "即使豁免单 SKU 起订量，单 SKU 的 `purchaseStep` 步长约束仍然生效。"),
                List.of("FORBIDDEN", "INVALID_REQUEST"),
                "返回新建的混批策略（`MixedBatchPolicy`），其 `id` 可绑定至批发商品的 `mixedGroupId`。");
    }

    // ==================== 06 企业清仓 ====================
    private static void registerF06Clearance() {
        cmd("clearance.create", "创建企业清仓批次并初始化挂牌", F06 + "/清仓批次管理",
                "商家创建整批打包（`TAKE_ALL`）或按件拆零（`PIECE`）的企业尾货/资产清仓批次，强制录入成色、瑕疵、所在地、交接与售后条款等结构化披露清单。",
                "需要目标商家的清仓创建权限", List.of("merchant.clearance.create"),
                List.of("整批销售（`TAKE_ALL`）在库存上固定表现为 1 个不可拆分批次销售单位，总价即为整批一口价，绝不重复乘以内部资产台数。",
                        "必须包含至少 1 条资产清单明细与至少 1 张实拍凭证图片。"),
                List.of("FORBIDDEN", "INVALID_REQUEST"),
                "返回新建的清仓批次聚合（`ClearanceLot`）。");

        cmd("clearance.revise", "修订企业清仓批次披露与价格", F06 + "/清仓批次管理",
                "基于乐观锁版本更新清仓批次的标题、一口价、议价开关、有效期、成色瑕疵披露或履约方式，推进内容版本并重新进入待审。",
                "需要目标商家的清仓编辑权限", List.of("merchant.clearance.edit"),
                List.of("已被订单锁定或售出的不可补货清仓批次受状态约束。", "修订会使关联旧版未成单报价单在下单时被版本绑定检查拦截。"),
                List.of("FORBIDDEN", "NOT_FOUND", "VERSION_CONFLICT", "INVALID_REQUEST"),
                "返回修订后的清仓批次详情。");

        cmd("quotation.request", "买家发起清仓批次议价询单", F06 + "/清仓议价",
                "针对开启可议价（`negotiable=true`）的已上架清仓批次，采购买家提交期望采购数量与议价留言。",
                "需要有效 Bearer 会话令牌（买方提交本人议价请求）", List.of(),
                List.of("整批（`TAKE_ALL`）清仓询价数量固定为 `1`。", "仅已发布且未过期的可议价清仓批次允许发起询价。"),
                List.of("FORBIDDEN", "NOT_FOUND", "NEGOTIATION_DISABLED", "LISTING_EXPIRED", "INVALID_REQUEST"),
                "返回处于待商家报价（`REQUESTED`）状态的议价单（`Quotation`）。");

        cmd("quotation.issue", "商家回复并签发清仓正式报价", F06 + "/清仓议价",
                "商家针对买家的清仓询价单给出正式货款总价（整数分）与报价截止有效期，绑定当前清仓批次版本。",
                "需要批次所属商家的报价回复权限", List.of("merchant.quote.reply"),
                List.of("签发报价本身不预占库存；买家接受报价并通过 `checkout.preview` -> `order.place` 成单时才原子预占库存。"),
                List.of("FORBIDDEN", "SELF_APPROVAL_FORBIDDEN", "NOT_FOUND", "INVALID_QUOTE_STATE", "INVALID_REQUEST"),
                "返回已签发报价（`ISSUED`）状态的议价单。");

        cmd("quotation.accept", "买家确认接受商家清仓报价", F06 + "/清仓议价",
                "买家在报价有效期内确认接受商家签发的清仓报价，确认后可携带 `quotationId` 发起结算预览与下单。",
                "需要有效 Bearer 会话令牌（仅限询价买家本人）", List.of(),
                List.of("已过期或非 `ISSUED` 状态的报价单无法接受，返回 `422 QUOTE_EXPIRED_OR_UNAVAILABLE`。"),
                List.of("FORBIDDEN", "NOT_FOUND", "QUOTE_EXPIRED_OR_UNAVAILABLE", "CONTENT_VERSION_CONFLICT"),
                "返回已接受（`ACCEPTED`）状态的议价单。");

        cmd("quotation.withdraw", "撤回清仓议价或报价单", F06 + "/清仓议价",
                "询价买家本人或所属商家报价员在报价尚未转成正式订单前主动关闭撤回该议价单。",
                "询价单所有者本人或所属商家 `merchant.quote.reply`", List.of("merchant.quote.reply"),
                List.of("已关联生成正式交易订单（`CONSUMED`）的报价单不可撤回。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_QUOTE_STATE"),
                "返回已撤回关闭（`WITHDRAWN`）状态的议价单。");

        cmd("appointment.request", "买家申请清仓现场看货预约", F06 + "/现场看货预约",
                "大宗清仓采购前，买家针对已发布清仓批次提交期望看货时间与联络说明，申请到仓/到店实地验看尾货实物。",
                "需要有效 Bearer 会话令牌", List.of(),
                List.of("预约看货仅作为线下验货协同记录，不锁定线上清仓批次库存。"),
                List.of("FORBIDDEN", "NOT_FOUND", "OUT_OF_STOCK", "INVALID_REQUEST"),
                "返回待商家回复（`REQUESTED`）状态的看货预约单（`Appointment`）。");

        cmd("appointment.reply", "商家回复确认或婉拒看货预约", F06 + "/现场看货预约",
                "商家处理买家的现场看货申请，确认接待安排或说明无法接待原因。",
                "需要所属商家 `merchant.quote.reply` 或 `merchant.clearance.edit` 权限",
                List.of("merchant.quote.reply", "merchant.clearance.edit"),
                List.of("仅待处理（`REQUESTED`）预约单可回复，已回复或已取消单据返回 `422 APPOINTMENT_ALREADY_REPLIED`。"),
                List.of("FORBIDDEN", "NOT_FOUND", "MERCHANT_NOT_ACTIVE", "APPOINTMENT_ALREADY_REPLIED"),
                "返回已确认（`ACCEPTED`）或已拒绝（`REJECTED`）的看货预约单。");

        cmd("appointment.cancel", "取消现场看货预约", F06 + "/现场看货预约",
                "预约买家本人或商家运营人员取消尚未结束的看货预约。",
                "预约单买家本人，或所属商家 `merchant.quote.reply` / `merchant.clearance.edit`",
                List.of("merchant.quote.reply", "merchant.clearance.edit"),
                List.of("终态预约单不可重复取消。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_APPOINTMENT_STATE"),
                "返回已取消（`CANCELLED`）状态的看货预约单。");
    }

    // ==================== 07 库存管理 ====================
    private static void registerF07Inventory() {
        cmd("inventory.adjust", "商家手工调整本地可售库存", F07 + "/日常库存管理",
                "商家库管基于当前库存乐观锁版本对本地在库数量（`onHand`）执行正负增减调整，并强制登记调整原因用于审计。",
                "需要库存所属商家的库存调整权限", List.of("merchant.inventory.adjust"),
                List.of("调整后在库总量不得低于当前已被未结订单锁定的预占数量（`reserved`，违反返回 `CANNOT_REMOVE_RESERVED_STOCK`）。",
                        "不可补货的清仓整批批次在售出或受限状态下禁止违规虚增库存。"),
                List.of("FORBIDDEN", "NOT_FOUND", "VERSION_CONFLICT", "CANNOT_REMOVE_RESERVED_STOCK",
                        "INVALID_REQUEST"),
                "返回调整后的库存聚合快照（`InventoryItem`），并同步更新目录检索可售库存投影。");

        cmd("inventory.recordLegacyStocktake", "登记历史遗留清仓实物盘点结果（已退役）", F07 + "/历史库存与返仓核实",
                "历史清仓实物盘点兼容流程已随 V2 关系型底座退役；本命令仅保留路由与独立仲裁鉴权，放行后在业务层一律明确拒绝。",
                "需要平台售后裁决权限（且与原订单买卖双方利益独立）", List.of("platform.aftersales.decide"),
                List.of("无历史遗留清仓库存需要盘点核实，授权调用固定返回 `422 NO_LEGACY_STOCK_REVIEW`。"),
                List.of("FORBIDDEN", "SELF_ARBITRATION_FORBIDDEN", "NOT_FOUND", "NO_LEGACY_STOCK_REVIEW",
                        "INVALID_REQUEST"),
                "已退役命令不产生写入，授权调用返回明确业务拒绝。");

        cmd("inventory.verifyLegacyFulfillment", "核实历史清仓关联订单实物履约（已退役）", F07 + "/历史库存与返仓核实",
                "历史清仓关联订单实物履约核实兼容流程已退役；本命令仅保留路由与独立仲裁鉴权，放行后在业务层一律明确拒绝。",
                "需要平台售后裁决权限", List.of("platform.aftersales.decide"),
                List.of("无待核实的历史清仓履约阻塞记录，授权调用固定返回 `422 NO_PENDING_LEGACY_FULFILLMENT`。"),
                List.of("FORBIDDEN", "SELF_ARBITRATION_FORBIDDEN", "NOT_FOUND", "NO_PENDING_LEGACY_FULFILLMENT"),
                "已退役命令不产生写入，授权调用返回明确业务拒绝。");

        cmd("inventory.verifyLegacyRestockUnit", "按单件实物核销历史售后返仓额度（已退役）", F07 + "/历史库存与返仓核实",
                "历史清仓逐件返仓额度核销兼容流程已退役；本命令仅保留路由与独立仲裁鉴权，放行后在业务层一律明确拒绝。",
                "需要平台售后裁决权限", List.of("platform.aftersales.decide"),
                List.of("无冻结的历史返仓来源售后单，授权调用固定返回 `422 NOT_LEGACY_RESTOCK_SOURCE`。"),
                List.of("FORBIDDEN", "SELF_ARBITRATION_FORBIDDEN", "NOT_FOUND", "NOT_LEGACY_RESTOCK_SOURCE",
                        "INVALID_REQUEST"),
                "已退役命令不产生写入，授权调用返回明确业务拒绝。");
    }

    // ==================== 08 购物车与结算 ====================
    private static void registerF08CartAndCheckout() {
        cmd("cart.change", "单品变更批发进货车", F08 + "/批发进货车",
                "采购买家对批发进货车中的单个挂牌设置目标数量（`quantity=0` 表示移除）及勾选结算状态，并记录当前所见挂牌版本。",
                "需要有效 Bearer 会话令牌（仅操作本人进货车）", List.of(),
                List.of("仅已发布的批发（`WHOLESALE`）商品支持加入进货车；清仓批次直接返回 `422 CLEARANCE_DIRECT_BUY_ONLY`。",
                        "正数数量须满足单品步长与库存基本校验。"),
                List.of("FORBIDDEN", "NOT_FOUND", "VERSION_CONFLICT", "CLEARANCE_DIRECT_BUY_ONLY",
                        "INVALID_PURCHASE_STEP", "INVALID_REQUEST"),
                "返回更新后的买家进货车聚合（`Cart`）。");

        cmdEx("cart.batchChange", "多规格原子批量变更批发进货车", F08 + "/批发进货车",
                "支持买家在批发多规格弹窗或进货车列表一次性提交多个 SKU 的绝对数量、增减差值（`delta`）或勾选状态变更；单事务内全部校验通过才提交，任一规格失效则整批零写入回滚。",
                "需要有效 Bearer 会话令牌（仅操作本人进货车）", List.of(),
                List.of("单次批处理内任一 `listingId` 下架、非批发商品或步长非法时，整批原子回滚。", "可选传入 `expectedVersion` 防止多端并发覆盖进货车。"),
                List.of("FORBIDDEN", "NOT_FOUND", "VERSION_CONFLICT", "CLEARANCE_DIRECT_BUY_ONLY",
                        "BELOW_MINIMUM", "INVALID_PURCHASE_STEP", "INVALID_CART_MUTATION", "INVALID_REQUEST"),
                "返回批量变更后的完整进货车聚合。",
                Map.of("items", List.of(
                        Map.of("listingId", "lst_ws_001", "delta", 10, "selected", true),
                        Map.of("listingId", "lst_ws_002", "delta", 15, "selected", true))),
                null);

        cmdEx("checkout.preview", "生成服务端权威结算预览", F08 + "/结算预览",
                "在正式下单前由服务端统一重算商品阶梯单价、同店混批门槛、起订量/步长、运费及合法收款主体，生成带短期有效期的结算预览快照（`CheckoutQuote`）。不预占实际库存。",
                "需要有效 Bearer 会话令牌（禁止购买本人所属商家的商品）", List.of(),
                List.of(
                        "一单一卖家、一单一板块红线：单次预览的所有选购项必须属于同一启用商家与同一交易板块（违反分别返回 `ONE_MERCHANT_PER_ORDER` / `ONE_SCENE_PER_ORDER`）。",
                        "服务端是唯一计价权威，请求体不接受任何客户端单价字段；预览同时锁定商品 `contentVersion`、价格与自提网点版本。",
                        "选择门店自提（`PICKUP`）时必须传入目标商家当前启用中的 `pickupPointId`；选择快递（`SHIP`）时必须提供完整收货人、电话与详细地址。"),
                List.of("ONE_MERCHANT_PER_ORDER", "ONE_SCENE_PER_ORDER", "MIXED_THRESHOLD_NOT_MET", "BELOW_MINIMUM",
                        "INVALID_PURCHASE_STEP", "OUT_OF_STOCK", "CART_CHANGED_REPREVIEW", "INVALID_REQUEST"),
                "返回结算预览单（含锁定的行级计价依据 `pricingBreakdown`、商品与运费总额分及预览过期时间）。",
                Map.of(
                        "selections", List.of(Map.of("listingId", "lst_ws_001", "quantity", 20)),
                        "delivery",
                        Map.of("method", "SHIP", "receiver", "张采购", "phone", "13800138000", "address",
                                "浙江省杭州市滨江区江南大道100号"),
                        "fromCart", true),
                null);
    }

    // ==================== 09 订单管理 ====================
    private static void registerF09Order() {
        cmdEx("order.place", "创建采购订单", F09 + "/采购订单",
                "根据服务端生成的有效结算预览（`checkoutQuoteId`）正式创建交易订单，在同一数据库事务内复核商品/价格/网点版本及 `fromCart=true` 时的进货车选中数量覆盖未漂移、原子预占本地可售库存，并按成交件数精确扣减进货车（保留并发新增差额）。",
                "需要有效 Bearer 会话令牌（仅限结算预览所属买家本人）", List.of(),
                List.of(
                        "若预览生成后卖家调整了阶梯价、混批门槛、披露内容或停用了所选自提网点，服务端将拒绝成单并返回 `409 CHECKOUT_CHANGED_REPREVIEW`，要求买家重新预览确认新价格。",
                        "若从进货车结算（`fromCart=true`）且进货车中待结算商品被减量、移除或取消勾选，服务端将拒绝成单且不预占库存，返回 `409 CART_CHANGED_REPREVIEW` 要求客户端同步进货车并二次确认或返回进货车。",
                        "客户端绝不能提交单价覆盖服务端计价结果；成单后固化商品成交披露快照、卖家身份与初始化行级退款预算守恒池。",
                        "订单创建后进入待支付（`PENDING_PAYMENT`）状态，超时未付将由后台任务安全核实后释放预占库存。"),
                List.of("CHECKOUT_QUOTE_EXPIRED", "CHECKOUT_CHANGED_REPREVIEW", "CART_CHANGED_REPREVIEW",
                        "MERCHANT_NOT_ACTIVE", "OUT_OF_STOCK", "NOT_FOUND", "VERSION_CONFLICT"),
                "返回新建的买家交易订单详情（`TradeOrderResponseDTO`，金额单位均为整数分）。",
                Map.of("checkoutQuoteId", "chk_quote_001"),
                null);

        cmdEx("order.cancel", "买家主动取消未支付订单", F09 + "/采购订单",
                "买家在订单尚未产生有效支付事实或在途渠道扣款前主动取消订单，并在安全前提下释放该订单锁定的预占库存。",
                "需要有效 Bearer 会话令牌（仅限订单买家本人）", List.of(),
                List.of(
                        "仅处于 `PENDING_PAYMENT` 且未发起在途渠道预付/水单核验的订单允许直接取消；已进入 `CLOSING` 或已实付的订单返回 `422 ORDER_NOT_CANCELLABLE`。",
                        "已支付订单不可取消，须走售后退款流程。"),
                List.of("FORBIDDEN", "NOT_FOUND", "ORDER_NOT_CANCELLABLE", "VERSION_CONFLICT"),
                "返回已取消关闭（`CANCELLED`）状态的交易订单详情。",
                Map.of("orderId", "ord_001"),
                null);
    }

    // ==================== 10 支付与退款 ====================
    private static void registerF10PaymentAndRefund() {
        cmdEx("payment.create", "创建订单支付单", F10 + "/支付指令",
                "针对处于待支付状态的采购订单创建支付指令单（支持 `WECHAT` 微信支付、`BANK` 对公银行转账，以及非生产测试环境受控的 `TEST` 通道）。创建支付单仅代表支付意图，不等于已收款。",
                "需要有效 Bearer 会话令牌（仅限订单买家本人）", List.of(),
                List.of(
                        "支付金额与合法收款主体（`payeeRef`）完全继承自服务端权威订单，禁止跨订单合单支付。",
                        "在当前自营模式边界下，对公银行转账仅对满足收款主体规则的订单开放；所选渠道未开启时返回 `503 PAYMENT_CHANNEL_NOT_ENABLED`。"),
                List.of("PAYMENT_CHANNEL_NOT_ENABLED", "FORBIDDEN", "NOT_FOUND", "ORDER_NOT_PAYABLE", "ORDER_EXPIRED"),
                "返回待付款（`PENDING`）状态的支付单（`PaymentOrder`），内含水单提交截止时间等时限信息。",
                Map.of("orderId", "ord_001", "channel", "WECHAT"),
                null);

        cmdEx("payment.voucher", "提交对公银行转账水单凭证", F10 + "/对公转账",
                "买家完成线下对公银行汇款后，上传银行回单截图凭证并关联至 `BANK` 渠道支付单，顺延订单核款保护期等待平台财务核验真实银行流水。",
                "需要有效 Bearer 会话令牌（仅限支付单所属买家本人）", List.of(),
                List.of(
                        "上传银行水单图片**绝不等于收款成功**，订单在财务核验到账事实前保持未付不可发货状态。",
                        "`evidenceIds` 必须引用本人上传的 `PAYMENT` 用途凭证。"),
                List.of("FORBIDDEN", "NOT_FOUND", "BANK_PAYMENT_NOT_PENDING", "ORDER_NOT_PAYABLE", "ORDER_EXPIRED",
                        "INVALID_REQUEST"),
                "返回待财务核验（`SUBMITTED`）状态的银行水单记录（`PaymentVoucher`）。",
                Map.of("paymentId", "pay_001", "evidenceIds", List.of("evi_voucher_001"), "payerNote", "尾号8829招行公户汇出"),
                null);

        cmdEx("payment.verifyBank", "平台财务核验对公银行水单", F10 + "/对公转账",
                "平台财务对照真实对公银行进账单核验买家提交的水单凭证：核实实收金额与收款专户无误后确认入账（订单主状态转 `ACTIVE`、`paymentState` 转 `PAID` 并按需拆分代发派单），或核实未到账予以驳回。",
                "需要平台支付核验权限（且与订单买卖双方独立）", List.of("platform.payment.verify"),
                List.of(
                        "核准通过时，`amountCents` 与 `payeeRef` 必须与订单应付金额及合法收款专户严格一致，且银行流水号 `bankReference` 全局唯一防重。",
                        "若订单包含合作供应商代发商品，确认收款会在同一链路内生成隔离的供应商代发派单（`FulfillmentDispatch`）。"),
                List.of("FORBIDDEN", "MAKER_CHECKER_REQUIRED", "NOT_FOUND", "UNIQUE_CLAIM_CONFLICT",
                        "VOUCHER_ALREADY_REVIEWED", "ORDER_NOT_PAYABLE", "INVALID_REQUEST"),
                "返回更新支付状态后的财务视角订单详情（`FinanceOrderResponseDTO`）。",
                Map.of("voucherId", "vch_001", "approve", true, "amountCents", 90000, "payeeRef", "COMPANY_MAIN_BANK",
                        "bankReference", "CMB20261130000188", "receivedAt", "2026-11-30T06:30:00Z", "note", "公户实收核对无误"),
                null);

        cmd("payment.claimBank", "平台财务无水单直认银行到账流水", F10 + "/对公转账",
                "当买家已完成银行对公打款但未及时在前端上传水单图片时，平台财务凭银行实收流水号直接为对应订单认领入账。",
                "需要平台支付核验权限", List.of("platform.payment.verify"),
                List.of("银行流水号 `bankReference` 强制唯一认领，防止一笔进账重复认领两笔订单。",
                        "若该订单已因超时关闭，迟到款将将订单置为 `PAYMENT_EXCEPTION`（`CAPTURED_EXCEPTION`）留痕，以便后续走 `payment.reverseLate` 冲正退款。"),
                List.of("FORBIDDEN", "MAKER_CHECKER_REQUIRED", "NOT_FOUND", "UNIQUE_CLAIM_CONFLICT",
                        "ORDER_NOT_PAYABLE", "INVALID_REQUEST"),
                "返回更新后的支付单（`PaymentOrder`）。");

        cmd("payment.closeUnpaid", "平台财务核实未到账后关闭超期银行支付单", F10 + "/对公转账",
                "针对进入 `CLOSING` 待核实状态的超期对公支付订单，财务核对银行流水确认确实未收款后登记核查单号，安全关闭订单并释放预占库存。",
                "需要平台支付核验权限", List.of("platform.payment.verify"),
                List.of("未知外部结果严禁自动放库存；仅在核实未到账且无待审水单时允许关单释放库存。"),
                List.of("FORBIDDEN", "NOT_FOUND", "ORDER_NOT_CANCELLABLE"),
                "返回关闭后的财务订单详情（`FinanceOrderResponseDTO`）。");

        cmd("payment.reverseLate", "登记已关单迟到款冲正退款单", F10 + "/异常收款与测试确认",
                "针对订单已超时关闭释放库存后才迟到入账（`PAYMENT_EXCEPTION`）的款项，由财务发起全额迟到款冲正退款单，不恢复原已释放库存。",
                "需要平台支付核验权限", List.of("platform.payment.verify"),
                List.of("生成的退款单处于 `REQUESTED` 待复核状态，仍须遵循独立双人复核（Maker-Checker）后方可执行打款确认。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回新建的迟到款冲正退款单（`RefundOrder`）。");

        cmd("payment.testConfirm", "非生产测试通道支付确认", F10 + "/异常收款与测试确认",
                "仅在 `LIVE_MODE=false` 且显式开启测试支付的自动化验证环境中模拟确认 `TEST` 渠道支付事实；生产环境物理禁用。",
                "需要平台支付核验权限且限非生产 `TEST` 通道", List.of("platform.payment.verify"),
                List.of("生产环境（`LIVE_MODE=true`）恒返回 `422 TEST_CHANNEL_DISABLED`，绝不充当真实资金入账入口。"),
                List.of("TEST_CHANNEL_DISABLED", "MAKER_CHECKER_REQUIRED", "FORBIDDEN", "NOT_FOUND",
                        "UNIQUE_CLAIM_CONFLICT"),
                "返回已支付的支付单详情。");

        route("POST", "/api/wechat/prepay", "wechat_prepay", "发起微信支付小程序预下单", F10 + "/微信支付",
                "先在本地持久化预支付请求意图，再调用微信支付 APIv3 `jsapi` 预下单获取小程序调起支付所需的签名参数包。调用预下单绝不标记订单已付款。",
                "需要有效 Bearer 会话令牌（订单买家本人，或先经 `platform.payment.verify` 校验再核对订单归属）", List.of(),
                "非命令回执接口：每次调用向渠道获取有效预付会话参数，订单付款状态仅由验签通过的渠道支付事实驱动。",
                List.of("买家账号须已通过微信登录绑定匹配的 OpenID（缺失返回 `WECHAT_LOGIN_REQUIRED`）。",
                        "微信支付未配置时返回 `503 WECHAT_PAY_NOT_CONFIGURED`。"),
                List.of("UNAUTHORIZED", "ACCOUNT_DISABLED", "NOT_FOUND", "WECHAT_PAY_NOT_CONFIGURED",
                        "ORDER_NOT_PAYABLE", "ORDER_EXPIRED", "WECHAT_LOGIN_REQUIRED", "NOT_WECHAT_PAYMENT"),
                "返回微信小程序 `wx.requestPayment` 所需的 `timeStamp`、`nonceStr`、`packageValue`、`signType`、`paySign`。",
                Map.of("paymentId", "pay_wx_001"), null);

        route("POST", "/api/wechat/query", "wechat_query", "主动查询微信支付单渠道状态并同步", F10 + "/微信支付",
                "向微信支付 APIv3 主动查单，经响应签名与商户号/金额/OpenID 核验后，将已确认的渠道支付成功事实幂等落地至本地订单。",
                "支付单买家本人或平台 `platform.payment.verify`", List.of("platform.payment.verify"),
                "幂等对账接口：重复查询同一已付支付单仅入账一次，渠道网络超时或 `USERPAYING` 状态保持待付不误关单。",
                List.of("严禁在渠道返回 5xx 或网络未知错误时假定未付款并释放库存。"),
                List.of("UNAUTHORIZED", "ACCOUNT_DISABLED", "NOT_FOUND", "WECHAT_PAY_NOT_CONFIGURED",
                        "NOT_WECHAT_PAYMENT"),
                "返回同步最新渠道事实后的支付单（`CommandResponsesPaymentOrder`）。",
                Map.of("paymentId", "pay_wx_001"), null);

        route("POST", "/api/wechat/close", "wechat_close", "微信支付渠道关单并释放预占库存", F10 + "/微信支付",
                "针对待关闭（`CLOSING`）的微信支付订单，先调用微信 APIv3 关闭渠道订单并查单确认渠道确实未收款（`CLOSED`/`NOTPAY`）后，再在本地关闭订单释放库存；若发现渠道已扣款则自动转为迟到收款保护。",
                "支付单买家本人或平台 `platform.payment.verify`（非买家返回脱敏收件信息，含 `platform.reconciliation.read` 时返回供应商成本）",
                List.of("platform.payment.verify", "platform.reconciliation.read"),
                "按渠道实时终态收敛：未确认渠道已关单前绝不提前释放本地库存。",
                List.of("遵守先关渠道单、确认未付、后放本地库存的资金与库存安全顺序。"),
                List.of("UNAUTHORIZED", "ACCOUNT_DISABLED", "NOT_FOUND", "WECHAT_PAY_NOT_CONFIGURED",
                        "ORDER_NOT_CLOSING", "PAYMENT_STATE_CONFLICT", "PAYMENT_RESULT_UNKNOWN"),
                "买家本人返回 `TradeOrderResponseDTO`，平台财务返回脱敏规则处理后的 `FinanceOrderResponseDTO`。",
                Map.of("paymentId", "pay_wx_001"), null);

        route("POST", "/api/wechat/notify/{accountKey}", "wechat_notify", "接收微信支付与退款 APIv3 异步回调通知", F10 + "/微信支付",
                "接收微信支付服务器推送的支付成功或退款状态变更通知：原样读取 HTTP 原始报文与 `Wechatpay-*` 请求头完成平台证书 RSA 验签及 `AES-256-GCM` 解密，校验收款商户与金额无误后驱动本地事务。",
                "免 Bearer 会话；强制校验微信平台证书签名、时间戳防重放窗口与绑定收款账户 `accountKey`", List.of(),
                "按微信交易单号/退款单号严格幂等：重复投递的相同通知安全返回 `204 No Content`，不会重复记账或重复扣减退款额度。",
                List.of("模拟器模式下拒绝任何外部伪造回调通知。", "验签失败或商户不匹配返回非 2xx，微信可按官方退避策略重投。"),
                List.of("WECHAT_PAY_NOT_CONFIGURED", "WECHAT_SIGNATURE_INVALID", "WECHAT_TIMESTAMP_INVALID",
                        "WECHAT_ACCOUNT_MISMATCH", "NOT_FOUND", "INVALID_REQUEST"),
                "处理成功返回 HTTP `204` 空响应体。",
                null, null);

        route("POST", "/api/wechat/simulator/pay", "wechat_simulator_pay", "模拟微信支付渠道结果（仅非生产演示沙箱）", F10 + "/微信支付",
                "仅当 `LIVE_MODE=false` 且 `WECHAT_PAY_SIMULATOR_ENABLED=true` 时开放：供演示买家模拟触发微信渠道 `SUCCESS`、`FAIL` 或 `CLOSED` 结果，并经真实 `WechatPaymentCases` 对账链路更新订单。生产环境恒返回 `404` 且启动阶段物理阻断沙箱。",
                "需要有效 Bearer 会话令牌（仅限该笔支付单与订单所属买家本人）", List.of(),
                "同一 `SUCCESS` 结果重复触发保持幂等；模拟结果绝不代表真实资金到账凭证。",
                List.of("必须先调用 `/api/wechat/prepay` 生成预付记录后方可触发模拟结果。"),
                List.of("UNAUTHORIZED", "ACCOUNT_DISABLED", "NOT_FOUND", "ORDER_NOT_PAYABLE", "ORDER_EXPIRED",
                        "INVALID_SIMULATED_OUTCOME", "INVALID_JSON", "INVALID_REQUEST"),
                "返回经模拟渠道对账更新后的支付单快照。",
                Map.of("paymentId", "pay_wx_001", "outcome", "SUCCESS"), null);

        cmdEx("refund.request", "根据已批准售后单创建退款申请单", F10 + "/退款管理",
                "针对审核通过（`APPROVED`）的售后单锁定应退金额并生成正式退款单（`RefundOrder`），等待独立财务人员执行微信原路退回或线下银行打款确认。",
                "需要所属商家 `merchant.refund.request` 或独立平台财务 `platform.payment.verify`",
                List.of("merchant.refund.request", "platform.payment.verify"),
                List.of("创建退款单仅记录退款请求意图，实际打款执行必须由另一名非发起人的独立平台财务复核（Maker-Checker）。",
                        "退款总额严格受订单 `RefundBudget` 预算守恒上限约束。"),
                List.of("FORBIDDEN", "NOT_FOUND", "REFUND_AMOUNT_EXCEEDED", "AFTERSALES_NOT_APPROVED"),
                "返回待复核执行（`REQUESTED`）状态的退款单（`RefundOrder`）。",
                Map.of("afterSalesId", "afs_001"), null);

        cmdEx("refund.confirm", "平台财务双人复核确认线下银行退款到账", F10 + "/退款管理",
                "针对银行转账渠道或线下打款的待处理退款单，由与发起人不同的第二名平台财务人员录入银行退款回单流水号并确认退款完成；若订单已开具电子蓝票则自动标记为待红冲。",
                "需要平台支付核验权限且须满足双人复核（操作人 != `requestedBy`）", List.of("platform.payment.verify"),
                List.of("`amountCents` 必须精确等于退款单核准金额，`externalReference` 退款流水号全局唯一。",
                        "微信支付订单的常规退款请走 `/api/wechat/refund` 原路退回接口。"),
                List.of("MAKER_CHECKER_REQUIRED", "FORBIDDEN", "NOT_FOUND", "UNIQUE_CLAIM_CONFLICT",
                        "REFUND_ALREADY_CONFIRMED", "REFUND_FACT_MISMATCH"),
                "返回已完成（`SUCCEEDED`）状态的退款单。",
                Map.of("refundId", "ref_001", "amountCents", 39000, "externalReference", "BANK_REF_2026113001",
                        "refundedAt", "2026-11-30T07:00:00Z"),
                null);

        cmd("refund.cancel", "取消尚未执行的待处理退款单并退回预算", F10 + "/退款管理",
                "在退款单尚未提交外部支付渠道执行且未线下打款前，由独立平台财务取消该退款单并将占用的退款额度无损归还至订单退款预算池。",
                "需要平台支付核验权限（且与买家及商家保持独立）", List.of("platform.payment.verify"),
                List.of("已进入渠道执行中（`EXECUTING`）、渠道结果未知或已成功的退款单严禁取消（返回 `409 REFUND_CANCEL_STATE_CONFLICT`），防止外部已退钱而本地释放额度造成双倍资损。"),
                List.of("FORBIDDEN", "NOT_FOUND", "REFUND_CANCEL_STATE_CONFLICT"),
                "返回已取消（`CANCELLED`）状态的退款单。");

        route("POST", "/api/wechat/refund", "wechat_refund", "执行微信支付原路退款（双人复核）", F10 + "/退款管理",
                "由与退款发起人不同的独立平台财务触发微信 APIv3 原路退款：先持久化 `EXECUTING` 执行意图，再调用微信退款接口，按渠道受理或终态事实推进状态（`PROCESSING` 由后台巡检与回调闭环）。",
                "需要平台 `platform.payment.verify` 且满足双人复核（Maker-Checker）", List.of("platform.payment.verify"),
                "内部绑定退款单号向微信幂等提交；对 `PROCESSING` 状态绝不提前当成退款成功，对网络未知错误保持 `UNKNOWN` 待查单恢复。",
                List.of("严禁同一名财务人员自申自审执行退款。"),
                List.of("UNAUTHORIZED", "MAKER_CHECKER_REQUIRED", "FORBIDDEN", "NOT_FOUND",
                        "WECHAT_PAY_NOT_CONFIGURED", "REFUND_CANCEL_STATE_CONFLICT", "WECHAT_REFUND_ABNORMAL",
                        "NOT_WECHAT_PAYMENT"),
                "返回更新渠道执行状态后的退款单（`CommandResponsesRefundOrder`）。",
                Map.of("refundId", "ref_wx_001"), null);

        route("POST", "/api/wechat/refund-abnormal-resolve", "wechat_refund_abnormal_resolve", "微信原路退款终态异常线下打款收口",
                F10 + "/退款管理",
                "当微信原路退款因买家银行卡注销等原因进入渠道确认终态异常（`ABNORMAL` 或 `CLOSED`）时，经独立财务双人复核登记线下转卡打款流水凭证，完成异常退款闭环。",
                "需要平台 `platform.payment.verify` 且与原退款发起/执行人独立复核", List.of("platform.payment.verify"),
                "必填请求头 `Idempotency-Key`；相同幂等键与相同载荷安全重放已提交的收口结果。",
                List.of("仅限渠道已明确返回 `ABNORMAL` 终态的微信退款单（否则返回 `422 REFUND_NOT_ABNORMAL`）；`PROCESSING` 或 `UNKNOWN` 状态严禁绕过渠道对账。"),
                List.of("MAKER_CHECKER_REQUIRED", "INVALID_IDEMPOTENCY_KEY", "IDEMPOTENCY_CONFLICT",
                        "DATABASE_RETRYABLE_CONFLICT", "FORBIDDEN", "NOT_FOUND", "UNIQUE_CLAIM_CONFLICT",
                        "REFUND_NOT_ABNORMAL"),
                "返回线下打款收口完成（`SUCCEEDED`）的退款单。",
                Map.of("refundId", "ref_wx_001", "amountCents", 39000, "offlineReference", "OFFLINE_BANK_2026113099",
                        "refundedAt", "2026-11-30T07:15:00Z"),
                null);
    }

    // ==================== 11 履约与物流 ====================
    private static void registerF11FulfillmentAndLogistics() {
        cmdEx("shipment.create", "商家创建订单发货包裹或门店备货单", F11 + "/商家发货与自提",
                "针对已付款履约中（`state=ACTIVE` 且 `paymentState=PAID`）的自有仓商品行，商家录入快递承运商与运单号创建包裹（支持一单多包裹分批发货），或针对门店自提订单完成备货（包裹 `state=READY`）并签发 8 位核销提货码。",
                "需要订单所属商家的发货权限", List.of("merchant.order.ship"),
                List.of(
                        "仅自有仓（`COMPANY_WAREHOUSE`）商品行由商家直接发货；供应商一件代发（`SUPPLIER_DROPSHIP`）行必须由被指派供应商通过 `dispatch.ship` 或开放 API 发货。",
                        "发货件数不得超过扣除未发货已退件数后的净应发余量。",
                        "若为微信支付订单，发货事件将通过 Outbox 异步触发微信发货信息上传同步。"),
                List.of("FORBIDDEN", "NOT_FOUND", "ORDER_NOT_FULFILLABLE", "EMPTY_SHIPMENT", "INVALID_QUANTITY",
                        "INVALID_REQUEST"),
                "返回新建的发货包裹或待自提单（`Shipment`）。",
                Map.of("orderId", "ord_001", "quantities", Map.of("1", 20), "carrier", "顺丰速运", "carrierCode", "SF",
                        "trackingNo", "SF16882026113001", "pickupExpiresAt", "2026-12-07T10:00:00Z"),
                null);

        cmd("dispatch.ship", "合作代发供应商门户录入运单发货", F11 + "/代发协同履约",
                "合作代发供应商门户成员针对分配给本供应商的代发派单（`FulfillmentDispatch`）提交承运商、运单号及本次实发各行数量。",
                "需要为该派单指定供应商的当前启用成员", List.of(),
                List.of("供应商仅能操作归属本供应商且处于启用状态的派单，发货数量受派单实时可发余量（`shippableQty`）约束。"),
                List.of("FORBIDDEN", "SUPPLIER_DISABLED", "NOT_FOUND", "DISPATCH_NOT_SHIPPABLE", "EMPTY_SHIPMENT",
                        "INVALID_QUANTITY", "INVALID_REQUEST"),
                "返回新建的代发包裹（`Shipment`）。");

        cmd("shipment.correctTracking", "签收前更正包裹快递单号（限更正一次）", F11 + "/商家发货与自提",
                "快递包裹在买家确认收货前若录错承运商或运单号，允许原发货商家或所属代发供应商更正一次，完整保留原运单号留痕并自动重触发微信发货信息同步。",
                "所属商家 `merchant.order.ship` 或该代发包裹所属启用供应商成员", List.of("merchant.order.ship"),
                List.of("每个快递包裹最多允许更正 1 次运单号；已签收或门店自提单不支持更正运单号。"),
                List.of("FORBIDDEN", "NOT_FOUND", "SHIPMENT_TRACKING_LOCKED", "INVALID_REQUEST"),
                "返回记录了 `previousTrackingNo` 与 `trackingCorrectionCount=1` 的包裹详情。");

        cmd("shipment.extendPickup", "延长门店自提单提货有效期", F11 + "/商家发货与自提",
                "商家为待自提包裹（`state=READY`）顺延最晚提货截止时间（`pickupExpiresAt`），便于买家协调到店提货安排。",
                "需要包裹所属商家的发货权限", List.of("merchant.order.ship"),
                List.of("仅限待核销的门店自提（`PICKUP`）单据，且新截止时间必须晚于当前截止时间。"),
                List.of("FORBIDDEN", "NOT_FOUND", "PICKUP_ALREADY_USED_OR_UNAVAILABLE", "INVALID_REQUEST"),
                "返回更新有效期后的自提包裹详情。");

        route("GET", "/api/pickup-code/{shipmentId}", "pickup_code_read", "买家查看自提包裹 8 位提货码", F11 + "/商家发货与自提",
                "订单买家本人读取待提货门店自提包裹的 8 位数字核销提货码（服务端基于 `PICKUP_SECRET` HMAC 动态派生/校验，数据库不存明文提货码）。",
                "需要有效 Bearer 会话令牌（仅限该自提包裹所属买家本人）", List.of(),
                "只读接口，安全可重复读取。",
                List.of("仅处于待提货（`READY`）状态的 `PICKUP` 包裹可获取有效提货码；其他买家或商家均无权从此接口读取买家提货码。"),
                List.of("UNAUTHORIZED", "ACCOUNT_DISABLED", "NOT_FOUND", "PICKUP_CODE_UNAVAILABLE"),
                "返回 8 位前导零保留的字符串提货码 `{ \"code\": \"04829173\" }`。",
                null, Map.of("code", "04829173"));

        route("POST", "/api/pickup-code/lookup", "pickup_code_lookup", "门店输入 8 位提货码核查待提包裹预览", F11 + "/商家发货与自提",
                "门店核销员在本店作用域下输入买家出示的 8 位提货码，一步反查对应的待核销包裹商品明细、收货人脱敏信息及本次核销是否将完结整单。内置原子防爆破错误限流。",
                "需要目标商家的门店自提核销权限", List.of("merchant.pickup.verify"),
                "预览查询不消耗提货码、不修改包裹状态；连续输错提货码超阈值将触发 `429 RATE_LIMITED`。",
                List.of("严格按传入的 `merchantId` 隔离校验，跨商家输入他店提货码一律拒绝。"),
                List.of("UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "INVALID_PICKUP_CODE", "RATE_LIMITED",
                        "INVALID_REQUEST"),
                "返回待核销包裹 ID、订单号、提货网点、各行待提件数及 `willCompleteOrder` 标识。",
                Map.of("merchantId", "mer_self_001", "code", "04829173"), null);

        cmdEx("shipment.pickup", "门店凭 8 位提货码完成自提核销", F11 + "/商家发货与自提",
                "门店核销员核对提货人及商品无误后，提交包裹 ID 与 8 位提货码完成交付核销；分批自提订单在未发完其余商品前保持部分履约状态，绝不伪造整单完结。",
                "需要包裹所属商家的门店自提核销权限", List.of("merchant.pickup.verify"),
                List.of("提货码错误计入防爆破限流计数；若包裹在待提期间已全额售后退款则自动取消提货资格防止货款两空。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_PICKUP_CODE", "PICKUP_ALREADY_USED_OR_UNAVAILABLE",
                        "RATE_LIMITED"),
                "返回已核销签收（`RECEIVED`）状态的自提单详情。",
                Map.of("shipmentId", "shp_pickup_001", "code", "04829173"), null);

        cmdEx("shipment.receive", "买家确认包裹收货（支持按行累计实收件数）", F11 + "/签收与物流追踪",
                "采购买家针对已发出的快递包裹按订单行提交累计实收件数（`cumulative`），完成包裹部分或全部签收并推进订单履约进度。",
                "需要有效 Bearer 会话令牌（仅限订单与包裹所属买家本人）", List.of(),
                List.of("累计签收件数单调不减，且上限自动扣除在途已退件数（防止先退货退款又全量确认收货造成双倍损失）。"),
                List.of("FORBIDDEN", "NOT_FOUND", "ORDER_NOT_ACTIVE", "EMPTY_RECEIPT", "INVALID_RECEIPT_QUANTITY",
                        "INVALID_SHIPMENT_LINE", "INVALID_REQUEST"),
                "返回更新签收数量后的包裹详情。",
                Map.of("shipmentId", "shp_001", "cumulative", Map.of("1", 20)), null);

        route("POST", "/api/waybills/issue", "waybills_issue", "申请电子面单号与热敏打印载荷", F11 + "/电子面单与微信发货同步",
                "商家针对自有仓待发订单、或启用中的代发供应商针对所属派单，向电子面单网关申请承运商运单号与热敏面单打印内容（如 ZPL/模板 JSON）。采用「先持久化待取号意图 → 调外部网关 → 持久化面单结果」三段式防丢单设计。",
                "商家需订单所属店 `merchant.order.ship`；供应商需为所属派单的启用成员", List.of("merchant.order.ship"),
                "支持可选 `Idempotency-Key` 请求头；省略时按同一发货方、单据与当前累计已发件数自动幂等复用已取面单号，防止重复取号浪费单号资源。",
                List.of("生产环境未配置真实电子面单网关时严格 fail-closed 返回 `503 WAYBILL_NOT_CONFIGURED`；`SIMULATOR` 仅在 `LIVE_MODE=false` 可用。"),
                List.of("UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "WAYBILL_NOT_CONFIGURED", "ORDER_NOT_FULFILLABLE",
                        "DISPATCH_NOT_SHIPPABLE"),
                "返回电子面单号 `trackingNo`、承运商编码 `carrierCode`、面单标识及原始打印载荷 `printPayload`。",
                Map.of("merchantId", "mer_self_001", "orderId", "ord_001", "carrierCode", "SF"), null);

        route("GET", "/api/shipments/{shipmentId}/tracking", "shipment_tracking", "查询包裹实时物流轨迹", F11 + "/签收与物流追踪",
                "按包裹运单号向已配置的物流轨迹网关（或非生产模拟器）查询揽收、中转、派送与签收轨迹节点列表。",
                "包裹所属买家、指派代发供应商成员、所属商家订单/售后权限，或平台订单/售后/财务权限",
                List.of("merchant.order.read", "merchant.order.ship", "merchant.aftersales.read", "platform.order.read",
                        "platform.aftersales.decide", "platform.payment.verify"),
                "只读查询接口；外部物流网关未配置时返回 `503 LOGISTICS_TRACKING_NOT_CONFIGURED`。",
                List.of("跨买家或无关商家访问返回 `404 NOT_FOUND` 隔离。"),
                List.of("UNAUTHORIZED", "NOT_FOUND", "LOGISTICS_TRACKING_NOT_CONFIGURED"),
                "返回运单号、承运商编码、当前物流状态及按时间排列的轨迹事件数组（`ReadResponsesTrackingResult`）。",
                null, null);

        cmd("wechatShipping.retry", "手动重投失败的微信发货信息同步单", F11 + "/电子面单与微信发货同步",
                "平台财务或运营针对上传微信发货管理接口失败（如网络波动或 token 刷新前失败）的同步记录立即重置重试计划。",
                "需要平台支付核验权限", List.of("platform.payment.verify"),
                List.of("已成功同步（`SYNCED`）或正在上传中的包裹回执保持幂等，不可重复覆盖。"),
                List.of("FORBIDDEN", "NOT_FOUND", "WECHAT_SHIPPING_NOT_RETRYABLE"),
                "返回更新重试状态后的微信发货同步记录（`WechatShippingSync`）。");

        cmd("shipment.attributeHistoricalRefund", "核定历史多包裹订单在途退款包裹归属（已退役）", F11 + "/历史履约归属治理",
                "早期未显式绑定包裹 ID 的历史多包裹在途退款归属兼容流程已退役；本命令仅保留路由与独立仲裁鉴权，放行后在业务层一律明确拒绝。",
                "需要平台售后裁决权限（独立于买卖双方）", List.of("platform.aftersales.decide"),
                List.of("无待归属的历史在途退款记录，授权调用固定返回 `422 HISTORICAL_REFUND_QUANTITY_EXCEEDED`。"),
                List.of("FORBIDDEN", "SELF_ARBITRATION_FORBIDDEN", "NOT_FOUND",
                        "HISTORICAL_REFUND_QUANTITY_EXCEEDED", "INVALID_REQUEST"),
                "已退役命令不产生写入，授权调用返回明确业务拒绝。");
    }

    // ==================== 12 售后与争议 ====================
    private static void registerF12AfterSales() {
        route("GET", "/api/orders/{orderId}/aftersales-pools", "aftersales_pools_read", "查询订单各售后来源池实时可退余量",
                F12 + "/售后申请与流转",
                "按后端权威策略 `RefundTargetPolicy` 实时计算指定已付款订单各商品行在已签收池（`POST_RECEIPT`）、未发货池与各在途包裹池中的剩余可退上限（已扣除进行中售后占额、已退款与历史冻结），供 PC 商城与微信小程序弹窗统一渲染。",
                "需要有效 Bearer 会话令牌（仅限订单买家本人）", List.of(),
                "只读接口，按订单实时推导权威可退容量，可安全重复读取。",
                List.of("仅限已付款订单（`paymentState=PAID`）的买家本人查询；跨买家/跨商户访问统一返回 404 防枚举。"),
                List.of("UNAUTHORIZED", "ACCOUNT_DISABLED", "NOT_FOUND", "ORDER_NOT_PAID"),
                "返回订单各商品行的权威来源池可退上限快照（`ReadResponsesAfterSalesPools`）。",
                null, null);

        cmdEx("aftersales.open", "买家发起订单售后申请", F12 + "/售后申请与流转",
                "采购买家针对已付款订单按订单行与件数发起仅退款（`REFUND_ONLY`）或退货退款（`RETURN_REFUND`）申请，并在同一事务内按行冻结订单退款预算池中的可退件数与金额。",
                "需要有效 Bearer 会话令牌（仅限订单买家本人）", List.of(),
                List.of(
                        "支持通过 `refundPool` 显式指定退未发货余量（`UNSHIPPED`）还是已发包裹（`SHIPPED`，多包裹时指定 `shipmentId`）。",
                        "对于不可拆分的整批清仓或议价订单行，系统强制整行串行锁定防并发超退。"),
                List.of("FORBIDDEN", "NOT_FOUND", "ORDER_NOT_PAID", "REFUND_QUANTITY_EXCEEDED",
                        "REFUND_AMOUNT_EXCEEDED", "VERSION_CONFLICT", "INVALID_REQUEST"),
                "返回新建的待商家初审（`APPLIED`）售后单（`AfterSalesCase`）。",
                Map.of("orderId", "ord_001", "type", "RETURN_REFUND", "quantities", Map.of("1", 5), "includeFreight",
                        false, "reason", "尺码偏差协商退回5件", "evidenceIds", List.of("evi_afs_001")),
                null);

        cmd("aftersales.review", "商家初审或平台仲裁售后单", F12 + "/售后申请与流转",
                "待初审（`APPLIED`）阶段由商家售后员决定同意（仅退款直通 `APPROVED`，退货退款进入 `RETURN_REQUIRED`）或驳回；买家申诉（`DISPUTED`）阶段必须由与买卖双方独立的平台仲裁员做出终局裁决。",
                "初审需商家 `merchant.aftersales.review`；申诉仲裁需独立平台 `platform.aftersales.decide`",
                List.of("merchant.aftersales.review", "platform.aftersales.decide"),
                List.of("平台最终驳回（`DISPUTED -> CLOSED`）将立即释放该笔售后冻结的订单退款预算额度。"),
                List.of("FORBIDDEN", "SELF_APPROVAL_FORBIDDEN", "SELF_ARBITRATION_FORBIDDEN", "NOT_FOUND",
                        "INVALID_AFTERSALES_STATE", "INVALID_REQUEST"),
                "返回更新审核状态与时间线记录后的售后单。");

        cmd("aftersales.dispute", "买家对被驳回售后申请平台介入仲裁", F12 + "/售后申请与流转",
                "商家初审驳回（`REJECTED`）后，买家在申诉有效期内补充说明申请平台客服独立介入裁决。",
                "需要有效 Bearer 会话令牌（仅限售后单所属买家本人）", List.of(),
                List.of("仅处于商家初审驳回且未超时关闭的售后单可发起申诉。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_AFTERSALES_STATE"),
                "返回进入平台争议待裁决（`DISPUTED`）状态的售后单。");

        cmd("aftersales.return", "买家回填退货物流承运商与运单号", F12 + "/退货与验货",
                "售后单进入待退货（`RETURN_REQUIRED`）后，买家寄出退货商品并回填退货快递公司名称与运单号。",
                "需要有效 Bearer 会话令牌（仅限售后单所属买家本人）", List.of(),
                List.of("回填后状态流转为退货在途（`RETURN_IN_TRANSIT`），等待商家仓收货验货。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_AFTERSALES_STATE", "INVALID_REQUEST"),
                "返回记录退货物流单号后的售后单。");

        cmd("aftersales.inspect", "商家退货收货验货确认或拒收", F12 + "/退货与验货",
                "商家收到买家寄回的退货实物后进行成色与数量查验：验货通过流转为可退款（`APPROVED`），验货不符填写原因转入争议或驳回。",
                "需要所属商家售后审核权限（且与买家本人独立）", List.of("merchant.aftersales.review"),
                List.of("仅处于退货在途（`RETURN_IN_TRANSIT`）状态的售后单可执行验货。"),
                List.of("FORBIDDEN", "SELF_APPROVAL_FORBIDDEN", "NOT_FOUND", "INVALID_AFTERSALES_STATE"),
                "返回更新验货结论与时间线后的售后单。");

        cmd("aftersales.withdraw", "买家主动撤回售后申请并释放冻结预算", F12 + "/售后申请与流转",
                "在售后单尚未生成退款单打款前（如待初审、已驳回或待买家寄回阶段），买家主动撤回关闭售后申请，立即释放冻结的可退预算。",
                "需要有效 Bearer 会话令牌（仅限售后单买家本人）", List.of(),
                List.of("已进入退款中（`REFUNDING`）或已退款（`REFUNDED`）的售后单不可撤回。"),
                List.of("FORBIDDEN", "NOT_FOUND", "AFTERSALES_CANNOT_WITHDRAW"),
                "返回已关闭（`CLOSED`）状态的售后单。");

        cmd("aftersales.attributeRefundSource", "平台核定历史售后退款库存来源池（已退役）", F12 + "/历史售后归属治理",
                "早期未记录退款池来源的历史售后归属兼容流程已退役；本命令仅保留路由与独立仲裁鉴权，放行后在业务层一律明确拒绝。",
                "需要平台售后裁决权限", List.of("platform.aftersales.decide"),
                List.of("现代售后均在申请阶段绑定明确退款目标池，无待归属历史记录，授权调用固定返回 `422 HISTORICAL_REFUND_QUANTITY_EXCEEDED`。"),
                List.of("FORBIDDEN", "SELF_ARBITRATION_FORBIDDEN", "NOT_FOUND",
                        "HISTORICAL_REFUND_QUANTITY_EXCEEDED", "INVALID_REQUEST"),
                "已退役命令不产生写入，授权调用返回明确业务拒绝。");
    }

    // ==================== 13 财务与发票 ====================
    private static void registerF13FinanceAndInvoice() {
        cmdEx("finance.reconcile", "执行支付与退款流水窗口对账", F13 + "/资金与供应商对账",
                "平台财务导入指定商家、账期窗口、渠道与收款专户下的外部银行或微信完整流水明细行，与系统内已确认收款及有效退款事实逐笔双向核对，输出平账或差异报告。",
                "需要平台财务对账读取权限", List.of("platform.reconciliation.read"),
                List.of(
                        "账期按实际资金发生时间（`paidAt` / `providerRefundedAt`）与右开/上海账期规则精确匹配，覆盖跨日退款与迟到冲正。",
                        "此接口是人工导入完整流水快照核对工具，不伪装成银行自动直连下载。"),
                List.of("FORBIDDEN", "INVALID_REQUEST"),
                "返回对账单结果（`Reconciliation`，含比对笔数与差异明细列表 `mismatches`）。",
                Map.of(
                        "merchantId", "mer_self_001",
                        "sourceReference", "CMB_STATEMENT_20261130",
                        "periodStart", "2026-11-29T16:00:00Z",
                        "periodEnd", "2026-11-30T16:00:00Z",
                        "channel", "BANK",
                        "payeeRef", "COMPANY_MAIN_BANK",
                        "rows",
                        List.of(Map.of("providerTradeNo", "CMB20261130000188", "paidCents", 90000, "refundedCents", 0,
                                "entryType", "PAYMENT", "channel", "BANK", "payeeRef", "COMPANY_MAIN_BANK",
                                "occurredAt", "2026-11-30T06:30:00Z"))),
                null);

        route("GET", "/api/reports/supplier-reconciliation", "reports_supplier_reconciliation",
                "导出合作代发供应商对账明细（JSON / CSV）", F13 + "/资金与供应商对账",
                "按商家、供应商及时间范围汇总一件代发派单的下单件数、已发件数、签收件数、归属该代发行的退款件数、净履约件数与参考采购结算成本，支持返回 JSON 或带 UTF-8 BOM 的防注入 CSV 文件。",
                "选定商家下具备 `merchant.order.read` / `merchant.order.ship`，或具备平台 `platform.reconciliation.read`",
                List.of("merchant.order.read", "merchant.order.ship", "platform.reconciliation.read"),
                "只读报表导出接口，安全可重复调用。",
                List.of("仅统计归属目标供应商代发行的退货/退款，同单其他自有仓行退款不误扣该供应商结算量。",
                        "若范围内存在未登记采购成本的代发行，参考成本总额如实返回 `null`（CSV 为空），显式零成本保留为 `0`。"),
                List.of("UNAUTHORIZED", "FORBIDDEN", "INVALID_REQUEST"),
                "`format=json` 返回 `summary` 汇总与 `rows` 明细；`format=csv` 直接返回 `text/csv` 表格文本。",
                null, null);

        cmd("invoice.profileSave", "保存买家个人或企业发票抬头档案", F13 + "/电子发票管理",
                "买家新建或更新本人名下的常用开票抬头（支持企业增值税专票 `SPECIAL`、企业普票 `NORMAL` 与个人普票 `NORMAL`），供申请开票时一键复用。",
                "需要有效 Bearer 会话令牌（严格归属当前账号本人）", List.of(),
                List.of("企业抬头（`ENTERPRISE`）必填纳税人识别号 `taxId`；增值税专用发票（`SPECIAL`）另须填齐开户行、账号、注册地址与注册电话。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回保存后的发票抬头档案（`InvoiceProfile`）。");

        cmd("invoice.profileDelete", "删除买家发票抬头档案", F13 + "/电子发票管理",
                "买家删除本人名下不再使用的发票抬头档案，不影响已提交历史开票申请中的固化抬头快照。",
                "需要有效 Bearer 会话令牌（仅限抬头所有者本人）", List.of(),
                List.of("软删除或归档后从常用抬头列表移除。"),
                List.of("FORBIDDEN", "NOT_FOUND"),
                "返回已删除（`DELETED`）状态的发票抬头记录。");

        cmdEx("invoice.request", "买家按实付净额申请开具自营订单发票", F13 + "/电子发票管理",
                "买家针对已完成付款的自营（`SELF_OPERATED`）订单提交开票申请；开票金额完全由服务端按「订单实付总额 − 已确认退款金额」实时核算，不接受客户端传入金额。",
                "需要有效 Bearer 会话令牌（仅限订单买家本人）", List.of(),
                List.of("当前首期仅公司自营（`SELF_OPERATED`）已付且实付净额大于 0 的订单开放平台开票。",
                        "存在未决有效开票单时禁止重复申请；全额红冲完成后若仍有剩余实付净额，允许按剩余净额重新申请蓝票。"),
                List.of("FORBIDDEN", "NOT_FOUND", "ORDER_NOT_PAID", "INVOICE_ALREADY_EXISTS", "INVALID_REQUEST"),
                "返回待财务开票（`REQUESTED`）状态的发票申请单（`InvoiceRequest`）。",
                Map.of("orderId", "ord_self_001", "invoiceType", "NORMAL", "buyerKind", "ENTERPRISE", "title",
                        "杭州某某贸易有限公司", "taxId", "91330100MA27XXXXXX", "email", "finance@example.com"),
                null);

        cmd("invoice.issue", "平台财务上传电子蓝票 PDF 并完成开具", F13 + "/电子发票管理",
                "平台财务在线下税控系统开具数电蓝票后，录入唯一发票号码并绑定已上传的 `INVOICE` 用途 PDF 凭证完成交付，买家即可在线下载。",
                "需要平台财务核验权限", List.of("platform.payment.verify"),
                List.of("发票号码 `invoiceNo` 全局唯一防重，绑定的 `evidenceId` 必须为真实 PDF 发票文件。",
                        "开具后若关联订单发生部分或全额退款成功，该发票会自动流转为待红冲（`RED_FLUSH_REQUIRED`）。"),
                List.of("FORBIDDEN", "MAKER_CHECKER_REQUIRED", "NOT_FOUND", "UNIQUE_CLAIM_CONFLICT",
                        "INVOICE_NOT_REQUESTED", "INVALID_REQUEST"),
                "返回已开票（`ISSUED`）状态的发票单。");

        cmd("invoice.reject", "平台财务驳回信息有误的开票申请", F13 + "/电子发票管理",
                "当买家提交的税号、专票开户行信息有误或订单已不具备开票条件时，财务填写明确原因驳回申请，买家修正后可重申。",
                "需要平台财务核验权限", List.of("platform.payment.verify"),
                List.of("仅待开票（`REQUESTED`）状态的申请允许驳回，已开具蓝票必须走红字冲销流程。"),
                List.of("FORBIDDEN", "MAKER_CHECKER_REQUIRED", "NOT_FOUND", "INVOICE_NOT_REQUESTED"),
                "返回已驳回（`REJECTED`）状态的发票单。");

        cmd("invoice.markRedFlushed", "平台财务登记红字发票冲销完成", F13 + "/电子发票管理",
                "针对因订单退款转入待红冲（`RED_FLUSH_REQUIRED`）或历史待核红冲金额的发票单，财务录入红字发票号码、实际红冲金额分与可选红字 PDF 凭证完成冲销归档。",
                "需要平台财务核验权限", List.of("platform.payment.verify"),
                List.of("校验红冲金额与原蓝票/退款应冲金额的一致性，并将历次蓝票与红票归档至发票历史文档链。"),
                List.of("FORBIDDEN", "MAKER_CHECKER_REQUIRED", "NOT_FOUND", "UNIQUE_CLAIM_CONFLICT",
                        "INVOICE_NOT_RED_FLUSH_REQUIRED", "INVALID_REQUEST"),
                "返回已完成红冲（`RED_FLUSHED`）状态的发票单。");
    }

    // ==================== 14 供应商开放接口 ====================
    private static void registerF14SupplierOpenApi() {
        cmd("supplier.create", "创建合作代发供应商档案", F14 + "/供应商档案与成员",
                "商家在工作台新建一件代发合作供应商档案，建立商家与代发工厂/仓配方的隔离协同主体。",
                "需要目标商家的员工与合作方管理权限", List.of("merchant.staff.manage"),
                List.of("供应商档案严格归属创建它的 `merchantId`，不同商家的供应商数据完全隔离。"),
                List.of("FORBIDDEN", "INVALID_REQUEST"),
                "返回启用（`ACTIVE`）状态的供应商档案（`Supplier`，不含密钥哈希）。");

        cmd("supplier.update", "修改合作代发供应商联系资料", F14 + "/供应商档案与成员",
                "更新合作供应商的名称、联系人、联系电话与合作备注。",
                "需要供应商所属商家的管理权限", List.of("merchant.staff.manage"),
                List.of("修改基础资料不影响已签发的开放 API 密钥与历史派单。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回更新后的供应商档案。");

        cmd("supplier.setMembers", "绑定代发供应商门户操作账号", F14 + "/供应商档案与成员",
                "将平台注册账号绑定为该合作供应商的门户成员，使其登录后可在 `#supplier` 工作空间查看脱敏派单并发货。",
                "需要供应商所属商家的管理权限", List.of("merchant.staff.manage"),
                List.of("代发门户成员仅可见收件履约信息与代发 SKU，不可读取原始 `TradeOrder` 及终端零售成交价。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回更新成员列表后的供应商档案。");

        cmd("supplier.setState", "启用或停用合作代发供应商", F14 + "/供应商档案与成员",
                "商家暂停或恢复合作代发供应商资格；停用后该供应商门户成员与开放回调 API 密钥均立即被阻断。",
                "需要供应商所属商家的管理权限", List.of("merchant.staff.manage"),
                List.of("停用供应商后，关联商品不可新建代发挂牌，已有历史发货回执重放也会校验当前启用状态。"),
                List.of("FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回更新状态后的供应商档案。");

        route("POST", "/api/suppliers/{supplierId}/api-key", "supplier_rotate_api_key", "签发或轮换供应商开放回调 API 密钥",
                F14 + "/开放回调与密钥管理",
                "为启用中的合作供应商生成或轮换高熵开放回调密钥；明文 `apiKey` **仅在本次响应中返回一次**，服务端仅存储单向摘要哈希与前缀标识。",
                "需要供应商所属商家的 `merchant.staff.manage` 权限", List.of("merchant.staff.manage"),
                "每次调用均轮换生成新密钥并使旧密钥立即失效，无重放回执。",
                List.of("商家与目标供应商均须处于 `ACTIVE` 状态。"),
                List.of("UNAUTHORIZED", "FORBIDDEN", "SUPPLIER_DISABLED", "NOT_FOUND"),
                "返回 `supplierId`、展示用前缀 `apiKeyPrefix` 及一次性明文密钥 `apiKey`。",
                null, Map.of("supplierId", "sup_001", "apiKeyPrefix", "sk_sup_8f92", "apiKey",
                        "sk_sup_8f92_once_only_secret"));

        cmd("supplier.revokeApiKey", "吊销供应商开放回调 API 密钥", F14 + "/开放回调与密钥管理",
                "立即清空并废止指定供应商当前的开放回调 API 密钥，阻断外部 ERP 继续调用发货回传接口。",
                "需要供应商所属商家的管理权限", List.of("merchant.staff.manage"),
                List.of("吊销后可随时通过 `/api/suppliers/{supplierId}/api-key` 重新签发新密钥。"),
                List.of("FORBIDDEN", "NOT_FOUND"),
                "返回 `apiKeyPrefix` 已清空的供应商档案。");

        route("POST", "/api/supplier-api/shipments", "supplier_api_shipments", "供应商外部 ERP 回调回传发货运单", F14 + "/开放回调与密钥管理",
                "供合作供应商自有 ERP/WMS 系统凭请求头 `X-Supplier-Id` 与 `X-Supplier-Key` 自动回传代发派单的物流公司、运单号及各行发货件数，底层接入统一命令幂等内核。",
                "免用户 Bearer 会话；强制校验请求头 `X-Supplier-Id` 与 `X-Supplier-Key` 密钥哈希及供应商启用状态", List.of(),
                "以 `(supplierId, externalShipmentNo)` 作为天然业务幂等键：相同外部发货单号与相同载荷重试（含数据库锁冲突后的只读回执恢复）返回原包裹回执；同外部单号异参返回 `409 IDEMPOTENCY_CONFLICT`。",
                List.of("派单必须归属当前认证供应商且对应订单为快递交付方式。", "供应商被停用或密钥被轮换/吊销后，首次调用与历史重放均立即拒绝。"),
                List.of("UNAUTHORIZED", "SUPPLIER_DISABLED", "NOT_FOUND", "IDEMPOTENCY_CONFLICT",
                        "DATABASE_RETRYABLE_CONFLICT", "DISPATCH_NOT_SHIPPABLE", "EMPTY_SHIPMENT", "INVALID_QUANTITY",
                        "INVALID_REQUEST"),
                "返回已创建的代发包裹详情（`CommandResponsesShipment`）。",
                Map.of("dispatchId", "dsp_001", "externalShipmentNo", "ERP_SHP_20261130_01", "carrier", "中通快递",
                        "carrierCode", "ZTO", "trackingNo", "ZTO7890123456", "quantities", Map.of("1", 30)),
                null);
    }

    // ==================== 15 文件与凭证 ====================
    private static void registerF15EvidenceAndMedia() {
        cmdEx("evidence.upload", "上传业务图片或电子发票 PDF 凭证", F15 + "/凭证上传与受控下载",
                "上传 Base64 编码的业务文件（支持 `image/jpeg`、`image/png` 及特定用途的 `application/pdf`），校验魔数文件头、字节上限与 SHA-256 摘要后持久化存储，返回受控 `evidenceId`。",
                "需要有效 Bearer 会话令牌；`INVOICE` 用途需 `platform.payment.verify` 或 `platform.reconciliation.read`；`WAREHOUSE_RECEIPT` 用途需 `platform.aftersales.decide`",
                List.of("platform.payment.verify", "platform.reconciliation.read", "platform.aftersales.decide"),
                List.of(
                        "支持用途枚举：`QUALIFICATION`（营业资质）、`PRODUCT`（商品实拍图）、`PAYMENT`（银行水单）、`AFTERSALES`（售后/盘点凭证）、`INVOICE`（电子发票 PDF）、`WAREHOUSE_RECEIPT`（仓库入库单）。",
                        "所有上传文件均不生成免鉴权公网裸链，必须经 `/api/evidence/{id}`、`/api/media/...` 或 `/api/order-media/...` 校验业务关联与权限后读取。"),
                List.of("FORBIDDEN", "INVALID_REQUEST", "RATE_LIMITED"),
                "返回凭证元数据（`Evidence`，含 `id`、`mediaType`、`sizeBytes`、`sha256`）。",
                Map.of("purpose", "PAYMENT", "mediaType", "image/png", "base64",
                        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII="),
                null);

        route("GET", "/api/evidence/{id}", "evidence_download", "按关联资源权限下载受控凭证或发票文件", F15 + "/凭证上传与受控下载",
                "读取营业资质、银行水单、售后举证、仓库单据或电子发票 PDF 原始二进制流；服务端实时复核当前调用方是否为凭证上传人或关联业务单据（如订单买家、对应商家或平台审核/财务）的授权读者。",
                "需要有效 Bearer 会话令牌并满足关联业务单据的对象级授权", List.of(),
                "只读二进制下载接口，响应头附带 `X-Content-Type-Options: nosniff` 与 `Cache-Control: no-store`。",
                List.of("无关用户或跨商家尝试读取他人水单、资质或发票 PDF 一律返回 `404 NOT_FOUND`。"),
                List.of("UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND"),
                "直接返回 `image/jpeg`、`image/png` 或 `application/pdf` 二进制字节流（非 JSON 信封）。",
                null, null);

        route("GET", "/api/media/{listingId}/{evidenceId}", "media_public_listing", "读取已上架公开商品实拍图片", F15 + "/商品与订单快照媒体",
                "供商城与小程序免登录加载处于公开可售状态挂牌所引用的商品图片（`PRODUCT` 用途）。严禁通过本公开路由借壳读取商家的营业执照或财务凭证。",
                "公开接口（免 Bearer 令牌，校验挂牌公开可售资格与图片引用关系）", List.of(),
                "只读图片读取接口。",
                List.of("商品下架后本公开接口不再对外输出图片；已下单买家请改走 `/api/order-media/{orderId}/{evidenceId}` 读取成交快照图片。"),
                List.of("NOT_FOUND"),
                "直接返回 `image/jpeg` 或 `image/png` 二进制图片流。",
                null, null);

        route("GET", "/api/order-media/{orderId}/{evidenceId}", "media_order_snapshot", "按订单交易快照读取历史商品图片",
                F15 + "/商品与订单快照媒体",
                "即使原商品挂牌已下架或修订换图，订单买家、履约商家及平台订单/售后人员仍可凭订单成交快照中固化的图片引用读取当时的商品实拍图。",
                "订单买家本人、所属商家订单/履约/售后权限，或平台 `platform.order.read` / `platform.aftersales.decide`",
                List.of("merchant.order.read", "merchant.order.ship", "merchant.pickup.verify",
                        "merchant.aftersales.read", "merchant.aftersales.review", "platform.order.read",
                        "platform.aftersales.decide"),
                "只读二进制图片接口。",
                List.of("`evidenceId` 必须真实存在于该订单某一行 `disclosureSnapshot` 固化的 `images` 列表中，严禁越权读取其他凭证。"),
                List.of("UNAUTHORIZED", "NOT_FOUND"),
                "直接返回 `image/jpeg` 或 `image/png` 二进制图片流。",
                null, null);
    }

    // ==================== 16 系统运维与安全 ====================
    private static void registerF16SystemOpsAndSecurity() {
        route("GET", "/api/health", "system_health", "查询系统运行健康度与业务通道就绪状态", F16 + "/健康探针与调度",
                "返回存储引擎、本地磁盘、后台调度器健康状态，以及当前运行模式（`liveMode`）、启用的交易板块、允许卖家类型、对公收款专户披露及微信/物流/面单网关与沙箱开关状态。",
                "公开接口（免 Bearer 令牌，供容器探针与前端初始化环境感知使用）", List.of(),
                "只读探针接口；当存储、磁盘或调度器任一核心子系统异常时返回 HTTP `503`。",
                List.of("不泄露任何数据库密码、商户私钥或内部敏感配置，仅披露前端合规渲染所需的布尔能力开关与公开对公收款抬头。"),
                List.of(),
                "返回健康状态（`UP`/`DEGRADED`）与通道开关快照。",
                null, null);

        route("POST", "/api/admin/run-jobs", "admin_run_jobs", "手动触发后台超时关单、Outbox 投递与渠道补偿巡检", F16 + "/健康探针与调度",
                "供平台超级管理员手动立即执行一轮全局后台可靠性作业：超期未付订单关单/转待核实、本地 Outbox 事件投递、微信支付/退款渠道状态对账巡检及微信发货信息上传同步。",
                "仅限平台超级管理员（`ADMIN`）", List.of("ADMIN"),
                "内部各子任务均具备乐观锁与状态幂等保护，并发或重复触发不会重复释放库存或重复发运。",
                List.of("仅处理当前时刻已到期或处于待处理队列的记录。"),
                List.of("UNAUTHORIZED", "FORBIDDEN"),
                "返回本轮处理的超期订单数、已投递事件数、微信收退款巡检统计与微信发货同步统计。",
                null, null);

        route("GET", "/api/admin/pii-encryption-status", "admin_pii_encryption_status", "查询敏感聚合 PII 信封加密与密钥轮转状态",
                F16 + "/PII 数据加密治理",
                "扫描全库 21 类敏感聚合快照，统计当前主密钥 ID、是否允许明文读取、未加密明文存量行数及旧密钥待轮转行数，用于上线前安全封板核查。",
                "仅限平台超级管理员（`ADMIN`）", List.of("ADMIN"),
                "只读巡检接口。",
                List.of("在 `LIVE_MODE=true` 下系统默认 `allowPlaintextRead=false`（fail-closed），若存在未加密存量行将阻断带病启动。"),
                List.of("UNAUTHORIZED", "FORBIDDEN"),
                "返回敏感聚合类型数、当前活跃密钥 ID、明文行数、旧密钥行数及 `fullyEncrypted` 布尔标志。",
                null, null);

        route("POST", "/api/admin/reencrypt-pii", "admin_reencrypt_pii", "在线批量 CAS 轮转重加密敏感聚合快照", F16 + "/PII 数据加密治理",
                "使用当前配置的 `PII_ACTIVE_KEY_ID` 主密钥，按指定批次上限对存量明文或旧密钥加密的敏感聚合行执行带版本号 CAS 的在线无损重加密，不推进业务版本号、不中断正常交易。",
                "仅限平台超级管理员（`ADMIN`）", List.of("ADMIN"),
                "按批渐进收敛：可循环调用直至返回 `remainingUnencrypted=0` 且 `remainingStaleKey=0`。",
                List.of("若某行在重加密瞬间被在线交易并发更新，该行自动跳过留待下一批处理，绝不覆盖新业务状态。"),
                List.of("UNAUTHORIZED", "FORBIDDEN", "INVALID_REQUEST"),
                "返回本批成功重加密条数及剩余明文/旧密钥条数。",
                Map.of("batchLimit", 200), null);
    }

    // ==================== 17 通用查询与资源 ====================
    private static void registerF17UnifiedQueryAndPublicRead() {
        route("GET", "/api/categories", "catalog_categories", "查询公开启用的商品类目树列表", F17 + "/公开商城与店铺",
                "读取平台当前启用中的标准商品类目列表，支持按交易板块（`scene=CLEARANCE` 或 `WHOLESALE`）过滤并按 `sortOrder` 排序展示。",
                "公开接口（免 Bearer 令牌）", List.of(),
                "只读公开字典查询。",
                List.of("已停用的类目不在本公开接口返回；平台类目管理全量列表请走 `/api/query?view=categories&scope=platform`。"),
                List.of("INVALID_REQUEST"),
                "返回启用中的商品类目数组（`CommandResponsesCategory[]`）。",
                null, null);

        route("GET", "/api/catalog", "catalog_list", "检索公开可售商品目录（支持分页与多维筛选）", F17 + "/公开商城与店铺",
                "供小程序与 PC 商城免登录浏览当前已审核上架（`PUBLISHED`）、所属商家正常经营且在有效期内的清仓与批发商品列表，支持按板块、类目、销售模式、SPU、商家与关键词过滤。",
                "公开接口（免 Bearer 令牌）", List.of(),
                "只读游标分页查询，传入上一页 `nextCursor` 拉取下一页。",
                List.of("自动隐藏供应商代发内部成本价、商家营业执照等非公开字段。", "批发多规格商品支持按 `spuId` 聚合查询。"),
                List.of("INVALID_REQUEST"),
                "返回商品卡片数组 `items` 与下一页游标 `nextCursor`。",
                null, null);

        route("GET", "/api/catalog/{listingId}", "catalog_detail", "查询公开可售商品详情与同 SPU 多规格列表", F17 + "/公开商城与店铺",
                "读取单条公开上架商品的完整采购详情，包括阶梯价/清仓资产清单、实时可售库存余量、同店混批门槛规则、可用门店自提网点及同 SPU 兄弟规格列表（`siblingSkus`）。",
                "公开接口（免 Bearer 令牌）", List.of(),
                "只读详情查询。",
                List.of("不存在或商家已暂停的挂牌返回 `404 NOT_FOUND`；未上架或已下架挂牌返回 `422 LISTING_NOT_PUBLISHED`。"),
                List.of("NOT_FOUND", "LISTING_NOT_PUBLISHED"),
                "返回公开商品完整详情对象。",
                null, null);

        route("GET", "/api/shops/{merchantId}", "shop_public_detail", "查询商家公开店铺主页与启用自提网点", F17 + "/公开商城与店铺",
                "读取正常经营商家的公开店铺名称、卖家类型标签（自营/工厂/商行）、店铺简介、客服电话、主营类目及当前启用中的线下门店自提网点列表。",
                "公开接口（免 Bearer 令牌）", List.of(),
                "只读公开查询。",
                List.of("未通过准入审核或已暂停经营的商家返回 `404 NOT_FOUND`。"),
                List.of("NOT_FOUND"),
                "返回公开店铺主页与自提点摘要。",
                null, null);

        route("GET", "/api/shops/{merchantId}/logo", "shop_public_logo", "读取正常经营商家的公开店铺 Logo 图片", F17 + "/公开商城与店铺",
                "供商城与小程序免登录加载正常经营商家店铺档案中绑定的店铺 Logo 图片（`PRODUCT` 用途）。严禁通过本公开路由借壳读取非公开商家或非商品用途凭证。",
                "公开接口（免 Bearer 令牌，校验商家正常经营状态、卖家类型允许与店铺 Logo 引用关系）", List.of(),
                "只读图片读取接口，响应头附带 `X-Content-Type-Options: nosniff` 与 `Cache-Control: no-store`。",
                List.of("未通过准入审核、已暂停经营、未设置 Logo 或引用非商品用途凭证的商家一律返回 `404 NOT_FOUND`。"),
                List.of("NOT_FOUND"),
                "直接返回 `image/jpeg` 或 `image/png` 二进制图片流。",
                null, null);

        route("GET", "/api/cart", "cart_read", "读取当前买家批发进货车与按店结算分组视图", F17 + "/进货车与看板",
                "读取当前登录买家的批发进货车，并由服务端实时关联最新商品状态、匹配当前阶梯单价、计算各店铺混批门槛达成进度（`mixedProgress`）及标记版本变动提醒。",
                "需要有效 Bearer 会话令牌（仅读取本人进货车）", List.of(),
                "只读聚合查询，不修改进货车持久化数据。",
                List.of("按商家自动拆分为 `merchantGroups`，明确标示每组是否满足混批与库存条件可直接发起结算（`canCheckout`）。"),
                List.of("UNAUTHORIZED"),
                "返回原始条目列表 `items` 及实时计算的按店分组明细 `merchantGroups`。",
                null, null);

        route("GET", "/api/dashboard", "dashboard_metrics", "查询平台运营/财务或商家工作台统计看板", F17 + "/进货车与看板",
                "按请求作用域（`scope=platform` 或 `scope=merchant`）与时间窗口（`24h` / `7d` / `30d` / `all`）汇总待办事项与经营指标；成交额与分日趋势严格按上海时区自然日与真实渠道到账时间统计，并按细粒度财务/订单权限裁剪敏感指标。",
                "平台看板需具备任一平台权限（GMV/收退款指标另需 `platform.reconciliation.read`）；商家看板需目标商家任一有效权限（营收指标另需 `merchant.order.read`）",
                List.of("platform.reconciliation.read", "merchant.order.read"),
                "只读统计查询。",
                List.of("无财务对账或商家订单权限的角色访问看板时，仅返回其有权处理的审核/履约待办计数，营收金额字段按权限自动省略。"),
                List.of("UNAUTHORIZED", "FORBIDDEN", "INVALID_REQUEST"),
                "返回作用域、时间窗口、指标口径说明 `metricDefinitions`、分日成交趋势 `paidByDay` 及各项实时待办计数。",
                null, null);

        route("GET", "/api/query", "query_view_list", "通用多角色受控资源分页列表查询", F17 + "/统一视图与资源查询",
                "统一承载买家中心、商家工作台、代发供应商门户与平台运营/财务后台的 29 类业务资源游标分页列表查询，支持按 `scope`、`merchantId`、`supplierId`、`state`、`orderId` 过滤及 `enrich=true` 单事务批量关联装配。",
                "需要有效 Bearer 会话令牌；由 `ReadAccessPolicy.listScope` 严格校验视图、作用域与租户成员资格，并执行行级脱敏投影",
                List.of(),
                "只读游标分页查询；传入 `cursor` 稳定向后翻页，避免深分页偏移错位。",
                List.of(
                        "完整视图权限矩阵详见 `docs/api/read-visibility.md`。",
                        "平台非订单运营角色读取订单时自动遮盖收货人/手机号/地址及供应商成本，买家视图自动剥离内部代发成本字段。"),
                List.of("UNAUTHORIZED", "FORBIDDEN", "INVALID_REQUEST"),
                "返回 `{ \"items\": [...], \"nextCursor\": \"...\" }` 分页结果，元素结构严格受对应视图 DTO 与角色可见性约束。",
                null, null);

        route("GET", "/api/resources/{view}/{id}", "resource_detail_read", "按视图与 ID 读取单条受控业务资源详情", F17 + "/统一视图与资源查询",
                "按资源种类（`view`）与唯一主键（`id`）读取单条业务聚合的授权详情视图；由 `ReadAccessPolicy.authorizeResource` 基于资源归属人、所属商家、代发指派关系及平台角色实时裁决访问权与字段脱敏。",
                "需要有效 Bearer 会话令牌并通过对象级归属与角色权限复核", List.of(),
                "只读单资源查询。",
                List.of(
                        "跨租户或无权读取他人资源时统一返回 `404 NOT_FOUND`，防止越权探测业务主键。",
                        "读取发票详情时自动装配历次归档的蓝票与红字发票历史文档列表（`history`）。"),
                List.of("UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "INVALID_REQUEST"),
                "返回对应视图在当前读者角色下的受控投影 DTO。",
                null, null);

        route("GET", "/api/command-receipts", "command_receipt_read", "只读查询当前账号写命令幂等提交回执与结算单状态", F17 + "/统一视图与资源查询",
                "当写命令发生网络超时或 `txOutcome=UNKNOWN` 时，供客户端按当前登录账号、命令名（`command`）与原幂等键（`key`）只读核验该请求是否已在服务端原子提交；对 `order.place` 未命中回执时可结合可选 `quoteId` 区分预览仍有效（`ACTIVE`）、已过期未成单（`EXPIRED_UNCLAIMED`）或已被消费（`CLAIMED`）。",
                "需要有效 Bearer 会话令牌；特权命令在返回 `NOT_FOUND` 前先校验现行基础权限（零存在性预言机），命中回执时再复核归属与现行权限",
                List.of(),
                "纯只读回执核查，绝不触发任何写操作、审计写入或库存变动。",
                List.of(
                        "仅能检索当前登录账号本人的命令回执，跨账号/跨商户严禁泄漏他人回执。",
                        "权限已撤回的财务或商家成员查询特权命令回执时统一返回 `403 FORBIDDEN`，不暴露该幂等键是否存在。"),
                List.of("UNAUTHORIZED", "FORBIDDEN", "UNKNOWN_COMMAND", "IDEMPOTENCY_TYPE_CONFLICT",
                        "INVALID_IDEMPOTENCY_KEY", "INVALID_REQUEST"),
                "返回回执核查结果 `status`（`COMMITTED`/`NOT_FOUND`）、`resultId`/`resultType`/`resultState`/`committedAt`、`serverNow` 及可选 `quoteStatus`。",
                null, null);
    }
}
