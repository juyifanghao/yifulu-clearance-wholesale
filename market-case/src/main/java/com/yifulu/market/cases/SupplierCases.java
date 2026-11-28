package com.yifulu.market.cases;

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
    private final CaseSupport s;

    public SupplierCases(CaseSupport support) {
        this.s = support;
    }

    public Supplier create(Actor actor, String key, Commands.SupplierCreate c) {
        return s.write(actor, "CreateSupplier", key, c, Supplier.class,
                tx -> s.merchant(tx, actor, c.merchantId(), "merchant.staff.manage"),
                tx -> {
                    var merchant = tx.get(Merchant.class, c.merchantId());
                    require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    var supplier = new Supplier(s.id("sup"), 0, merchant.id(), c.name(), c.contactName(),
                            c.contactPhone(), "ACTIVE", Set.of(), "", "", c.note());
                    tx.save(supplier, -1);
                    s.emit(tx, actor, "SupplierCreated", supplier);
                    return supplier;
                });
    }

    public Supplier update(Actor actor, String key, Commands.SupplierUpdate c) {
        return s.write(actor, "UpdateSupplier", key, c, Supplier.class,
                tx -> s.merchant(tx, actor, tx.get(Supplier.class, c.supplierId()).merchantId(),
                        "merchant.staff.manage"),
                tx -> {
                    var old = tx.get(Supplier.class, c.supplierId());
                    require(tx.get(Merchant.class, old.merchantId()).state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    var next = old.update(c.name(), c.contactName(), c.contactPhone(), c.note());
                    tx.save(next, old.version());
                    s.emit(tx, actor, "SupplierUpdated", next);
                    return next;
                });
    }

    public Supplier setState(Actor actor, String key, Commands.SupplierStateChange c) {
        return s.write(actor, "ChangeSupplierState", key, c, Supplier.class,
                tx -> s.merchant(tx, actor, tx.get(Supplier.class, c.supplierId()).merchantId(),
                        "merchant.staff.manage"),
                tx -> {
                    Checks.text(c.reason(), "REASON", 500);
                    var old = tx.get(Supplier.class, c.supplierId());
                    require(tx.get(Merchant.class, old.merchantId()).state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    var next = old.changeState(c.state(), old.note());
                    tx.save(next, old.version());
                    s.emit(tx, actor, "SupplierStateChanged", next);
                    return next;
                });
    }

    public Supplier setMembers(Actor actor, String key, Commands.SupplierMembersSet c) {
        return s.write(actor, "SetSupplierMembers", key, c, Supplier.class,
                tx -> s.merchant(tx, actor, tx.get(Supplier.class, c.supplierId()).merchantId(),
                        "merchant.staff.manage"),
                tx -> {
                    var old = tx.get(Supplier.class, c.supplierId());
                    require(tx.get(Merchant.class, old.merchantId()).state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    var sortedMembers = new TreeSet<String>();
                    if (c.memberUserIds() != null) {
                        for (String uid : c.memberUserIds()) {
                            sortedMembers.add(Checks.text(uid, "USER_ID", 80));
                        }
                    }
                    for (String uid : sortedMembers) {
                        var account = tx.getForUpdate(UserAccount.class, uid);
                        require(account.enabled(), "ACCOUNT_DISABLED");
                    }
                    var next = old.withMembers(sortedMembers);
                    tx.save(next, old.version());
                    s.emit(tx, actor, "SupplierMembersChanged", next);
                    return next;
                });
    }

    public Supplier revokeApiKey(Actor actor, String key, Commands.SupplierId c) {
        return s.write(actor, "RevokeSupplierApiKey", key, c, Supplier.class,
                tx -> s.merchant(tx, actor, tx.get(Supplier.class, c.supplierId()).merchantId(),
                        "merchant.staff.manage"),
                tx -> {
                    var old = tx.get(Supplier.class, c.supplierId());
                    var next = old.revokeApiKey();
                    tx.save(next, old.version());
                    s.emit(tx, actor, "SupplierApiKeyRevoked", next);
                    return next;
                });
    }

    /**
     * 签发或轮换供应商回传 API 密钥。
     * 明文仅本次响应返回一次，绝不写入数据库、CommandReceipt、AuditEntry 或 Outbox。
     */
    public Map<String, Object> rotateApiKey(Actor actor, String supplierId) {
        Checks.text(supplierId, "SUPPLIER_ID", 80);
        return s.uow.transact(tx -> {
            s.user(tx, actor);
            var old = tx.get(Supplier.class, supplierId);
            s.merchant(tx, actor, old.merchantId(), "merchant.staff.manage");
            require(tx.get(Merchant.class, old.merchantId()).state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
            require(old.active(), "SUPPLIER_DISABLED");
            String rawKey = "supk_" + s.security.token();
            String prefix = rawKey.substring(0, Math.min(12, rawKey.length()));
            String hash = s.security.hash(rawKey);
            var next = old.withApiKey(hash, prefix);
            tx.save(next, old.version());
            tx.save(new AuditEntry(s.id("audit"), 0, actor.userId(), next.merchantId(),
                    "RotateSupplierApiKey", "Supplier", next.id(), "prefix:" + prefix, s.now()), -1);
            s.emit(tx, actor, "SupplierApiKeyRotated", next);
            var out = new LinkedHashMap<String, Object>();
            out.put("supplierId", next.id());
            out.put("apiKeyPrefix", prefix);
            out.put("apiKey", rawKey);
            return out;
        });
    }
}
