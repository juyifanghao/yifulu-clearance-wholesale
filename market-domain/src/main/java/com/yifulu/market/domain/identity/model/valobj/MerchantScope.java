package com.yifulu.market.domain.identity.model.valobj;

import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.types.Checks;
import java.util.Set;

/** 单个商家维度经服务端核实的成员与权限作用域快照。 */
public record MerchantScope(
        String merchantId,
        String merchantName,
        String merchantState,
        SellerType sellerType,
        boolean owner,
        Set<String> roles,
        Set<String> permissions,
        long revision) {
    public MerchantScope {
        Checks.text(merchantId, "MERCHANT_ID", 80);
        Checks.text(merchantName, "MERCHANT_NAME", 120);
        Checks.text(merchantState, "MERCHANT_STATE", 40);
        sellerType = sellerType == null ? SellerType.MERCHANT : sellerType;
        roles = Set.copyOf(roles);
        permissions = Set.copyOf(permissions);
    }

    public MerchantScope(
            String merchantId,
            String merchantName,
            String merchantState,
            String rawSellerType,
            boolean owner,
            Set<String> roles,
            Set<String> permissions,
            long revision) {
        this(merchantId, merchantName, merchantState, SellerType.fromNullable(rawSellerType), owner, roles, permissions,
                revision);
    }

    public MerchantScope(
            String merchantId,
            String merchantName,
            String merchantState,
            boolean owner,
            Set<String> roles,
            Set<String> permissions,
            long revision) {
        this(merchantId, merchantName, merchantState, SellerType.MERCHANT, owner, roles, permissions, revision);
    }

    public boolean allows(String permission) {
        return owner || permissions.contains(permission);
    }
}
