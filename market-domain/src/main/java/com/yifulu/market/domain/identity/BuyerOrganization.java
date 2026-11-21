package com.yifulu.market.domain.identity;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Checks;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 企业或个体经营者的采购主体。
 *
 * 建档不等于认证通过，因此 verificationStatus 初始为 UNVERIFIED。
 */
public record BuyerOrganization(
        String id,
        long version,
        String ownerId,
        String legalName,
        String subjectType,
        String verificationStatus,
        boolean enabled
) implements Aggregate {
    public BuyerOrganization {
        Checks.text(id, "BUYER_ORG_ID", 80);
        Checks.text(ownerId, "BUYER_ORG_OWNER", 80);
        Checks.text(legalName, "BUYER_ORG_NAME", 160);
        require(Set.of("ENTERPRISE", "SOLE_PROPRIETOR").contains(subjectType), "INVALID_BUYER_ORG_TYPE");
        require(
                Set.of("UNVERIFIED", "VERIFIED", "REJECTED").contains(verificationStatus),
                "INVALID_BUYER_VERIFICATION"
        );
    }

    @Override
    public String state() {
        return enabled ? "ACTIVE" : "DISABLED";
    }
}
