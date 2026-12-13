package com.yifulu.market.api.dto.merchant;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.List;
import java.util.Map;
import java.util.Set;

public record MerchantResponseDTO(
        String id,
        long version,
        String ownerId,
        String legalName,
        String qualificationRef,
        Set<String> categories,
        Map<String, Set<String>> members,
        String state,
        String reason,
        String payeeRef,
        boolean selfOperated,
        String sellerType,
        MerchantTaxPolicyDTO taxPolicy,
        String readinessState,
        List<String> readinessMissingItems) implements HttpData {
    public MerchantResponseDTO(
            String id,
            long version,
            String ownerId,
            String legalName,
            String qualificationRef,
            Set<String> categories,
            Map<String, Set<String>> members,
            String state,
            String reason,
            String payeeRef,
            boolean selfOperated,
            String sellerType) {
        this(
                id,
                version,
                ownerId,
                legalName,
                qualificationRef,
                categories,
                members,
                state,
                reason,
                payeeRef,
                selfOperated,
                sellerType,
                new MerchantTaxPolicyDTO(
                        selfOperated ? Set.of("NORMAL", "SPECIAL") : Set.of(),
                        true,
                        true,
                        7),
                "ACTIVE".equals(state)
                        ? (payeeRef != null && !payeeRef.isBlank() ? "READY_FOR_TRADE" : "APPROVED_PENDING_PAYEE")
                        : state,
                List.of());
    }
}
