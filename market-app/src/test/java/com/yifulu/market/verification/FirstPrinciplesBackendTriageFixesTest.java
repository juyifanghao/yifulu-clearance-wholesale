package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.SUPPORT;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontSaveRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.cases.merchant.SupplierCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * 后端根因修复回归测试：
 * <ul>
 *   <li>#715/#716/#720/#728：同商户 AFTERSALES / FULFILLMENT / CATALOG 员工在店铺正常及 SUSPENDED 态均可读取本店 storefronts，
 *       严守跨商户隔离（403 列表 / 404 详情）、买家拒绝（403/404）、平台权限边界与撤权即时失效；</li>
 *   <li>#702：SupplierCases.setMembers 在逐条加锁查询 UserAccount 之前优先校验 50 人上限，
 *       含无效账号的超限提交稳定返回 422 TOO_MANY_SUPPLIER_MEMBERS 而非 404，且不破坏合法边界与 <=50 的 404 语义。</li>
 * </ul>
 */
class FirstPrinciplesBackendTriageFixesTest {

    @Test
    void merchantStaffCanReadOwnStorefrontIncludingWhenSuspendedWhileEnforcingTenantAndBuyerIsolation() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String shopA = f.merchant.id();

            // 为店铺 A 创建店铺档案（含退货/自提地址与客服电话）
            f.merchantCases.saveStorefront(SELLER, f.key(), new StorefrontSaveRequestDTO(
                    shopA, "A店清仓仓", "", "源头清仓直发", "400-800-1111", "杭州市萧山区退货接收仓A栋"));

            // 创建店铺 B 及店铺档案作为跨店隔离对照组
            Actor sellerB = registerActor(f, "triage_sf_seller_b");
            Merchant merchantB = f.merchantCases.apply(sellerB, f.key(), new MerchantApplyRequestDTO(
                    "B店对照商行", f.proof(sellerB, "QUALIFICATION").id(), Set.of("GENERAL", "EQUIPMENT")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(merchantB.id(), true, "通过", "payee-triage-b"));
            String shopB = merchantB.id();
            f.merchantCases.saveStorefront(sellerB, f.key(), new StorefrontSaveRequestDTO(
                    shopB, "B店专营仓", "", "B店简介", "400-800-2222", "苏州市工业园区B仓"));

            // 为店铺 A 绑定 AFTERSALES / FULFILLMENT / CATALOG 三类员工
            Map<Role, Actor> staffByRole = Map.of(
                    Role.AFTERSALES, registerActor(f, "triage_sf_as"),
                    Role.FULFILLMENT, registerActor(f, "triage_sf_ful"),
                    Role.CATALOG, registerActor(f, "triage_sf_cat"));
            Map<Role, String> tokenByRole = new java.util.EnumMap<>(Role.class);
            for (var entry : staffByRole.entrySet()) {
                f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                        entry.getValue().userId(), entry.getKey().code(), "MERCHANT", shopA, true));
                tokenByRole.put(entry.getKey(), tokenFor(f, entry.getValue()));
            }

            String buyerToken = tokenFor(f, BUYER);
            String reviewerToken = tokenFor(f, REVIEWER);
            String financeToken = tokenFor(f, FINANCE);
            String supportToken = tokenFor(f, SUPPORT);

            // 1) ACTIVE 态：同店三类员工均可读本店 storefront（资源单查 + 商家范围列表），但严禁读 B 店或平台范围
            assertOwnStorefrontReadableAndForeignDenied(f, api, shopA, shopB, "A店清仓仓",
                    "杭州市萧山区退货接收仓A栋", tokenByRole);

            // 2) 普通买家无权读取 storefronts（单查 404 防枚举，默认/商家/平台列表均 403）
            assertEquals(404, api.get("/api/resources/storefronts/" + shopA, buyerToken).status());
            assertEquals(403, api.get("/api/query", Map.of("view", "storefronts"), buyerToken).status());
            assertEquals(403, api.get("/api/query",
                    Map.of("view", "storefronts", "scope", "merchant", "merchantId", shopA), buyerToken).status());
            assertEquals(403, api.get("/api/query",
                    Map.of("view", "storefronts", "scope", "platform"), buyerToken).status());

            // 3) 平台侧权限保持不变：仅 PLATFORM_MERCHANT_REVIEW（REVIEWER）可读，FINANCE/SUPPORT 仍被拒绝
            var reviewerDetail = api.get("/api/resources/storefronts/" + shopA, reviewerToken);
            assertEquals(200, reviewerDetail.status(), reviewerDetail::bodyText);
            assertEquals(200, api.get("/api/query",
                    Map.of("view", "storefronts", "scope", "platform"), reviewerToken).status());
            for (String deniedPlatformToken : List.of(financeToken, supportToken)) {
                assertEquals(404, api.get("/api/resources/storefronts/" + shopA, deniedPlatformToken).status());
                assertEquals(403, api.get("/api/query",
                        Map.of("view", "storefronts", "scope", "platform"), deniedPlatformToken).status());
            }

            // 4) 停业（SUSPENDED）态：公开店铺页隐藏，但同店 AFTERSALES / FULFILLMENT / CATALOG 仍可读取本店 storefront 作为退货地址兜底
            f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new MerchantStatusReasonRequestDTO(shopA, "合规核查暂挂"));
            assertEquals(404, api.get("/api/shops/" + shopA).status());
            assertOwnStorefrontReadableAndForeignDenied(f, api, shopA, shopB, "A店清仓仓",
                    "杭州市萧山区退货接收仓A栋", tokenByRole);

            // 5) 撤销员工权限后即时失效
            Actor aftersalesStaff = staffByRole.get(Role.AFTERSALES);
            String aftersalesToken = tokenByRole.get(Role.AFTERSALES);
            f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                    aftersalesStaff.userId(), Role.AFTERSALES.code(), "MERCHANT", shopA, false));
            assertEquals(404, api.get("/api/resources/storefronts/" + shopA, aftersalesToken).status());
            assertEquals(403, api.get("/api/query",
                    Map.of("view", "storefronts", "scope", "merchant", "merchantId", shopA), aftersalesToken).status());
        }
    }

    @Test
    void supplierSetMembersRejectsOver50LimitBeforeLockingUserAccountsAndPreservesValidBoundaries() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String sellerToken = tokenFor(f, SELLER);
            Supplier supplier = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "超限校验代发厂", "王厂长", "13800009999", "备注"));

            // 1) 提交 51 个含不存在账号的成员列表 -> 优先返回 422 TOO_MANY_SUPPLIER_MEMBERS（而非 404 NOT_FOUND）
            Set<String> overLimitMissingIds = new LinkedHashSet<>();
            for (int i = 1; i <= 51; i++) {
                overLimitMissingIds.add("nonexistent-member-" + i);
            }
            var overLimitResp = api.command("supplier.setMembers", sellerToken, f.key(),
                    f.json.encode(new SupplierMembersSetRequestDTO(supplier.id(), overLimitMissingIds)));
            assertEquals(422, overLimitResp.status(), overLimitResp::bodyText);
            assertEquals(MerchantErrorCode.TOO_MANY_SUPPLIER_MEMBERS.code(), overLimitResp.code(f.json));

            // 2) <=50 个成员且包含不存在账号 -> 仍按既有契约返回 404 NOT_FOUND
            var missingUnderLimitResp = api.command("supplier.setMembers", sellerToken, f.key(),
                    f.json.encode(new SupplierMembersSetRequestDTO(supplier.id(), Set.of("nonexistent-member-only"))));
            assertEquals(404, missingUnderLimitResp.status(), missingUnderLimitResp::bodyText);
            assertEquals(CommonErrorCode.NOT_FOUND.code(), missingUnderLimitResp.code(f.json));

            // 3) 精确 50 个真实启用账号 -> 正常成功；包含空白去重后仍为 50 人同样成功；51 个真实账号返回 422
            List<String> validUsers = new ArrayList<>(51);
            for (int i = 1; i <= 51; i++) {
                validUsers.add(registerActor(f, "triage_sup_u_" + String.format(Locale.ROOT, "%02d", i)).userId());
            }
            Set<String> exact50 = new LinkedHashSet<>(validUsers.subList(0, 50));
            var ok50Resp = api.command("supplier.setMembers", sellerToken, f.key(),
                    f.json.encode(new SupplierMembersSetRequestDTO(supplier.id(), exact50)));
            assertEquals(200, ok50Resp.status(), ok50Resp::bodyText);
            assertEquals(50, f.get(Supplier.class, supplier.id()).memberUserIds().size());

            Set<String> duplicateTo50 = new LinkedHashSet<>(exact50);
            duplicateTo50.add(" " + validUsers.get(0) + " ");
            assertEquals(51, duplicateTo50.size());
            var dedupOkResp = api.command("supplier.setMembers", sellerToken, f.key(),
                    f.json.encode(new SupplierMembersSetRequestDTO(supplier.id(), duplicateTo50)));
            assertEquals(200, dedupOkResp.status(), dedupOkResp::bodyText);
            assertEquals(50, f.get(Supplier.class, supplier.id()).memberUserIds().size());

            var valid51Resp = api.command("supplier.setMembers", sellerToken, f.key(),
                    f.json.encode(new SupplierMembersSetRequestDTO(supplier.id(), new LinkedHashSet<>(validUsers))));
            assertEquals(422, valid51Resp.status(), valid51Resp::bodyText);
            assertEquals(MerchantErrorCode.TOO_MANY_SUPPLIER_MEMBERS.code(), valid51Resp.code(f.json));
        }

        // 4) 锁序断言：>50 名成员时在任何 UserAccount.getForUpdate 之前直接短路，零 UserAccount 行锁
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(Instant.parse("2026-10-20T08:00:00Z"), ZoneOffset.UTC);
        var security = new SecurityAdapter("0123456789abcdef0123456789abcdef");
        var lockedAggregates = new ArrayList<String>();
        try (var memory = new MemoryUnitOfWork()) {
            UnitOfWork instrumented = recordingLockUnitOfWork(memory, lockedAggregates);
            var support = new CaseSupport(instrumented, codec, security, clock, Settings.local());
            var supplierCases = new SupplierCases(support);
            Actor owner = new Actor("owner-lock-check");
            String merchantId = "mch-lock-check";
            String supplierId = "sup-lock-check";
            memory.transact(tx -> {
                tx.save(new UserAccount(owner.userId(), 0, "owner_lock", "h", "", Set.of(), true), -1);
                tx.save(new Merchant(merchantId, 0, owner.userId(), "锁序商户", "QUAL-LC",
                        Set.of("GENERAL"), Map.of(), "ACTIVE", "", "payee-lc", true, SellerType.SELF_OPERATED), -1);
                tx.save(new Supplier(supplierId, 0, merchantId, "锁序供应商", "张三", "13800001111",
                        "ACTIVE", Set.of(), "", "", ""), -1);
                return null;
            });

            Set<String> overLimitIds = new LinkedHashSet<>();
            for (int i = 1; i <= 51; i++) {
                overLimitIds.add("missing-u-" + i);
            }
            lockedAggregates.clear();
            BusinessException ex = assertThrows(BusinessException.class,
                    () -> supplierCases.setMembers(owner, "key-over-50-lock-check",
                            new SupplierMembersSetRequestDTO(supplierId, overLimitIds)));
            assertEquals(MerchantErrorCode.TOO_MANY_SUPPLIER_MEMBERS.code(), ex.code());
            assertTrue(lockedAggregates.stream().noneMatch(entry -> entry.startsWith("UserAccount:")),
                    "超过 50 人上限时不应锁定任何 UserAccount，实际锁记录: " + lockedAggregates);
        }
    }

    @SuppressWarnings("unchecked")
    private static void assertOwnStorefrontReadableAndForeignDenied(
            MarketTestWorld f,
            MockMvcApiDriver api,
            String ownShopId,
            String foreignShopId,
            String expectedShopName,
            String expectedPickupAddress,
            Map<Role, String> tokenByRole) {
        for (var entry : tokenByRole.entrySet()) {
            Role role = entry.getKey();
            String token = entry.getValue();

            var detailResp = api.get("/api/resources/storefronts/" + ownShopId, token);
            assertEquals(200, detailResp.status(), () -> role + " detail failed: " + detailResp.bodyText());
            Map<String, Object> detail = detailResp.dataMap(f.json);
            assertEquals(ownShopId, detail.get("merchantId"));
            assertEquals(expectedShopName, detail.get("shopName"));
            assertEquals(expectedPickupAddress, detail.get("pickupAddress"));

            var listResp = api.get("/api/query",
                    Map.of("view", "storefronts", "scope", "merchant", "merchantId", ownShopId), token);
            assertEquals(200, listResp.status(), () -> role + " list failed: " + listResp.bodyText());
            var items = (List<Map<String, Object>>) listResp.dataMap(f.json).get("items");
            assertEquals(1, items.size(), () -> role + " should see own storefront");
            assertEquals(ownShopId, items.get(0).get("merchantId"));

            // 跨店严格隔离：详情 404 防枚举，列表 403，平台视角 403
            assertEquals(404, api.get("/api/resources/storefronts/" + foreignShopId, token).status(),
                    () -> role + " must not read foreign storefront detail");
            assertEquals(403, api.get("/api/query",
                    Map.of("view", "storefronts", "scope", "merchant", "merchantId", foreignShopId), token).status(),
                    () -> role + " must not list foreign storefronts");
            assertEquals(403, api.get("/api/query",
                    Map.of("view", "storefronts", "scope", "platform"), token).status(),
                    () -> role + " must not list platform storefronts");
        }
    }

    private static Actor registerActor(MarketTestWorld f, String login) {
        return new Actor(f.identity.register(login, "TriagePass#1234").userId());
    }

    private static String tokenFor(MarketTestWorld f, Actor actor) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(new Session(
                    f.s.security.hash(token), 0, actor.userId(), f.time.instant().plusSeconds(3600), false));
            return null;
        });
        return token;
    }

    private static UnitOfWork recordingLockUnitOfWork(UnitOfWork delegate, List<String> lockOrder) {
        return new MemoryUnitOfWork.DelegatingUnitOfWork(delegate) {
            @Override
            public <T> T transact(Function<Repository, T> work) {
                return delegate.transact(tx -> work.apply(recordingLockRepository(tx, lockOrder)));
            }
        };
    }

    private static Repository recordingLockRepository(Repository delegate, List<String> lockOrder) {
        return (Repository) Proxy.newProxyInstance(
                Repository.class.getClassLoader(),
                new Class<?>[]{Repository.class},
                (proxy, method, args) -> {
                    String name = method.getName();
                    if (("getForUpdate".equals(name) || "findForUpdate".equals(name))
                            && args != null && args.length == 2 && args[0] instanceof Class<?> type) {
                        lockOrder.add(type.getSimpleName() + ":" + args[1]);
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }
}
