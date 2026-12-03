package com.yifulu.market.domain.merchant.model.aggregate;

import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Checks;
import java.util.Collections;
import java.util.Set;
import java.util.TreeSet;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 商家（含公司自营）下属的代发/供货供应商档案。
 * 区别于对买家独立卖货的 Merchant：Supplier 不直接对买家收款，仅参与履约代发与线下对账。
 */
@AggregateCode("Supplier")
public record Supplier(
        String id,
        long version,
        String merchantId,
        String name,
        String contactName,
        String contactPhone,
        String state,
        Set<String> memberUserIds,
        String apiKeyHash,
        String apiKeyPrefix,
        String note) implements Aggregate {
    public Supplier {
        Checks.text(id, "SUPPLIER_ID", 80);
        Checks.text(merchantId, "MERCHANT", 80);
        Checks.text(name, "SUPPLIER_NAME", 120);
        contactName = contactName == null ? "" : contactName.strip();
        if (!contactName.isEmpty())
            Checks.text(contactName, "CONTACT_NAME", 80);
        contactPhone = contactPhone == null ? "" : contactPhone.strip();
        if (!contactPhone.isEmpty())
            Checks.text(contactPhone, "CONTACT_PHONE", 40);
        state = state == null || state.isBlank()
                ? SupplierState.ACTIVE.name()
                : SupplierState.parse(state).name();
        if (memberUserIds == null || memberUserIds.isEmpty()) {
            memberUserIds = Set.of();
        } else {
            require(memberUserIds.size() <= 50, MerchantErrorCode.TOO_MANY_SUPPLIER_MEMBERS);
            var normalized = new TreeSet<String>();
            for (String uid : memberUserIds)
                normalized.add(Checks.text(uid, "USER_ID", 80));
            memberUserIds = Collections.unmodifiableSet(normalized);
        }
        apiKeyHash = apiKeyHash == null ? "" : apiKeyHash.strip();
        apiKeyPrefix = apiKeyPrefix == null ? "" : apiKeyPrefix.strip();
        note = note == null ? "" : note.strip();
        if (!note.isEmpty())
            Checks.text(note, "SUPPLIER_NOTE", 500);
    }

    public SupplierState stateEnum() {
        return SupplierState.parse(state);
    }

    public boolean active() {
        return stateEnum().isActive();
    }
    public boolean hasMember(String userId) {
        return userId != null && memberUserIds.contains(userId);
    }

    public Supplier update(String newName, String newContactName, String newContactPhone, String newNote) {
        return new Supplier(id, version + 1, merchantId, newName, newContactName, newContactPhone,
                state, memberUserIds, apiKeyHash, apiKeyPrefix, newNote);
    }

    public Supplier changeState(SupplierState nextState, String newNote) {
        require(nextState != null, MerchantErrorCode.INVALID_SUPPLIER_STATE);
        return new Supplier(id, version + 1, merchantId, name, contactName, contactPhone,
                nextState.name(), memberUserIds, apiKeyHash, apiKeyPrefix, newNote == null ? note : newNote);
    }

    public Supplier changeState(String nextState, String newNote) {
        return changeState(SupplierState.parse(nextState), newNote);
    }

    public Supplier withMembers(Set<String> members) {
        return new Supplier(id, version + 1, merchantId, name, contactName, contactPhone,
                state, members, apiKeyHash, apiKeyPrefix, note);
    }

    public Supplier withApiKey(String nextHash, String nextPrefix) {
        return new Supplier(id, version + 1, merchantId, name, contactName, contactPhone,
                state, memberUserIds, nextHash, nextPrefix, note);
    }

    public Supplier revokeApiKey() {
        return new Supplier(id, version + 1, merchantId, name, contactName, contactPhone,
                state, memberUserIds, "", "", note);
    }
}
