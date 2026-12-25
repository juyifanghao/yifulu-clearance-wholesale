package com.yifulu.market.cases.merchant;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierIdRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierStateChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierUpdateRequestDTO;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.AuditAction;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.Checks;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 代发供应商档案、供应商账号绑定与回调 API 凭证管理。 */
@Service
public class SupplierCases {
    private static final int MAX_SUPPLIER_MEMBERS = 50;

    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final AuditLogStore auditLogs;

    public SupplierCases(CaseSupport support) {
        this(support, support, support, support, Objects.requireNonNull(support, "support").auditLogStore());
    }

    public SupplierCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this(commandKernel, authorization, eventJournal, runtime,
                Objects.requireNonNull(runtime, "runtime").auditLogStore());
    }

    @Autowired
    public SupplierCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            AuditLogStore auditLogs) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.auditLogs = Objects.requireNonNull(auditLogs, "auditLogs");
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "CreateSupplier")
    public Supplier create(Actor actor, String key, SupplierCreateRequestDTO command) {
        return commandKernel.write(actor, CommandId.SUPPLIER_CREATE, key, command, Supplier.class,
                tx -> authorization.merchant(tx, actor, command.merchantId(), PermissionCatalog.MERCHANT_STAFF_MANAGE),
                tx -> {
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    var supplier = new Supplier(runtime.id("sup"), 0, merchant.id(), command.name(),
                            command.contactName(),
                            command.contactPhone(), SupplierState.ACTIVE.name(), Set.of(), "", "", command.note());
                    tx.save(supplier, -1);
                    eventJournal.emit(tx, actor, OutboxEventType.SUPPLIER_CREATED, supplier);
                    return supplier;
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "UpdateSupplier")
    public Supplier update(Actor actor, String key, SupplierUpdateRequestDTO command) {
        return commandKernel.write(actor, CommandId.SUPPLIER_UPDATE, key, command, Supplier.class,
                tx -> authorization.merchant(tx, actor, tx.get(Supplier.class, command.supplierId()).merchantId(),
                        PermissionCatalog.MERCHANT_STAFF_MANAGE),
                tx -> {
                    var old = tx.get(Supplier.class, command.supplierId());
                    require(tx.get(Merchant.class, old.merchantId()).isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    var next = old.update(command.name(), command.contactName(), command.contactPhone(),
                            command.note());
                    tx.save(next, old.version());
                    eventJournal.emit(tx, actor, OutboxEventType.SUPPLIER_UPDATED, next);
                    return next;
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ChangeSupplierState")
    public Supplier setState(Actor actor, String key, SupplierStateChangeRequestDTO command) {
        return commandKernel.write(actor, CommandId.SUPPLIER_SET_STATE, key, command, Supplier.class,
                tx -> authorization.merchant(tx, actor, tx.get(Supplier.class, command.supplierId()).merchantId(),
                        PermissionCatalog.MERCHANT_STAFF_MANAGE),
                tx -> {
                    Checks.text(command.reason(), "REASON", 500);
                    var old = tx.get(Supplier.class, command.supplierId());
                    require(tx.get(Merchant.class, old.merchantId()).isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    var next = old.changeState(SupplierState.parse(command.state()), old.note());
                    tx.save(next, old.version());
                    eventJournal.emit(tx, actor, OutboxEventType.SUPPLIER_STATE_CHANGED, next);
                    return next;
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "SetSupplierMembers")
    public Supplier setMembers(Actor actor, String key, SupplierMembersSetRequestDTO command) {
        return commandKernel.write(
                actor,
                CommandId.SUPPLIER_SET_MEMBERS,
                key,
                command,
                Supplier.class,
                tx -> {
                    var existingSupplier = tx.get(Supplier.class, command.supplierId());
                    authorization.merchant(
                            tx, actor, existingSupplier.merchantId(), PermissionCatalog.MERCHANT_STAFF_MANAGE);
                },
                tx -> {
                    // 1. 归一化并排序目标操作员清单；先校验人数上限再加锁查人，新增成员前须确认所属商家处于正常经营态
                    var old = tx.get(Supplier.class, command.supplierId());
                    var sortedMembers = new TreeSet<String>();
                    if (command.memberUserIds() != null) {
                        for (String uid : command.memberUserIds()) {
                            sortedMembers.add(Checks.text(uid, "USER_ID", 80));
                        }
                    }
                    require(sortedMembers.size() <= MAX_SUPPLIER_MEMBERS,
                            MerchantErrorCode.TOO_MANY_SUPPLIER_MEMBERS);
                    boolean addingNewMember = !old.memberUserIds().containsAll(sortedMembers);
                    if (addingNewMember) {
                        require(tx.get(Merchant.class, old.merchantId()).isActive(),
                                MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    }
                    // 2. 按用户 ID 升序加锁校验账号启用态，再更新供应商成员集合
                    for (String uid : sortedMembers) {
                        var account = tx.getForUpdate(UserAccount.class, uid);
                        if (!old.hasMember(uid)) {
                            require(account.enabled(), IdentityErrorCode.TARGET_ACCOUNT_DISABLED);
                        }
                    }
                    var next = old.withMembers(sortedMembers);
                    tx.save(next, old.version());
                    eventJournal.emit(tx, actor, OutboxEventType.SUPPLIER_MEMBERS_CHANGED, next);
                    return next;
                },
                (tx, committed) -> authorization.merchant(tx, actor, committed.merchantId(),
                        PermissionCatalog.MERCHANT_STAFF_MANAGE));
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "RevokeSupplierApiKey")
    public Supplier revokeApiKey(Actor actor, String key, SupplierIdRequestDTO command) {
        return commandKernel.write(actor, CommandId.SUPPLIER_REVOKE_API_KEY, key, command, Supplier.class,
                tx -> authorization.merchant(tx, actor, tx.get(Supplier.class, command.supplierId()).merchantId(),
                        PermissionCatalog.MERCHANT_STAFF_MANAGE),
                tx -> {
                    var old = tx.get(Supplier.class, command.supplierId());
                    var next = old.revokeApiKey();
                    tx.save(next, old.version());
                    eventJournal.emit(tx, actor, OutboxEventType.SUPPLIER_API_KEY_REVOKED, next);
                    return next;
                });
    }

    public record SupplierApiKeyView(String supplierId, String apiKeyPrefix, String apiKey) {}

    /**
     * 签发或轮换供应商回传 API 密钥。
     * 明文仅本次响应返回一次，绝不写入数据库、CommandReceipt、AuditEntry 或 Outbox。
     */
    @RetryOnDeadlock
    @Transactional
    public SupplierApiKeyView rotateApiKey(Actor actor, String supplierId) {
        Checks.text(supplierId, "SUPPLIER_ID", 80);
        return runtime.uow().transact(tx -> {
            authorization.lockActiveUser(tx, actor);
            var old = tx.getForUpdate(Supplier.class, supplierId);
            authorization.merchant(tx, actor, old.merchantId(), PermissionCatalog.MERCHANT_STAFF_MANAGE);
            require(tx.get(Merchant.class, old.merchantId()).isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
            require(old.active(), MerchantErrorCode.SUPPLIER_DISABLED);
            String rawKey = "supk_" + runtime.security().token();
            String prefix = rawKey.substring(0, Math.min(12, rawKey.length()));
            String hash = runtime.security().hash(rawKey);
            var next = old.withApiKey(hash, prefix);
            tx.save(next, old.version());
            auditLogs.append(new AuditEntry(runtime.id("audit"), 0, actor.userId(), next.merchantId(),
                    AuditAction.ROTATE_SUPPLIER_API_KEY.code(), Aggregate.typeCode(Supplier.class), next.id(),
                    "prefix:" + prefix, runtime.now()));
            eventJournal.emit(tx, actor, OutboxEventType.SUPPLIER_API_KEY_ROTATED, next);
            return new SupplierApiKeyView(next.id(), prefix, rawKey);
        });
    }
}
