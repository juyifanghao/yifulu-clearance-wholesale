package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.identity.RoleBindingResponseDTO;
import com.yifulu.market.api.dto.identity.RoleDefinitionResponseDTO;
import com.yifulu.market.api.dto.identity.UserAccountResponseDTO;
import com.yifulu.market.api.dto.merchant.FreightPolicyResponseDTO;
import com.yifulu.market.api.dto.merchant.MerchantResponseDTO;
import com.yifulu.market.api.dto.merchant.MerchantTaxPolicyDTO;
import com.yifulu.market.api.dto.merchant.PickupPointResponseDTO;
import com.yifulu.market.api.dto.merchant.StorefrontFreightConfigResponseDTO;
import com.yifulu.market.api.dto.merchant.StorefrontResponseDTO;
import com.yifulu.market.api.dto.merchant.SupplierResponseDTO;
import com.yifulu.market.api.dto.operations.EvidenceResponseDTO;
import com.yifulu.market.api.dto.payment.ReconciliationResponseDTO;
import com.yifulu.market.api.dto.trade.AppointmentResponseDTO;
import com.yifulu.market.cases.merchant.MerchantReadinessEvaluator;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.StaticRoleView;
import com.yifulu.market.domain.identity.model.valobj.UserRoleBinding;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.trade.model.valobj.FreightPolicy;
import com.yifulu.market.domain.trade.model.valobj.StorefrontFreightConfig;
import java.util.Collections;
import java.util.Map;
import java.util.TreeMap;

/** 身份权限、商家资料、供应商与运营治理响应映射。 */
final class GovernanceResponseMapper {
    private GovernanceResponseMapper() {
    }

    static RoleBindingResponseDTO from(UserRoleBinding value) {
        if (value == null)
            return null;
        return new RoleBindingResponseDTO(
                value.id(),
                value.version(),
                value.ownerId(),
                value.scopeType(),
                value.scopeId(),
                value.roleId(),
                value.enabled());
    }

    static RoleDefinitionResponseDTO from(StaticRoleView value) {
        if (value == null)
            return null;
        return new RoleDefinitionResponseDTO(
                value.id(),
                value.version(),
                value.scopeType(),
                value.scopeId(),
                value.code(),
                value.name(),
                value.permissions(),
                value.enabled());
    }

    static UserAccountResponseDTO from(UserAccount value) {
        if (value == null)
            return null;
        return new UserAccountResponseDTO(
                value.id(),
                value.version(),
                value.login(),
                value.platformRoles(),
                value.enabled());
    }

    static MerchantTaxPolicyDTO from(MerchantTaxPolicy value) {
        if (value == null)
            return null;
        return new MerchantTaxPolicyDTO(
                value.supportedInvoiceTypes(),
                value.priceTaxInclusive(),
                value.freightInvoicable(),
                value.issueLeadDays());
    }

    static MerchantResponseDTO from(Merchant value) {
        if (value == null)
            return null;
        return from(value, MerchantReadinessEvaluator.evaluate(value, null, null));
    }

    static MerchantResponseDTO from(Merchant value, MerchantReadinessEvaluator.Result readiness) {
        if (value == null)
            return null;
        var resolvedReadiness = readiness != null
                ? readiness
                : MerchantReadinessEvaluator.evaluate(value, null, null);
        return new MerchantResponseDTO(
                value.id(),
                value.version(),
                value.ownerId(),
                value.legalName(),
                value.qualificationRef(),
                value.categories(),
                value.members(),
                value.state(),
                value.reason(),
                value.payeeRef(),
                value.selfOperated(),
                value.sellerType() == null ? null : value.sellerType().name(),
                from(value.taxPolicy()),
                resolvedReadiness.state().name(),
                resolvedReadiness.missingItems());
    }

    static PickupPointResponseDTO from(PickupPoint value) {
        if (value == null)
            return null;
        return new PickupPointResponseDTO(
                value.id(),
                value.version(),
                value.merchantId(),
                value.name(),
                value.address(),
                value.contactPhone(),
                value.businessHours(),
                value.enabled(),
                value.updatedAt(),
                value.supportsHeavyClearance());
    }

    static StorefrontResponseDTO from(Storefront value) {
        if (value == null)
            return null;
        return new StorefrontResponseDTO(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.shopName(),
                value.logoRef(),
                value.intro(),
                value.servicePhone(),
                value.pickupAddress(),
                value.updatedAt(),
                from(value.freightConfig()));
    }

    private static StorefrontFreightConfigResponseDTO from(StorefrontFreightConfig config) {
        if (config == null || config.isEmpty()) {
            return new StorefrontFreightConfigResponseDTO(null, Map.of());
        }
        var listingMap = new TreeMap<String, FreightPolicyResponseDTO>();
        for (var entry : config.listingPolicies().entrySet()) {
            listingMap.put(entry.getKey(), from(entry.getValue()));
        }
        return new StorefrontFreightConfigResponseDTO(
                from(config.defaultPolicy()),
                Collections.unmodifiableMap(listingMap));
    }

    static FreightPolicyResponseDTO from(FreightPolicy policy) {
        if (policy == null) {
            return null;
        }
        return new FreightPolicyResponseDTO(
                policy.mode().name(),
                policy.fixedFeeCents(),
                policy.firstUnits(),
                policy.firstFeeCents(),
                policy.nextUnits(),
                policy.nextFeeCents(),
                policy.unitGrossWeightGrams(),
                policy.firstWeightGrams(),
                policy.stepWeightGrams(),
                policy.stepFeeCents(),
                policy.estimatedMinCents(),
                policy.estimatedMaxCents(),
                policy.logisticsNote(),
                policy.handlingTerms());
    }

    static SupplierResponseDTO from(Supplier value) {
        if (value == null)
            return null;
        return new SupplierResponseDTO(
                value.id(),
                value.version(),
                value.merchantId(),
                value.name(),
                value.contactName(),
                value.contactPhone(),
                value.state(),
                value.memberUserIds(),
                value.apiKeyPrefix(),
                value.note());
    }

    static EvidenceResponseDTO from(Evidence value) {
        return from(value, null);
    }

    static EvidenceResponseDTO from(Evidence value, String publicUrl) {
        if (value == null)
            return null;
        return new EvidenceResponseDTO(
                value.id(),
                value.version(),
                value.ownerId(),
                value.mediaType(),
                value.sha256(),
                value.sizeBytes(),
                value.purpose(),
                value.createdAt(),
                publicUrl);
    }

    static AppointmentResponseDTO from(Appointment value) {
        if (value == null)
            return null;
        return new AppointmentResponseDTO(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.lotId(),
                value.requestedAt(),
                value.message(),
                value.state(),
                value.reply(),
                value.contactPhone());
    }

    static ReconciliationResponseDTO from(Reconciliation value) {
        if (value == null)
            return null;
        return new ReconciliationResponseDTO(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.createdAt(),
                value.sourceReference(),
                value.mismatches(),
                value.comparedRows(),
                value.periodStart(),
                value.periodEnd(),
                value.channel(),
                value.payeeRef(),
                value.comparedPayments(),
                value.comparedRefunds(),
                value.status());
    }
}
