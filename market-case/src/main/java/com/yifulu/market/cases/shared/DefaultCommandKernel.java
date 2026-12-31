package com.yifulu.market.cases.shared;

import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.cases.identity.ActorAuthorization;
import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.types.ErrorCode;
import java.util.Objects;
import java.util.Optional;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.cache.CacheManager;
import org.springframework.stereotype.Service;

/** 标准写命令执行内核：统一串联现时鉴权、幂等回执与回放复核、领域动作、审计留痕与事务结论归类。 */
@Service
public class DefaultCommandKernel implements CommandKernel {
    private static final String WECHAT_HTTP_PREFIX = "WECHAT_HTTP_";
    private static final String WECHAT_SHIPPING_HTTP_PREFIX = "WECHAT_SHIPPING_HTTP_";
    private static final String WECHAT_TOKEN_HTTP_PREFIX = "WECHAT_TOKEN_HTTP_";

    static {
        CaseErrorCodeBootstrap.ensureRegistered();
    }

    /** 传输层未完成类加载前的兜底非确定性错误码，防止超时或内部异常被误判为确定性业务拒绝。 */
    private enum UnregisteredTransientCode {
        REQUEST_TIMEOUT, INTERNAL_ERROR;

        private static boolean matches(String code) {
            for (UnregisteredTransientCode candidate : values()) {
                if (candidate.name().equals(code)) {
                    return true;
                }
            }
            return false;
        }
    }

    private final CaseRuntime runtime;
    private final ActorAuthorization authorization;
    private final AuditLogStore auditLogs;
    private volatile CacheManager cacheManager;

    public DefaultCommandKernel(CaseRuntime runtime, ActorAuthorization authorization) {
        this(runtime, authorization, Objects.requireNonNull(runtime, "runtime").auditLogStore());
    }

    @Autowired
    public DefaultCommandKernel(CaseRuntime runtime, ActorAuthorization authorization, AuditLogStore auditLogs) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.auditLogs = Objects.requireNonNull(auditLogs, "auditLogs");
    }

    @Autowired(required = false)
    public void setCacheManager(CacheManager cacheManager) {
        this.cacheManager = cacheManager;
    }

    public static KernelOutcomeScope openCommandOutcomeScope() {
        return KernelOutcomeScope.open();
    }

    /** 判断业务异常是否属于可在进入动作阶段后明确判定为 {@code TxOutcome.REJECTED} 的确定性拒绝。 */
    public static boolean isDefiniteActionRejection(BusinessException ex) {
        if (ex == null || ex instanceof DatabaseRetryableConflict) {
            return false;
        }
        String code = ex.code();
        if (code == null || code.isBlank()) {
            return false;
        }
        Optional<ErrorCode> registered = ex.errorCode();
        if (registered.isPresent()) {
            return registered.get().definiteRejection();
        }
        if (UnregisteredTransientCode.matches(code)) {
            return false;
        }
        return !code.startsWith(WECHAT_HTTP_PREFIX)
                && !code.startsWith(WECHAT_SHIPPING_HTTP_PREFIX)
                && !code.startsWith(WECHAT_TOKEN_HTTP_PREFIX);
    }

    @Override
    public void recordCommandOutcome(CommandExecutionOutcome outcome) {
        KernelOutcomeScope.recordCurrent(outcome);
    }

    @Override
    public <T extends Aggregate> T write(
            Actor actor,
            String command,
            String key,
            Object payload,
            Class<T> type,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard) {
        var receipt = receiptIdentity(actor, command, key, payload);
        return writeWithIdentityInternal(
                actor,
                command,
                receipt,
                payload,
                type,
                Aggregate::id,
                Aggregate::merchantId,
                tx -> authorization.user(tx, actor),
                guard,
                action,
                receiptGuard,
                runtime.security().hash(key));
    }

    @Override
    public <T> T write(
            Actor actor,
            String command,
            String key,
            Object payload,
            Class<T> type,
            Function<T, String> idExtractor,
            Function<T, String> merchantIdExtractor,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard) {
        var receipt = receiptIdentity(actor, command, key, payload);
        return writeWithIdentityInternal(
                actor,
                command,
                receipt,
                payload,
                type,
                idExtractor,
                merchantIdExtractor,
                tx -> authorization.user(tx, actor),
                guard,
                action,
                receiptGuard,
                runtime.security().hash(key));
    }

    @Override
    public <T extends Aggregate> T writeWithIdentity(
            Actor actor,
            String command,
            ReceiptIdentity receipt,
            Class<T> type,
            Consumer<ReadRepository> authenticate,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard,
            String auditKey) {
        return writeWithIdentityInternal(
                actor,
                command,
                receipt,
                null,
                type,
                Aggregate::id,
                Aggregate::merchantId,
                authenticate,
                guard,
                action,
                receiptGuard,
                auditKey);
    }

    private <T> T writeWithIdentityInternal(
            Actor actor,
            String command,
            ReceiptIdentity receipt,
            Object payload,
            Class<T> type,
            Function<T, String> idExtractor,
            Function<T, String> merchantIdExtractor,
            Consumer<ReadRepository> authenticate,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard,
            String auditKey) {
        IdempotentCommandContext.current().ifPresent(declared -> {
            if (!declared.command().equals(command)) {
                throw new IllegalStateException(
                        "@IdempotentCommand command mismatch: declared=" + declared.command()
                                + ", actual=" + command);
            }
        });
        boolean[] mayRecover = {false};
        boolean[] enteredAction = {false};
        boolean[] replayedFlag = {false};
        MarketCacheNames.CatalogEvictionHint[] evictionHint = {null};
        boolean resolveHint = cacheManager != null && MarketCacheNames.needsCatalogEviction(command);
        try {
            KernelOutcomeScope.markTransactionEntered();
            T value = runtime.uow().transact(tx -> {
                mayRecover[0] = false;
                enteredAction[0] = false;
                replayedFlag[0] = false;
                evictionHint[0] = null;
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
                T committed = executeAndRecord(
                        tx, actor, command, auditKey, receipt, type, idExtractor, merchantIdExtractor, action);
                if (resolveHint) {
                    evictionHint[0] = MarketCacheNames.resolveEvictionHint(
                            tx, command, committed, payload, safeExtract(idExtractor, committed), runtime.now());
                }
                return committed;
            });
            recordCommandOutcome(CommandExecutionOutcome.committed(replayedFlag[0]));
            if (!replayedFlag[0]) {
                MarketCacheNames.evictAfterCommand(
                        cacheManager, command, value, safeExtract(idExtractor, value),
                        safeExtract(merchantIdExtractor, value), evictionHint[0]);
            }
            return value;
        } catch (BusinessException ex) {
            if (mayRecover[0]
                    && !CommonErrorCode.IDEMPOTENCY_CONFLICT.code().equals(ex.code())
                    && !CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code().equals(ex.code())) {
                try {
                    var committed = runtime.uow().readOnly(tx -> tx.find(CommandReceipt.class, receipt.id())
                            .map(prior -> {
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

    @Override
    public ReceiptIdentity receiptIdentity(Actor actor, String command, String key, Object payload) {
        Checks.text(key, "IDEMPOTENCY_KEY", 100);
        String fingerprint = runtime.security().hash(runtime.codec().encode(payload));
        return new ReceiptIdentity(
                runtime.security().hash(actor.userId() + "\n" + command + "\n" + key),
                fingerprint);
    }

    @Override
    public <T> Optional<T> priorResult(ReadRepository tx, ReceiptIdentity receipt, Class<T> type) {
        return tx.find(CommandReceipt.class, receipt.id())
                .map(prior -> replayReceipt(prior, receipt.fingerprint(), type));
    }

    @Override
    public <T extends Aggregate> T executeWithReceipt(
            Repository tx,
            Actor actor,
            String command,
            String key,
            ReceiptIdentity receipt,
            Class<T> type,
            Function<Repository, T> action) {
        return executeWithReceipt(tx, actor, command, key, receipt, type, Aggregate::id, Aggregate::merchantId, action);
    }

    @Override
    public <T> T executeWithReceipt(
            Repository tx,
            Actor actor,
            String command,
            String key,
            ReceiptIdentity receipt,
            Class<T> type,
            Function<T, String> idExtractor,
            Function<T, String> merchantIdExtractor,
            Function<Repository, T> action) {
        var prior = priorResult(tx, receipt, type);
        if (prior.isPresent()) {
            return prior.get();
        }
        return executeAndRecord(
                tx, actor, command, runtime.security().hash(key), receipt, type, idExtractor, merchantIdExtractor,
                action);
    }

    @Override
    public <T> T readOnly(Function<ReadRepository, T> work) {
        return runtime.readOnly(work);
    }

    private <T extends Aggregate> T executeAndRecord(
            Repository tx,
            Actor actor,
            String command,
            String auditKey,
            ReceiptIdentity receipt,
            Class<T> type,
            Function<Repository, T> action) {
        return executeAndRecord(tx, actor, command, auditKey, receipt, type, Aggregate::id, Aggregate::merchantId,
                action);
    }

    private <T> T executeAndRecord(
            Repository tx,
            Actor actor,
            String command,
            String auditKey,
            ReceiptIdentity receipt,
            Class<T> type,
            Function<T, String> idExtractor,
            Function<T, String> merchantIdExtractor,
            Function<Repository, T> action) {
        T result = action.apply(tx);
        String targetType = Aggregate.typeCode(type);
        tx.save(new CommandReceipt(
                receipt.id(),
                0,
                actor.userId(),
                command,
                receipt.fingerprint(),
                targetType,
                runtime.codec().encode(result),
                runtime.now()), -1);
        auditLogs.append(new AuditEntry(
                runtime.id("audit"),
                0,
                actor.userId(),
                merchantIdExtractor.apply(result),
                command,
                targetType,
                idExtractor.apply(result),
                auditKey,
                runtime.now()));
        return result;
    }

    public <T> T authorizedReplay(
            ReadRepository tx,
            CommandReceipt prior,
            ReceiptIdentity receipt,
            Class<T> type,
            Consumer<ReadRepository> guard,
            BiConsumer<ReadRepository, T> receiptGuard) {
        if (receiptGuard == null || !prior.resultType().equals(Aggregate.typeCode(type))) {
            guard.accept(tx);
            return replayReceipt(prior, receipt.fingerprint(), type);
        }
        T committed = runtime.codec().decodeReceipt(prior.resultJson(), type);
        receiptGuard.accept(tx, committed);
        require(prior.fingerprint().equals(receipt.fingerprint()), CommonErrorCode.IDEMPOTENCY_CONFLICT);
        return committed;
    }

    private <T> T replayReceipt(CommandReceipt prior, String fingerprint, Class<T> type) {
        require(prior.fingerprint().equals(fingerprint), CommonErrorCode.IDEMPOTENCY_CONFLICT);
        require(prior.resultType().equals(Aggregate.typeCode(type)), CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT);
        return runtime.codec().decodeReceipt(prior.resultJson(), type);
    }

    private static <T> String safeExtract(Function<T, String> extractor, T value) {
        if (extractor == null || value == null) {
            return null;
        }
        try {
            return extractor.apply(value);
        } catch (RuntimeException ignored) {
            return null;
        }
    }
}
