package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;

/** 身份权限、商家资料、供应商与运营治理响应映射。 */
final class GovernanceResponseMapper {
    private GovernanceResponseMapper() {
    }

    static CommandResponses.RoleBinding from(RoleBinding value) {
        if (value == null)
            return null;
        return new CommandResponses.RoleBinding(
                value.id(),
                value.version(),
                value.ownerId(),
                value.scopeType(),
                value.scopeId(),
                value.roleId(),
                value.enabled());
    }

    static CommandResponses.RoleDefinition from(RoleDefinition value) {
        if (value == null)
            return null;
        return new CommandResponses.RoleDefinition(
                value.id(),
                value.version(),
                value.scopeType(),
                value.scopeId(),
                value.code(),
                value.name(),
                value.permissions(),
                value.enabled());
    }

    static CommandResponses.UserAccount from(UserAccount value) {
        if (value == null)
            return null;
        return new CommandResponses.UserAccount(
                value.id(),
                value.version(),
                value.login(),
                value.platformRoles(),
                value.enabled());
    }

    static CommandResponses.Merchant from(Merchant value) {
        if (value == null)
            return null;
        return new CommandResponses.Merchant(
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
                value.sellerType() == null ? null : value.sellerType().name());
    }

    static CommandResponses.PickupPoint from(PickupPoint value) {
        if (value == null)
            return null;
        return new CommandResponses.PickupPoint(
                value.id(),
                value.version(),
                value.merchantId(),
                value.name(),
                value.address(),
                value.contactPhone(),
                value.businessHours(),
                value.enabled(),
                value.updatedAt());
    }

    static CommandResponses.Storefront from(Storefront value) {
        if (value == null)
            return null;
        return new CommandResponses.Storefront(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.shopName(),
                value.logoRef(),
                value.intro(),
                value.servicePhone(),
                value.pickupAddress(),
                value.updatedAt());
    }

    static CommandResponses.Supplier from(Supplier value) {
        if (value == null)
            return null;
        return new CommandResponses.Supplier(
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

    static CommandResponses.Evidence from(Evidence value) {
        return from(value, null);
    }

    static CommandResponses.Evidence from(Evidence value, String publicUrl) {
        if (value == null)
            return null;
        return new CommandResponses.Evidence(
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

    static CommandResponses.Appointment from(Appointment value) {
        if (value == null)
            return null;
        return new CommandResponses.Appointment(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.lotId(),
                value.requestedAt(),
                value.message(),
                value.state(),
                value.reply());
    }

    static CommandResponses.Reconciliation from(Reconciliation value) {
        if (value == null)
            return null;
        return new CommandResponses.Reconciliation(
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
