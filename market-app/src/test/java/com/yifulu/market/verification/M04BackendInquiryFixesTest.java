package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.identity.UserStatusChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.operations.ResourceQueryService;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.trigger.HttpStatusMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * M04 后端四项根因缺陷回归测试：
 * <ul>
 *   <li>#520：交易对手买家停用返回 422 BUYER_ACCOUNT_DISABLED（不误踢商家登出），且商家仍可撤回滞留询盘；</li>
 *   <li>#521：quotes 与 appointments 默认最新优先倒序分页（>100 条跨页无截断、无遗漏、无乱序）；</li>
 *   <li>#523：仅持 merchant.quote.read / merchant.quote.reply 专员可读本店 lots 且严守跨店/平台边界；</li>
 *   <li>#526：Quotation.createdAt 贯穿领域状态流转、资源单查与列表（含 enrich=true）全链路透出。</li>
 * </ul>
 */
class M04BackendInquiryFixesTest {

    @Test
    void disabledBuyerQuotationIssueReturns422BuyerAccountDisabledAndMerchantCanStillWithdraw() {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 10);
            var buyer = registerActor(f, "m04_disabled_buyer");
            var qReq = f.quotations.requestQuote(buyer, f.key(), new QuoteRequestDTO(lot.id(), 2, "待报价历史询盘"));
            var qIssued = f.quotations.requestQuote(buyer, f.key(), new QuoteRequestDTO(lot.id(), 2, "已报价历史询盘"));
            qIssued = f.quotations.issueQuote(SELLER, f.key(),
                    new QuoteIssueRequestDTO(qIssued.id(), 76000L, f.time.instant().plusSeconds(3600)));

            // 管理员停用采购商账号
            f.identity.changeStatus(ADMIN, f.key(),
                    new UserStatusChangeRequestDTO(buyer.userId(), false, "风控停用测试买家"));

            assertEquals(422, HttpStatusMapper.httpStatus("BUYER_ACCOUNT_DISABLED"));
            assertEquals(422, HttpStatusMapper.httpStatus(QuotationErrorCode.BUYER_ACCOUNT_DISABLED.code()));

            var api = MockMvcApiDriver.of(f);
            String sellerToken = tokenFor(f, SELLER);

            // 1) 正常在职商家对已停用买家的 REQUESTED 询盘报价 -> 422 BUYER_ACCOUNT_DISABLED（绝非 403 ACCOUNT_DISABLED）
            var issueReqResp = api.command(
                    "quotation.issue",
                    sellerToken,
                    f.key(),
                    f.json.encode(new QuoteIssueRequestDTO(qReq.id(), 72000L, f.time.instant().plusSeconds(7200))));
            assertEquals(422, issueReqResp.status(), issueReqResp::bodyText);
            assertEquals("BUYER_ACCOUNT_DISABLED", issueReqResp.code(f.json));

            // 2) 对已停用买家的 ISSUED 询盘二次改报同样返回 422 BUYER_ACCOUNT_DISABLED
            var reissueResp = api.command(
                    "quotation.issue",
                    sellerToken,
                    f.key(),
                    f.json.encode(new QuoteIssueRequestDTO(qIssued.id(), 70000L, f.time.instant().plusSeconds(7200))));
            assertEquals(422, reissueResp.status(), reissueResp::bodyText);
            assertEquals("BUYER_ACCOUNT_DISABLED", reissueResp.code(f.json));

            // 3) 商家自身会话完好有效，不被误踢登出
            var meResp = api.get("/api/me", sellerToken);
            assertEquals(200, meResp.status(), meResp::bodyText);

            // 4) 在职商家可顺利撤回关闭已停用买家的滞留 REQUESTED 与 ISSUED 询盘
            var withdrawReqResp = api.command(
                    "quotation.withdraw",
                    sellerToken,
                    f.key(),
                    f.json.encode(new QuoteIdRequestDTO(qReq.id())));
            assertEquals(200, withdrawReqResp.status(), withdrawReqResp::bodyText);
            assertEquals("WITHDRAWN", withdrawReqResp.dataMap(f.json).get("state"));

            var withdrawIssuedResp = api.command(
                    "quotation.withdraw",
                    sellerToken,
                    f.key(),
                    f.json.encode(new QuoteIdRequestDTO(qIssued.id())));
            assertEquals(200, withdrawIssuedResp.status(), withdrawIssuedResp::bodyText);
            assertEquals("WITHDRAWN", withdrawIssuedResp.dataMap(f.json).get("state"));

            // 5) 对照：当操作人（商家自身）被停用时，仍返回鉴权级 403 ACCOUNT_DISABLED
            var activeBuyerQuote = f.quotations.requestQuote(BUYER, f.key(),
                    new QuoteRequestDTO(lot.id(), 1, "正常买家询盘"));
            f.db.transact(tx -> {
                var sellerAcc = tx.get(UserAccount.class, SELLER.userId());
                tx.save(sellerAcc.setEnabled(false), sellerAcc.version());
                return null;
            });
            var disabledSellerResp = api.command(
                    "quotation.issue",
                    sellerToken,
                    f.key(),
                    f.json.encode(new QuoteIssueRequestDTO(
                            activeBuyerQuote.id(), 35000L, f.time.instant().plusSeconds(3600))));
            assertEquals(403, disabledSellerResp.status(), disabledSellerResp::bodyText);
            assertEquals("ACCOUNT_DISABLED", disabledSellerResp.code(f.json));
        }
    }

    @Test
    void quotesAndAppointmentsListNewestFirstAcrossOver100ItemsForMerchantAndBuyer() {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 200);
            var createdQuoteIds = new ArrayList<String>();
            var createdAppointmentIds = new ArrayList<String>();

            for (int i = 1; i <= 105; i++) {
                f.time.add(5);
                var q = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 1, "询盘#" + i));
                createdQuoteIds.add(q.id());
                var apt = f.appointments.appointment(
                        BUYER,
                        f.key(),
                        new AppointmentCreateRequestDTO(
                                lot.id(), f.time.instant().plusSeconds(3600L + i * 60L), "看货预约#" + i));
                createdAppointmentIds.add(apt.id());
            }

            var expectedQuoteOrder = new ArrayList<>(createdQuoteIds);
            Collections.reverse(expectedQuoteOrder);
            var expectedAppointmentOrder = new ArrayList<>(createdAppointmentIds);
            Collections.reverse(expectedAppointmentOrder);

            var api = MockMvcApiDriver.of(f);
            String sellerToken = tokenFor(f, SELLER);
            String buyerToken = tokenFor(f, BUYER);

            // 1) 商端清仓议价单：第 1 页 100 条（最新优先）+ 第 2 页 5 条
            assertTwoPageNewestOrder(
                    f,
                    api,
                    sellerToken,
                    Map.of("view", "quotes", "scope", "merchant", "merchantId", lot.merchantId(), "enrich", "true"),
                    expectedQuoteOrder);

            // 2) 买家端清仓议价单：最新优先两页闭合
            assertTwoPageNewestOrder(
                    f,
                    api,
                    buyerToken,
                    Map.of("view", "quotes", "scope", "buyer", "enrich", "true"),
                    expectedQuoteOrder);

            // 3) 商端实地看货预约：最新优先两页闭合
            assertTwoPageNewestOrder(
                    f,
                    api,
                    sellerToken,
                    Map.of("view", "appointments", "scope", "merchant", "merchantId", lot.merchantId(), "enrich",
                            "true"),
                    expectedAppointmentOrder);

            // 4) 买家端实地看货预约：最新优先两页闭合
            assertTwoPageNewestOrder(
                    f,
                    api,
                    buyerToken,
                    Map.of("view", "appointments", "scope", "buyer", "enrich", "true"),
                    expectedAppointmentOrder);
        }
    }

    @Test
    void inquirySpecialistsCanReadOwnMerchantLotsWithoutCrossMerchantOrPlatformLeakage() {
        try (var f = new MarketTestWorld()) {
            var ownLot = f.lot("PIECE", 5);

            // 创建第二家店铺与清仓批次作为跨店隔离对照组
            var otherOwner = registerActor(f, "m04_other_shop_owner");
            var otherMerchant = f.merchantCases.apply(otherOwner, f.key(),
                    new MerchantApplyRequestDTO("第二清仓店铺", f.proof(otherOwner, "QUALIFICATION").id(),
                            Set.of("GENERAL", "EQUIPMENT")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(otherMerchant.id(), true, "通过", "payee-m04-other"));
            var otherPhoto = f.proof(otherOwner, "PRODUCT");
            var foreignLot = f.listings.clearance(otherOwner, f.key(), new Commands.ClearanceCreate(
                    otherMerchant.id(), "友商专属冷库批次", "EQUIPMENT", "PIECE",
                    List.of(new ClearanceLot.AssetLine("other-a1", "冷库机组", 3, "台")),
                    60000L, true,
                    new Disclosure("USED_EQUIPMENT", "无暗伤", 2024, "苏州仓", List.of(otherPhoto.id()),
                            "现场点交", "现状交接", "v1"),
                    Set.of(DeliveryMethod.SHIP), 0L, f.time.instant().plusSeconds(14 * 86400)));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(foreignLot.id(), foreignLot.version(), true, "通过"));

            // 仅持 merchant.quote.read 与仅持 merchant.quote.reply 的专员均应可读本店批次、严禁跨店与平台读
            for (String permission : List.of(
                    PermissionCatalog.MERCHANT_QUOTE_READ, PermissionCatalog.MERCHANT_QUOTE_REPLY)) {
                var specialist = registerActor(f, "m04_spec_" + permission.replace('.', '_'));
                var specAuth = overrideMerchantPermissions(f.s, specialist.userId(), f.merchant.id(),
                        Set.of(permission));
                var readPolicy = new ReadAccessPolicy(specAuth);
                var queryService = new ResourceQueryService(
                        specAuth, f.s, readPolicy, f.s.auditLogStore(), f.s.inboxStore(), f.s.reviewRecordStore(),
                        f.s.userRoleStore());

                var loadedOwnLot = (ClearanceLot) queryService.resource(specialist, "lots", ownLot.id());
                assertEquals(ownLot.id(), loadedOwnLot.id());
                assertEquals(ownLot.title(), loadedOwnLot.title());

                var ownList = queryService.list(specialist, "lots", "merchant", f.merchant.id(), null, null);
                assertTrue(ownList.items().stream()
                        .map(ClearanceLot.class::cast)
                        .anyMatch(item -> ownLot.id().equals(item.id())));

                // 跨店批次单查 404、跨店列表 403、平台列表 403
                assertCode(CommonErrorCode.NOT_FOUND, () -> queryService.resource(specialist, "lots", foreignLot.id()));
                assertCode(CommonErrorCode.FORBIDDEN,
                        () -> queryService.list(specialist, "lots", "merchant", otherMerchant.id(), null, null));
                assertCode(CommonErrorCode.FORBIDDEN,
                        () -> queryService.list(specialist, "lots", "platform", null, null, null));
            }

            // 权限边界对照：仅持 merchant.order.read 的无关员工仍无权读 lots
            var orderStaff = registerActor(f, "m04_order_only_staff");
            var orderAuth = overrideMerchantPermissions(
                    f.s, orderStaff.userId(), f.merchant.id(), Set.of(PermissionCatalog.MERCHANT_ORDER_READ));
            var orderReadPolicy = new ReadAccessPolicy(orderAuth);
            var orderQueryService = new ResourceQueryService(
                    orderAuth, f.s, orderReadPolicy, f.s.auditLogStore(), f.s.inboxStore(), f.s.reviewRecordStore(),
                    f.s.userRoleStore());
            assertCode(CommonErrorCode.NOT_FOUND, () -> orderQueryService.resource(orderStaff, "lots", ownLot.id()));
            assertCode(CommonErrorCode.FORBIDDEN,
                    () -> orderQueryService.list(orderStaff, "lots", "merchant", f.merchant.id(), null, null));
        }
    }

    @Test
    void quotationCreatedAtPropagatesAcrossLifecycleAndQueryResponses() {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 10);
            var api = MockMvcApiDriver.of(f);
            String buyerToken = tokenFor(f, BUYER);
            String sellerToken = tokenFor(f, SELLER);

            Instant t0 = f.time.instant();
            var reqResp = api.command(
                    "quotation.request",
                    buyerToken,
                    f.key(),
                    f.json.encode(new QuoteRequestDTO(lot.id(), 2, "测试创建时间透出")));
            assertEquals(200, reqResp.status(), reqResp::bodyText);
            var reqData = reqResp.dataMap(f.json);
            String quoteId = (String) reqData.get("id");
            assertEquals(t0.toString(), reqData.get("createdAt"));

            // 推进时钟后报价、接受，均必须保留原始 createdAt
            f.time.add(120);
            var issueResp = api.command(
                    "quotation.issue",
                    sellerToken,
                    f.key(),
                    f.json.encode(new QuoteIssueRequestDTO(quoteId, 78000L, f.time.instant().plusSeconds(3600))));
            assertEquals(200, issueResp.status(), issueResp::bodyText);
            assertEquals(t0.toString(), issueResp.dataMap(f.json).get("createdAt"));

            f.time.add(60);
            var acceptResp = api.command(
                    "quotation.accept",
                    buyerToken,
                    f.key(),
                    f.json.encode(new QuoteIdRequestDTO(quoteId)));
            assertEquals(200, acceptResp.status(), acceptResp::bodyText);
            assertEquals(t0.toString(), acceptResp.dataMap(f.json).get("createdAt"));

            // 资源单查（商端/买端）均透出 createdAt
            for (String token : List.of(sellerToken, buyerToken)) {
                var detailResp = api.get("/api/resources/quotes/" + quoteId, token);
                assertEquals(200, detailResp.status(), detailResp::bodyText);
                assertEquals(t0.toString(), detailResp.dataMap(f.json).get("createdAt"));
            }

            // 列表查询（商端/买端 × enrich=false/true）全部稳定返回 ISO-8601 createdAt
            for (boolean enrich : List.of(false, true)) {
                var merchantRow = queryFirstRowById(
                        f, api, sellerToken,
                        Map.of("view", "quotes", "scope", "merchant", "merchantId", lot.merchantId(),
                                "enrich", Boolean.toString(enrich)),
                        quoteId);
                assertEquals(t0.toString(), merchantRow.get("createdAt"));

                var buyerRow = queryFirstRowById(
                        f, api, buyerToken,
                        Map.of("view", "quotes", "scope", "buyer", "enrich", Boolean.toString(enrich)),
                        quoteId);
                assertEquals(t0.toString(), buyerRow.get("createdAt"));
            }

            // 撤回同样保留原始 createdAt
            f.time.add(30);
            Instant t1 = f.time.instant();
            var q2 = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 1, "撤回保留创建时间"));
            assertEquals(t1, q2.createdAt());
            f.time.add(90);
            var withdrawResp = api.command(
                    "quotation.withdraw",
                    sellerToken,
                    f.key(),
                    f.json.encode(new QuoteIdRequestDTO(q2.id())));
            assertEquals(200, withdrawResp.status(), withdrawResp::bodyText);
            assertEquals(t1.toString(), withdrawResp.dataMap(f.json).get("createdAt"));
        }
    }

    @SuppressWarnings("unchecked")
    private static void assertTwoPageNewestOrder(
            MarketTestWorld f,
            MockMvcApiDriver api,
            String token,
            Map<String, String> baseQuery,
            List<String> expectedOrder) {
        var page1Resp = api.get("/api/query", baseQuery, token);
        assertEquals(200, page1Resp.status(), page1Resp::bodyText);
        var page1 = page1Resp.dataMap(f.json);
        var items1 = (List<Map<String, Object>>) page1.get("items");
        String cursor = (String) page1.get("nextCursor");
        assertEquals(100, items1.size());
        assertNotNull(cursor, "超过 100 条的第 1 页必须返回 nextCursor");

        var page2Query = new LinkedHashMap<>(baseQuery);
        page2Query.put("cursor", cursor);
        var page2Resp = api.get("/api/query", page2Query, token);
        assertEquals(200, page2Resp.status(), page2Resp::bodyText);
        var page2 = page2Resp.dataMap(f.json);
        var items2 = (List<Map<String, Object>>) page2.get("items");
        assertEquals(5, items2.size());
        assertNull(page2.get("nextCursor"), "尾页 nextCursor 必须为 null");

        var actualIds = new ArrayList<String>(105);
        for (var row : items1) {
            actualIds.add((String) row.get("id"));
        }
        for (var row : items2) {
            actualIds.add((String) row.get("id"));
        }
        assertEquals(expectedOrder, actualIds);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> queryFirstRowById(
            MarketTestWorld f,
            MockMvcApiDriver api,
            String token,
            Map<String, String> query,
            String id) {
        var resp = api.get("/api/query", query, token);
        assertEquals(200, resp.status(), resp::bodyText);
        var items = (List<Map<String, Object>>) resp.dataMap(f.json).get("items");
        return items.stream()
                .filter(row -> id.equals(row.get("id")))
                .findFirst()
                .orElseThrow(() -> new AssertionError("Missing row " + id + " in " + query));
    }

    private static Actor registerActor(MarketTestWorld f, String login) {
        return new Actor(f.identity.register(login, "M04TestPass#1234").userId());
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

    private static void assertCode(ErrorCode expected, Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals(expected.code(), ex.code());
    }

    private static ActorAuthorization overrideMerchantPermissions(
            ActorAuthorization delegate, String actorId, String merchantId, Set<String> permissions) {
        return new ActorAuthorization() {
            @Override
            public UserAccount user(ReadRepository tx, Actor actor) {
                return delegate.user(tx, actor);
            }

            @Override
            public UserAccount lockActiveUser(Repository tx, Actor actor) {
                return delegate.lockActiveUser(tx, actor);
            }

            @Override
            public void role(ReadRepository tx, Actor actor, String role) {
                delegate.role(tx, actor, role);
            }

            @Override
            public void platform(ReadRepository tx, Actor actor, String permission) {
                delegate.platform(tx, actor, permission);
            }

            @Override
            public void platformAny(ReadRepository tx, Actor actor, Set<String> perms) {
                delegate.platformAny(tx, actor, perms);
            }

            @Override
            public void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> perms) {
                delegate.requirePlatformAnyForPublication(tx, actor, perms);
            }

            @Override
            public boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
                return delegate.hasPlatformPermission(tx, actor, permission);
            }

            @Override
            public boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> perms) {
                return delegate.hasPlatformAny(tx, actor, perms);
            }

            @Override
            public Set<String> platformPermissions(ReadRepository tx, Actor actor) {
                return delegate.platformPermissions(tx, actor);
            }

            @Override
            public Set<String> platformRoles(ReadRepository tx, Actor actor) {
                return delegate.platformRoles(tx, actor);
            }

            @Override
            public Set<String> platformRolesForUser(ReadRepository tx, String userId) {
                return delegate.platformRolesForUser(tx, userId);
            }

            @Override
            public Merchant merchant(ReadRepository tx, Actor actor, String id, String permission) {
                var m = tx.get(Merchant.class, id);
                BusinessException.require(hasMerchantPermission(tx, actor, id, permission), CommonErrorCode.FORBIDDEN);
                return m;
            }

            @Override
            public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> candidates) {
                var m = tx.get(Merchant.class, id);
                BusinessException.require(hasMerchantAny(tx, actor, id, candidates), CommonErrorCode.FORBIDDEN);
                return m;
            }

            @Override
            public boolean hasMerchantPermission(ReadRepository tx, Actor actor, String id, String permission) {
                return merchantPermissions(tx, actor, id).contains(permission);
            }

            @Override
            public boolean hasMerchantAny(ReadRepository tx, Actor actor, String id, Set<String> candidates) {
                var granted = merchantPermissions(tx, actor, id);
                return candidates.stream().anyMatch(granted::contains);
            }

            @Override
            public Set<String> merchantPermissions(ReadRepository tx, Actor actor, String id) {
                if (actor != null && actorId.equals(actor.userId())) {
                    delegate.user(tx, actor);
                    tx.get(Merchant.class, id);
                    return merchantId.equals(id) ? permissions : Set.of();
                }
                return delegate.merchantPermissions(tx, actor, id);
            }

            @Override
            public Set<String> merchantRoles(ReadRepository tx, Actor actor, String id) {
                return delegate.merchantRoles(tx, actor, id);
            }

            @Override
            public Set<String> merchantRolesForUser(ReadRepository tx, String userId, String id) {
                return delegate.merchantRolesForUser(tx, userId, id);
            }

            @Override
            public boolean isMerchantMember(ReadRepository tx, Actor actor, String id) {
                return delegate.isMerchantMember(tx, actor, id);
            }

            @Override
            public long permissionRevision(ReadRepository tx, String scopeType, String scopeId) {
                return delegate.permissionRevision(tx, scopeType, scopeId);
            }

            @Override
            public AccessContext accessContext(ReadRepository tx, Actor actor) {
                return delegate.accessContext(tx, actor);
            }

            @Override
            public Supplier supplier(ReadRepository tx, Actor actor, String supplierId) {
                return delegate.supplier(tx, actor, supplierId);
            }

            @Override
            public boolean isActiveSupplierMember(ReadRepository tx, Actor actor, String supplierId) {
                return delegate.isActiveSupplierMember(tx, actor, supplierId);
            }

            @Override
            public Set<String> activeSupplierIds(ReadRepository tx, Actor actor) {
                return delegate.activeSupplierIds(tx, actor);
            }

            @Override
            public void owner(Actor actor, Aggregate value) {
                delegate.owner(actor, value);
            }
        };
    }
}
