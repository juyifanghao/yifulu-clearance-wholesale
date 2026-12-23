package com.yifulu.market.api.dto.identity;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.List;
import java.util.Set;

/** 当前登录身份、绑定手机号、平台权限及所属商家/供应商工作空间响应（对应 {@code GET /api/me}）。 */
public record IdentityMeResponseDTO(
        String id,
        String login,
        String phone,
        List<String> workspaces,
        Set<String> platformRoles,
        Set<String> permissions,
        long platformRevision,
        List<MerchantScopeDTO> merchants,
        List<SupplierScopeDTO> suppliers) implements HttpData {
    public IdentityMeResponseDTO(
            String id,
            String login,
            List<String> workspaces,
            Set<String> platformRoles,
            Set<String> permissions,
            long platformRevision,
            List<MerchantScopeDTO> merchants,
            List<SupplierScopeDTO> suppliers) {
        this(id, login, "", workspaces, platformRoles, permissions, platformRevision, merchants, suppliers);
    }
    public record MerchantScopeDTO(
            String id,
            String name,
            String state,
            String sellerType,
            boolean owner,
            Set<String> roles,
            Set<String> permissions,
            long revision) implements HttpData {}

    public record SupplierScopeDTO(
            String id,
            String merchantId,
            String name,
            String state) implements HttpData {}
}
