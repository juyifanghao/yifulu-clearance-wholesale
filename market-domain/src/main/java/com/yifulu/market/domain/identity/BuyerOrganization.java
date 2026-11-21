package com.yifulu.market.domain.identity;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Checks;
import static com.yifulu.market.types.BusinessException.require;

/** 采购主体，不等同于自然人账号或供货商 Merchant。认证状态不因创建组织自动通过。 */
public record BuyerOrganization(String id, long version, String ownerId, String legalName,
                                String subjectType, String verificationStatus, boolean enabled) implements Aggregate {
    public BuyerOrganization {
        Checks.text(id, "BUYER_ORG_ID", 80);
        Checks.text(ownerId, "BUYER_ORG_OWNER", 80);
        Checks.text(legalName, "BUYER_ORG_NAME", 160);
        require(java.util.Set.of("ENTERPRISE", "SOLE_PROPRIETOR").contains(subjectType), "INVALID_BUYER_ORG_TYPE");
        require(java.util.Set.of("UNVERIFIED", "VERIFIED", "REJECTED").contains(verificationStatus), "INVALID_BUYER_VERIFICATION");
    }
    @Override public String state() { return enabled ? "ACTIVE" : "DISABLED"; }
}
