package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Records.AuditEntry;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.Checks;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** 代发供应商档案、供应商账号绑定与回调 API 凭证管理。 */
public final class SupplierCases {
    private final CaseSupport caseSupport;

    public SupplierCases(CaseSupport support) {
        this.caseSupport = support;
    }

    public Supplier create(Actor actor, String key, ScalarRequests.SupplierCreate command) {
        return caseSupport.write(actor, "CreateSupplier", key, command, Supplier.class,
                tx -> caseSupport.merchant(tx, actor, command.merchantId(), "merchant.staff.manage"),
                tx -> {
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    var supplier = new Supplier(caseSupport.id("sup"), 0, merchant.id(), command.name(),
                            command.contactName(),
                            command.contactPhone(), "ACTIVE", Set.of(), "", "", command.note());
                    tx.save(supplier, -1);
                    caseSupport.emit(tx, actor, "SupplierCreated", supplier);
                    return supplier;
                });
    }

    public Supplier update(Actor actor, String key, ScalarRequests.SupplierUpdate command) {
        return caseSupport.write(actor, "UpdateSupplier", key, command, Supplier.class,
                tx -> caseSupport.merchant(tx, actor, tx.get(Supplier.class, command.supplierId()).merchantId(),
                        "merchant.staff.manage"),
                tx -> {
                    var old = tx.get(Supplier.class, command.supplierId());
                    require(tx.get(Merchant.class, old.merchantId()).state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    var next = old.update(command.name(), command.contactName(), command.contactPhone(),
                            command.note());
                    tx.save(next, old.version());
                    caseSupport.emit(tx, actor, "SupplierUpdated", next);
                    return next;
                });
    }

    public Supplier setState(Actor actor, String key, ScalarRequests.SupplierStateChange command) {
        return caseSupport.write(actor, "ChangeSupplierState", key, command, Supplier.class,
                tx -> caseSupport.merchant(tx, actor, tx.get(Supplier.class, command.supplierId()).merchantId(),
                        "merchant.staff.manage"),
                tx -> {
                    Checks.text(command.reason(), "REASON", 500);
                    var old = tx.get(Supplier.class, command.supplierId());
                    require(tx.get(Merchant.class, old.merchantId()).state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    var next = old.changeState(command.state(), old.note());
                    tx.save(next, old.version());
                    caseSupport.emit(tx, actor, "SupplierStateChanged", next);
                    return next;
                });
    }

    public Supplier setMembers(Actor actor, String key, ScalarRequests.SupplierMembersSet command) {
        return caseSupport.write(
                actor,
                "SetSupplierMembers",
                key,
                command,
                Supplier.class,
                tx -> {
                    var existingSupplier = tx.get(Supplier.class, command.supplierId());
                    var merchant = caseSupport.merchant(
                            tx, actor, existingSupplier.merchantId(), "merchant.staff.manage");
                    var requestedMembers = new TreeSet<String>();
                    if (command.memberUserIds() != null) {
                        for (String uid : command.memberUserIds()) {
                            requestedMembers.add(Checks.text(uid, "USER_ID", 80));
                        }
                    }
                    if (!existingSupplier.memberUserIds().containsAll(requestedMembers)) {
                        require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    }
                },
                tx -> {
                    var old = tx.get(Supplier.class, command.supplierId());
                    var sortedMembers = new TreeSet<String>();
                    if (command.memberUserIds() != null) {
                        for (String uid : command.memberUserIds()) {
                            sortedMembers.add(Checks.text(uid, "USER_ID", 80));
                        }
                    }
                    boolean addingNewMember = !old.memberUserIds().containsAll(sortedMembers);
                    if (addingNewMember) {
                        require(tx.get(Merchant.class, old.merchantId()).state().equals("ACTIVE"),
                                "MERCHANT_NOT_ACTIVE");
                    }
                    for (String uid : sortedMembers) {
                        var account = tx.getForUpdate(UserAccount.class, uid);
                        if (!old.hasMember(uid)) {
                            require(account.enabled(), "ACCOUNT_DISABLED");
                        }
                    }
                    var next = old.withMembers(sortedMembers);
                    tx.save(next, old.version());
                    caseSupport.emit(tx, actor, "SupplierMembersChanged", next);
                    return next;
                });
    }

    public Supplier revokeApiKey(Actor actor, String key, ScalarRequests.SupplierId command) {
        return caseSupport.write(actor, "RevokeSupplierApiKey", key, command, Supplier.class,
                tx -> caseSupport.merchant(tx, actor, tx.get(Supplier.class, command.supplierId()).merchantId(),
                        "merchant.staff.manage"),
                tx -> {
                    var old = tx.get(Supplier.class, command.supplierId());
                    var next = old.revokeApiKey();
                    tx.save(next, old.version());
                    caseSupport.emit(tx, actor, "SupplierApiKeyRevoked", next);
                    return next;
                });
    }

    /**
     * 签发或轮换供应商回传 API 密钥。
     * 明文仅本次响应返回一次，绝不写入数据库、CommandReceipt、AuditEntry 或 Outbox。
     */
    public Map<String, Object> rotateApiKey(Actor actor, String supplierId) {
        Checks.text(supplierId, "SUPPLIER_ID", 80);
        return caseSupport.uow.transact(tx -> {
            caseSupport.user(tx, actor);
            var old = tx.get(Supplier.class, supplierId);
            caseSupport.merchant(tx, actor, old.merchantId(), "merchant.staff.manage");
            require(tx.get(Merchant.class, old.merchantId()).state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
            require(old.active(), "SUPPLIER_DISABLED");
            String rawKey = "supk_" + caseSupport.security.token();
            String prefix = rawKey.substring(0, Math.min(12, rawKey.length()));
            String hash = caseSupport.security.hash(rawKey);
            var next = old.withApiKey(hash, prefix);
            tx.save(next, old.version());
            tx.save(new AuditEntry(caseSupport.id("audit"), 0, actor.userId(), next.merchantId(),
                    "RotateSupplierApiKey", "Supplier", next.id(), "prefix:" + prefix, caseSupport.now()), -1);
            caseSupport.emit(tx, actor, "SupplierApiKeyRotated", next);
            var out = new LinkedHashMap<String, Object>();
            out.put("supplierId", next.id());
            out.put("apiKeyPrefix", prefix);
            out.put("apiKey", rawKey);
            return out;
        });
    }
}
