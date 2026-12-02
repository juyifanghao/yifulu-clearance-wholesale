package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.*;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import com.yifulu.market.types.*;
import java.time.*;
import java.util.*;
import java.util.function.*;
import static com.yifulu.market.types.BusinessException.require;
/** 用例工作单元：授权复核 -> 幂等回执 -> 领域操作 -> 审计/事件 -> 一次提交。 */
public final class CaseSupport implements CommandKernel, ActorAuthorization, EventJournal, CaseRuntime {
    public enum TxOutcome {
        COMMITTED, REJECTED, UNKNOWN
    }

    public record CommandExecutionOutcome(TxOutcome txOutcome, boolean replayed) {
        public static final CommandExecutionOutcome UNKNOWN_OUTCOME = new CommandExecutionOutcome(TxOutcome.UNKNOWN,
                false);
        public static final CommandExecutionOutcome REJECTED_OUTCOME = new CommandExecutionOutcome(TxOutcome.REJECTED,
                false);

        public static CommandExecutionOutcome committed(boolean replayed) {
            return new CommandExecutionOutcome(TxOutcome.COMMITTED, replayed);
        }
    }

    public static final class CommandOutcomeScope implements AutoCloseable {
        private final CommandOutcomeScope previous;
        private CommandExecutionOutcome outcome = CommandExecutionOutcome.UNKNOWN_OUTCOME;

        private CommandOutcomeScope(CommandOutcomeScope previous) {
            this.previous = previous;
        }

        public CommandExecutionOutcome outcome() {
            return outcome;
        }

        void record(CommandExecutionOutcome next) {
            if (next != null) {
                this.outcome = next;
            }
        }

        @Override
        public void close() {
            if (previous == null) {
                CURRENT_OUTCOME.remove();
            } else {
                CURRENT_OUTCOME.set(previous);
            }
        }
    }

    private static final ThreadLocal<CommandOutcomeScope> CURRENT_OUTCOME = new ThreadLocal<>();

    private static final Set<String> NON_DEFINITE_ERROR_CODES = Set.of(
            "DATABASE_RETRYABLE_CONFLICT",
            "DATABASE_CONSTRAINT_CONFLICT",
            "VERSION_CONFLICT",
            "UNIQUE_CLAIM_CONFLICT",
            "IDEMPOTENCY_CONFLICT",
            "IDEMPOTENCY_TYPE_CONFLICT",
            "PAYMENT_RESULT_UNKNOWN",
            "WAYBILL_OUTCOME_UNKNOWN",
            "WECHAT_REFUND_STATE_UNKNOWN",
            "INTERNAL_ERROR",
            "RATE_LIMITED",
            "UNAUTHORIZED",
            "REQUEST_TIMEOUT",
            "FORBIDDEN",
            "ACCOUNT_DISABLED",
            "SUPPLIER_DISABLED",
            "MAKER_CHECKER_REQUIRED",
            "SELF_APPROVAL_FORBIDDEN",
            "SELF_ARBITRATION_FORBIDDEN",
            "SELF_DISABLE_FORBIDDEN",
            "NOT_FOUND");

    public static CommandOutcomeScope openCommandOutcomeScope() {
        var next = new CommandOutcomeScope(CURRENT_OUTCOME.get());
        CURRENT_OUTCOME.set(next);
        return next;
    }

    @Override
    public void recordCommandOutcome(CommandExecutionOutcome outcome) {
        var scope = CURRENT_OUTCOME.get();
        if (scope != null) {
            scope.record(outcome);
        }
    }

    public static boolean isDefiniteActionRejection(BusinessException ex) {
        if (ex == null || ex instanceof DatabaseRetryableConflict) {
            return false;
        }
        String code = ex.code();
        if (code == null || code.isBlank()) {
            return false;
        }
        if (NON_DEFINITE_ERROR_CODES.contains(code)) {
            return false;
        }
        return !code.startsWith("WECHAT_HTTP_");
    }

    public final UnitOfWork uow;
    public final Codec codec;
    public final SecurityPort security;
    public final Clock clock;
    public final Settings settings;
    public final AccessPolicy access;
    public final CommandValidation validation;
    public final DiagnosticLogPort log;
    public CaseSupport(UnitOfWork uow, Codec codec, SecurityPort security, Clock clock, Settings settings) {
        this(uow, codec, security, clock, settings, DiagnosticLogPort.NOOP);
    }
    public CaseSupport(UnitOfWork uow, Codec codec, SecurityPort security, Clock clock, Settings settings,
            DiagnosticLogPort log) {
        this.uow = uow;
        this.codec = codec;
        this.security = security;
        this.clock = clock;
        this.settings = settings;
        this.access = new AccessPolicy(clock);
        this.validation = new CommandValidation(access, settings);
        this.log = log == null ? DiagnosticLogPort.NOOP : log;
    }
    @Override
    public String id(String prefix) {
        return prefix + "_" + UUID.randomUUID().toString().replace("-", "");
    }
    @Override
    public Instant now() {
        return clock.instant();
    }
    @Override
    public UnitOfWork uow() {
        return uow;
    }
    @Override
    public Codec codec() {
        return codec;
    }
    @Override
    public SecurityPort security() {
        return security;
    }
    @Override
    public Clock clock() {
        return clock;
    }
    @Override
    public Settings settings() {
        return settings;
    }
    @Override
    public CommandValidation validation() {
        return validation;
    }
    @Override
    public DiagnosticLogPort log() {
        return log;
    }
    @Override
    public <T> T readOnly(Function<ReadRepository, T> work) {
        return uow.readOnly(work);
    }
    @Override
    public UserAccount user(ReadRepository tx, Actor actor) {
        return access.user(tx, actor);
    }
    @Override
    public UserAccount lockActiveUser(Repository tx, Actor actor) {
        return access.lockActiveUser(tx, actor);
    }
    @Override
    public void role(ReadRepository tx, Actor actor, String role) {
        access.role(tx, actor, role);
    }
    @Override
    public void platform(ReadRepository tx, Actor actor, String permission) {
        access.platform(tx, actor, permission);
    }
    @Override
    public void platformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
        access.platformAny(tx, actor, permissions);
    }
    @Override
    public void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> permissions) {
        access.requirePlatformAnyForPublication(tx, actor, permissions);
    }
    @Override
    public boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
        return access.hasPlatformPermission(tx, actor, permission);
    }
    @Override
    public boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
        return access.hasPlatformAny(tx, actor, permissions);
    }
    @Override
    public Set<String> platformPermissions(ReadRepository tx, Actor actor) {
        return access.platformPermissions(tx, actor);
    }
    @Override
    public Set<String> platformRoles(ReadRepository tx, Actor actor) {
        return access.platformRoles(tx, actor);
    }
    @Override
    public Set<String> platformRolesForUser(ReadRepository tx, String userId) {
        return access.platformRolesForUser(tx, userId);
    }
    @Override
    public Merchant merchant(ReadRepository tx, Actor actor, String id, String permission) {
        return access.merchant(tx, actor, id, permission);
    }
    @Override
    public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
        return access.merchantAny(tx, actor, id, permissions);
    }
    @Override
    public boolean hasMerchantPermission(ReadRepository tx, Actor actor, String id, String permission) {
        return access.hasMerchantPermission(tx, actor, id, permission);
    }
    @Override
    public boolean hasMerchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
        return access.hasMerchantAny(tx, actor, id, permissions);
    }
    @Override
    public Set<String> merchantPermissions(ReadRepository tx, Actor actor, String id) {
        return access.merchantPermissions(tx, actor, id);
    }
    @Override
    public Set<String> merchantRoles(ReadRepository tx, Actor actor, String id) {
        return access.merchantRoles(tx, actor, id);
    }
    @Override
    public Set<String> merchantRolesForUser(ReadRepository tx, String userId, String id) {
        return access.merchantRolesForUser(tx, userId, id);
    }
    @Override
    public boolean isMerchantMember(ReadRepository tx, Actor actor, String id) {
        return access.isMerchantMember(tx, actor, id);
    }
    @Override
    public long permissionRevision(ReadRepository tx, String scopeType, String scopeId) {
        return access.permissionRevision(tx, scopeType, scopeId);
    }
    @Override
    public PermissionRevision bumpPermissionRevision(Repository tx, String scopeType, String scopeId) {
        return access.bumpPermissionRevision(tx, scopeType, scopeId);
    }
    @Override
    public AccessContext accessContext(ReadRepository tx, Actor actor) {
        return access.accessContext(tx, actor);
    }
    @Override
    public com.yifulu.market.domain.merchant.model.aggregate.Supplier supplier(ReadRepository tx, Actor actor,
            String supplierId) {
        return access.supplier(tx, actor, supplierId);
    }
    @Override
    public boolean isActiveSupplierMember(ReadRepository tx, Actor actor, String supplierId) {
        return access.isActiveSupplierMember(tx, actor, supplierId);
    }
    @Override
    public Set<String> activeSupplierIds(ReadRepository tx, Actor actor) {
        return access.activeSupplierIds(tx, actor);
    }
    @Override
    public void owner(Actor actor, Aggregate value) {
        access.owner(actor, value);
    }
    @Override
    public <T extends Aggregate> T write(Actor actor, String command, String key, Object payload, Class<T> type,
            Consumer<ReadRepository> guard, Function<Repository, T> action) {
        return write(actor, command, key, payload, type, guard, action, null);
    }

    @Override
    public <T extends Aggregate> T write(Actor actor, String command, String key, Object payload, Class<T> type,
            Consumer<ReadRepository> guard, Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard) {
        var receipt = receiptIdentity(actor, command, key, payload);
        return writeWithIdentity(actor, command, receipt, type, tx -> user(tx, actor), guard, action, receiptGuard,
                security.hash(key));
    }

    /**
     * Same idempotent command kernel as {@link #write}, but with an explicit authentication hook and receipt
     * identity. API-key commands (no user session) use this instead of copying receipt/audit/recovery logic.
     */
    @Override
    public <T extends Aggregate> T writeWithIdentity(Actor actor, String command, ReceiptIdentity receipt,
            Class<T> type, Consumer<ReadRepository> authenticate, Consumer<ReadRepository> guard,
            Function<Repository, T> action, BiConsumer<ReadRepository, T> receiptGuard, String auditKey) {
        boolean[] mayRecover = {false};
        boolean[] enteredAction = {false};
        boolean[] replayedFlag = {false};
        try {
            T value = uow.transact(tx -> {
                mayRecover[0] = false;
                enteredAction[0] = false;
                replayedFlag[0] = false;
                authenticate.accept(tx);
                var prior = tx.find(CommandReceipt.class, receipt.id());
                if (prior.isPresent()) {
                    T replayed = authorizedReplay(tx, prior.get(), receipt, type, guard, receiptGuard);
                    replayedFlag[0] = true;
                    return replayed;
                }
                // A concurrent decision may change the execution guard before it is evaluated.
                // Only an independently authorized, committed receipt can recover that failure.
                mayRecover[0] = receiptGuard != null;
                guard.accept(tx);
                mayRecover[0] = true;
                enteredAction[0] = true;
                return executeAndRecord(tx, actor, command, auditKey, receipt, type, action);
            });
            recordCommandOutcome(CommandExecutionOutcome.committed(replayedFlag[0]));
            return value;
        } catch (BusinessException ex) {
            if (mayRecover[0] && !ex.code().equals("IDEMPOTENCY_CONFLICT")
                    && !ex.code().equals("IDEMPOTENCY_TYPE_CONFLICT")) {
                try {
                    var committed = uow.readOnly(tx -> tx.find(CommandReceipt.class, receipt.id()).map(prior -> {
                        authenticate.accept(tx);
                        return authorizedReplay(tx, prior, receipt, type, guard, receiptGuard);
                    }));
                    if (committed.isPresent()) {
                        recordCommandOutcome(CommandExecutionOutcome.committed(true));
                        return committed.get();
                    }
                } catch (RuntimeException recoveryFailure) {
                    if (!(ex instanceof DatabaseRetryableConflict) || ex == recoveryFailure) {
                        recordCommandOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
                        throw recoveryFailure;
                    }
                    // A committed receipt still requires current authorization and a matching fingerprint.
                    if (recoveryFailure instanceof BusinessException
                            && !(recoveryFailure instanceof DatabaseRetryableConflict)) {
                        recoveryFailure.addSuppressed(ex);
                        recordCommandOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
                        throw recoveryFailure;
                    }
                    ex.addSuppressed(recoveryFailure);
                }
            }
            if (enteredAction[0] && isDefiniteActionRejection(ex)) {
                recordCommandOutcome(CommandExecutionOutcome.REJECTED_OUTCOME);
            } else {
                recordCommandOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
            }
            throw ex;
        }
    }
    public record ReceiptIdentity(String id, String fingerprint) {}

    @Override
    public ReceiptIdentity receiptIdentity(Actor actor, String command, String key, Object payload) {
        Checks.text(key, "IDEMPOTENCY_KEY", 100);
        String fingerprint = security.hash(codec.encode(payload));
        return new ReceiptIdentity(security.hash(actor.userId() + "\n" + command + "\n" + key), fingerprint);
    }

    @Override
    public <T extends Aggregate> Optional<T> priorResult(ReadRepository tx, ReceiptIdentity receipt, Class<T> type) {
        return tx.find(CommandReceipt.class, receipt.id())
                .map(prior -> replayReceipt(prior, receipt.fingerprint(), type));
    }

    @Override
    public <T extends Aggregate> T executeWithReceipt(Repository tx, Actor actor, String command, String key,
            ReceiptIdentity receipt, Class<T> type, Function<Repository, T> action) {
        var prior = priorResult(tx, receipt, type);
        if (prior.isPresent())
            return prior.get();
        return executeAndRecord(tx, actor, command, security.hash(key), receipt, type, action);
    }

    private <T extends Aggregate> T executeAndRecord(Repository tx, Actor actor, String command, String auditKey,
            ReceiptIdentity receipt, Class<T> type, Function<Repository, T> action) {
        T result = action.apply(tx);
        tx.save(new CommandReceipt(receipt.id(), 0, actor.userId(), command, receipt.fingerprint(),
                Aggregate.typeCode(type), codec.encode(result), now()), -1);
        tx.save(new AuditEntry(id("audit"), 0, actor.userId(), result.merchantId(), command,
                Aggregate.typeCode(type), result.id(), auditKey, now()), -1);
        return result;
    }

    <T extends Aggregate> T authorizedReplay(ReadRepository tx, CommandReceipt prior, ReceiptIdentity receipt,
            Class<T> type, Consumer<ReadRepository> guard, BiConsumer<ReadRepository, T> receiptGuard) {
        if (receiptGuard == null || !prior.resultType().equals(Aggregate.typeCode(type))) {
            guard.accept(tx);
            return replayReceipt(prior, receipt.fingerprint(), type);
        }
        T committed = codec.decodeReceipt(prior.resultJson(), type);
        receiptGuard.accept(tx, committed);
        require(prior.fingerprint().equals(receipt.fingerprint()), "IDEMPOTENCY_CONFLICT");
        return committed;
    }

    private <T extends Aggregate> T replayReceipt(CommandReceipt prior, String fingerprint, Class<T> type) {
        require(prior.fingerprint().equals(fingerprint), "IDEMPOTENCY_CONFLICT");
        require(prior.resultType().equals(Aggregate.typeCode(type)), "IDEMPOTENCY_TYPE_CONFLICT");
        return codec.decodeReceipt(prior.resultJson(), type);
    }
    @Override
    public void emit(Repository tx, Actor actor, String eventType, Aggregate aggregate) {
        tx.save(new OutboxEvent(id("evt"), 0, aggregate.merchantId(), eventType,
                Aggregate.typeCode(aggregate.getClass()),
                aggregate.id(), aggregate.version(), actor.userId(), now(), Map.of("ownerId", aggregate.ownerId()),
                OutboxEventState.NEW.name(), 0, now()), -1);
    }
    @Override
    public void recordReview(Repository tx, Actor reviewer, String merchantId, String targetType, String targetId,
            long targetVersion, String decision, String reason, Object snapshot) {
        tx.save(new ReviewRecord(id("rev"), 0, reviewer.userId(), merchantId, targetType, targetId, targetVersion,
                decision, reason, codec.encode(snapshot), now()), -1);
    }
    public boolean categoryAllowed(ReadRepository tx, String code, String scene) {
        return validation.categoryAllowed(tx, code, scene);
    }
    public void requireCategory(ReadRepository tx, String code, String scene) {
        validation.requireCategory(tx, code, scene);
    }
    public void requireSceneEnabled(String scene) {
        validation.requireSceneEnabled(scene);
    }
    public void requireSellerTypeAllowed(SellerType sellerType) {
        validation.requireSellerTypeAllowed(sellerType);
    }
    public void evidence(ReadRepository tx, Actor actor, List<String> ids) {
        validation.evidence(tx, actor, ids);
    }
    public static Repository.Query owned(String id) {
        return new Repository.Query(id, null, null, null, 100);
    }
    public static Repository.Query byMerchant(String id) {
        return new Repository.Query(null, id, null, null, 100);
    }
}
