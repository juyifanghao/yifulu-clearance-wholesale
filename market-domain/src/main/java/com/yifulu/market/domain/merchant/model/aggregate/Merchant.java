package com.yifulu.market.domain.merchant.model.aggregate;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * 经营主体，不是强制的企业买家身份。members 仅保留旧快照迁移，运行时授权统一来自 RoleBinding。
 * sellerType 为卖家身份与公开徽标类型（SELF_OPERATED 自营、FACTORY 工厂、MERCHANT 普通商家），仅由平台审核员设定；
 * 它不同于 vNext 按商品/Offer 划分的库存与履约经营模式（SELF_OPERATED / THIRD_PARTY_MANAGED / THIRD_PARTY_DIRECT），
 * 也不单独构成真实收款通道启用依据。selfOperated 为兼容旧快照保留并始终由 sellerType 派生。
 */
@AggregateCode("Merchant")
public record Merchant(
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
        SellerType sellerType,
        MerchantTaxPolicy taxPolicy) implements Aggregate {
    public Merchant {
        Checks.text(id, "ID", 80);
        Checks.text(ownerId, "OWNER", 80);
        Checks.text(legalName, "NAME", 120);
        Checks.text(qualificationRef, "QUALIFICATION", 160);
        categories = Set.copyOf(categories);
        var copy = new TreeMap<String, Set<String>>();
        members.forEach((k, v) -> copy.put(k, Set.copyOf(v)));
        members = Collections.unmodifiableMap(copy);
        state = MerchantState.parse(state).name();
        sellerType = sellerType == null ? (selfOperated ? SellerType.SELF_OPERATED : SellerType.MERCHANT) : sellerType;
        selfOperated = sellerType == SellerType.SELF_OPERATED;
        taxPolicy = taxPolicy == null ? MerchantTaxPolicy.defaultFor(sellerType) : taxPolicy;
        if (selfOperated) {
            require(taxPolicy.supportsOnlineInvoicing(), MerchantErrorCode.SELF_OPERATED_INVOICE_POLICY_REQUIRED);
        }
    }

    public Merchant(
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
            SellerType sellerType) {
        this(id, version, ownerId, legalName, qualificationRef, categories, members, state, reason, payeeRef,
                selfOperated, sellerType, null);
    }

    public Merchant(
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
            boolean selfOperated) {
        this(id, version, ownerId, legalName, qualificationRef, categories, members, state, reason, payeeRef,
                selfOperated, null, null);
    }

    @Override
    public String merchantId() {
        return id;
    }

    public MerchantState stateEnum() {
        return MerchantState.parse(state);
    }

    public boolean isActive() {
        return stateEnum().isActive();
    }

    public void sell(String category) {
        require(isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
        require(category != null && categories.contains(category), MerchantErrorCode.CATEGORY_NOT_ALLOWED);
    }

    public Merchant review(boolean approved, String note, String receivingRef, SellerType approvedSellerType) {
        require(stateEnum().isReviewable(), SharedDomainErrorCode.INVALID_MERCHANT_STATE);
        Checks.text(note, "REVIEW_REASON", 500);
        SellerType nextType = !approved
                ? SellerType.MERCHANT
                : (approvedSellerType == null ? SellerType.MERCHANT : approvedSellerType);
        return new Merchant(id, version + 1, ownerId, legalName, qualificationRef, categories, members,
                (approved ? MerchantState.ACTIVE : MerchantState.REJECTED).name(), note, receivingRef,
                nextType == SellerType.SELF_OPERATED, nextType, MerchantTaxPolicy.defaultFor(nextType));
    }

    public Merchant review(boolean approved, String note, String receivingRef) {
        return review(approved, note, receivingRef, null);
    }

    public Merchant changeSellerType(SellerType nextSellerType, String note) {
        require(isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
        Checks.text(note, "REASON", 500);
        require(nextSellerType != null, CommonErrorCode.INVALID_SELLER_TYPE);
        require(nextSellerType != sellerType, MerchantErrorCode.SELLER_TYPE_UNCHANGED);
        MerchantTaxPolicy nextTaxPolicy;
        if (nextSellerType == SellerType.SELF_OPERATED) {
            nextTaxPolicy = taxPolicy.supportsOnlineInvoicing()
                    ? taxPolicy
                    : MerchantTaxPolicy.defaultFor(SellerType.SELF_OPERATED);
        } else if (sellerType == SellerType.SELF_OPERATED) {
            nextTaxPolicy = MerchantTaxPolicy.defaultFor(nextSellerType);
        } else {
            nextTaxPolicy = taxPolicy;
        }
        return new Merchant(id, version + 1, ownerId, legalName, qualificationRef, categories, members, state, note,
                payeeRef, nextSellerType == SellerType.SELF_OPERATED, nextSellerType, nextTaxPolicy);
    }

    public Merchant resubmit(String qualifiedRef, Set<String> requestedCategories) {
        require(stateEnum().isResubmittable(), SharedDomainErrorCode.INVALID_MERCHANT_STATE);
        return new Merchant(id, version + 1, ownerId, legalName, qualifiedRef, requestedCategories, members,
                MerchantState.APPLIED.name(), "", payeeRef, false, SellerType.MERCHANT,
                MerchantTaxPolicy.defaultFor(SellerType.MERCHANT));
    }

    public Merchant suspend(String note) {
        require(isActive(), SharedDomainErrorCode.INVALID_MERCHANT_STATE);
        Checks.text(note, "REASON", 500);
        return new Merchant(id, version + 1, ownerId, legalName, qualificationRef, categories, members,
                MerchantState.SUSPENDED.name(), note, payeeRef, selfOperated, sellerType, taxPolicy);
    }

    public Merchant restore(String note) {
        require(stateEnum().isSuspended(), SharedDomainErrorCode.INVALID_MERCHANT_STATE);
        Checks.text(note, "REASON", 500);
        return new Merchant(id, version + 1, ownerId, legalName, qualificationRef, categories, members,
                MerchantState.ACTIVE.name(), note, payeeRef, selfOperated, sellerType, taxPolicy);
    }

    public Merchant updateTaxPolicy(MerchantTaxPolicy nextPolicy) {
        require(isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
        Checks.notNull(nextPolicy, "TAX_POLICY");
        if (selfOperated) {
            require(nextPolicy.supportsOnlineInvoicing(), MerchantErrorCode.SELF_OPERATED_INVOICE_POLICY_REQUIRED);
        }
        return new Merchant(id, version + 1, ownerId, legalName, qualificationRef, categories, members,
                state, reason, payeeRef, selfOperated, sellerType, nextPolicy);
    }
}
