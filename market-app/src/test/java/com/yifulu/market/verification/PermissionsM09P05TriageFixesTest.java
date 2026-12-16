package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * M09/P05 权限模块后端回归测试（#733）：
 * <ul>
 *   <li>店主调用 {@code role.binding} 将自身绑定为本店下属角色被 {@code 422 CANNOT_CHANGE_MERCHANT_OWNER} 拦截，零冗余行写入；</li>
 *   <li>正常绑定其他员工及在停业态（SUSPENDED）下解除绑定止损均正常工作。</li>
 * </ul>
 */
class PermissionsM09P05TriageFixesTest {

    @Test
    void roleBindingRejectsBindingMerchantOwnerAsStaffWhileAllowingNormalBindAndSuspendedUnbind() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String shopId = f.merchant.id();
            String sellerToken = issueToken(f, SELLER);

            // 1. 店主不能通过 role.binding 将自身绑定为下属岗位（与 merchant.member 规则一致）
            var selfBindResp = api.command(
                    "role.binding",
                    sellerToken,
                    f.key(),
                    f.json.encode(new RoleBindingChangeRequestDTO(
                            SELLER.userId(), Role.CATALOG.code(), "MERCHANT", shopId, true)));
            assertEquals(422, selfBindResp.status(), selfBindResp::bodyText);
            assertEquals(MerchantErrorCode.CANNOT_CHANGE_MERCHANT_OWNER.code(), selfBindResp.code(f.json));
            assertTrue(merchantBindingOwnerIds(f, api, sellerToken, shopId).isEmpty());

            // 2. 正常营业态下，店主可为其他成员绑定商家角色
            f.authorization.bind(
                    SELLER,
                    f.key(),
                    new RoleBindingChangeRequestDTO(
                            BUYER.userId(), Role.CATALOG.code(), "MERCHANT", shopId, true));
            assertEquals(List.of(BUYER.userId()), merchantBindingOwnerIds(f, api, sellerToken, shopId));

            // 3. 店铺停业态（SUSPENDED）下，禁止新增绑定但允许解除已有绑定止损
            f.merchantCases.suspendMerchant(
                    REVIEWER, f.key(), new MerchantStatusReasonRequestDTO(shopId, "临时整改停业"));
            var grantWhileSuspended = assertThrows(
                    BusinessException.class,
                    () -> f.authorization.bind(
                            SELLER,
                            f.key(),
                            new RoleBindingChangeRequestDTO(
                                    BUYER.userId(), Role.AFTERSALES.code(), "MERCHANT", shopId, true)));
            assertEquals(MerchantErrorCode.MERCHANT_NOT_ACTIVE.code(), grantWhileSuspended.code());

            f.authorization.bind(
                    SELLER,
                    f.key(),
                    new RoleBindingChangeRequestDTO(
                            BUYER.userId(), Role.CATALOG.code(), "MERCHANT", shopId, false));
            assertTrue(merchantBindingOwnerIds(f, api, sellerToken, shopId).isEmpty());
        }
    }

    private static List<String> merchantBindingOwnerIds(
            MarketTestWorld f, MockMvcApiDriver api, String token, String shopId) {
        var resp = api.get(
                "/api/query", Map.of("view", "roleBindings", "scope", "merchant", "merchantId", shopId), token);
        assertEquals(200, resp.status(), resp::bodyText);
        var data = resp.dataMap(f.json);
        @SuppressWarnings("unchecked")
        var items = (List<Map<String, Object>>) data.get("items");
        return items.stream().map(row -> String.valueOf(row.get("ownerId"))).toList();
    }

    private static String issueToken(MarketTestWorld f, Actor actor) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore()
                    .insert(new Session(
                            f.s.security.hash(token), 0, actor.userId(), f.time.instant().plusSeconds(3600), false));
            return null;
        });
        return token;
    }
}
