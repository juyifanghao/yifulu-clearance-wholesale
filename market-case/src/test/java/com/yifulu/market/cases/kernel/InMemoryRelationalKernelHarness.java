package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.kernel.port.ActorAuthenticator;
import com.yifulu.market.cases.kernel.port.CommandReceiptStore;
import com.yifulu.market.cases.kernel.port.KernelAuditPort;
import com.yifulu.market.cases.kernel.port.KernelAuditRecord;
import com.yifulu.market.cases.kernel.port.KernelCommandReceipt;
import com.yifulu.market.cases.kernel.port.KernelOutboxPort;
import com.yifulu.market.cases.kernel.port.KernelOutboxRecord;
import com.yifulu.market.cases.kernel.port.KernelTxRunner;
import com.yifulu.market.cases.kernel.port.ReceiptStatus;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;

/**
 * 内存关系型事务测试夹具：真实模拟事务提交/回滚隔离、独立新事务（REQUIRES_NEW）、
 * 唯一键原子抢占、悲观行锁（FOR UPDATE）、乐观锁版本 CAS 与提交阶段故障注入。
 */
final class InMemoryRelationalKernelHarness
        implements
            KernelTxRunner,
            CommandReceiptStore,
            KernelAuditPort,
            KernelOutboxPort,
            ActorAuthenticator {

    record CompositeKey(String commandName, String idempotencyKey) {}

    private static final class TxWorkspace {
        final boolean readOnly;
        final Map<CompositeKey, KernelCommandReceipt> stagedReceipts = new HashMap<>();
        final Set<CompositeKey> claimedPendingKeys = new HashSet<>();
        final List<KernelAuditRecord> stagedAudits = new ArrayList<>();
        final List<KernelOutboxRecord> stagedOutbox = new ArrayList<>();
        final Map<String, String> stagedBusinessState = new HashMap<>();
        final Set<String> deletedBusinessKeys = new HashSet<>();
        final List<ReentrantLock> acquiredLocks = new ArrayList<>();

        TxWorkspace(boolean readOnly) {
            this.readOnly = readOnly;
        }
    }

    private final ConcurrentHashMap<CompositeKey, KernelCommandReceipt> committedReceipts = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<CompositeKey, Boolean> activeClaims = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<CompositeKey, ReentrantLock> rowLocks = new ConcurrentHashMap<>();
    private final List<KernelAuditRecord> committedAudits = Collections.synchronizedList(new ArrayList<>());
    private final List<KernelOutboxRecord> committedOutbox = Collections.synchronizedList(new ArrayList<>());
    private final ConcurrentHashMap<String, String> committedBusinessState = new ConcurrentHashMap<>();

    private final ConcurrentHashMap<String, Boolean> enabledUsers = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Set<String>> userPermissions = new ConcurrentHashMap<>();
    private final ThreadLocal<TxWorkspace> activeTx = new ThreadLocal<>();

    private final AtomicReference<RuntimeException> failNextCommitBeforePersist = new AtomicReference<>();
    private final AtomicReference<RuntimeException> failNextCommitAfterPersist = new AtomicReference<>();
    private final AtomicReference<RuntimeException> failNextOutboxAppend = new AtomicReference<>();
    private final AtomicReference<RuntimeException> failNextAuditAppend = new AtomicReference<>();
    private final AtomicReference<RuntimeException> failNextReadOnly = new AtomicReference<>();
    private final AtomicReference<Runnable> beforeNextReadOnly = new AtomicReference<>();

    void registerUser(String userId, boolean enabled, String... permissions) {
        enabledUsers.put(userId, enabled);
        Set<String> perms = ConcurrentHashMap.newKeySet();
        Collections.addAll(perms, permissions);
        userPermissions.put(userId, perms);
    }

    void setUserEnabled(String userId, boolean enabled) {
        enabledUsers.put(userId, enabled);
    }

    void revokePermission(String userId, String permission) {
        Set<String> perms = userPermissions.get(userId);
        if (perms != null) {
            perms.remove(permission);
        }
    }

    void grantPermission(String userId, String permission) {
        userPermissions.computeIfAbsent(userId, unused -> ConcurrentHashMap.newKeySet()).add(permission);
    }

    boolean hasPermission(String userId, String permission) {
        Set<String> perms = userPermissions.get(userId);
        return perms != null && perms.contains(permission);
    }

    void requirePermission(Actor actor, String permission) {
        if (!hasPermission(actor.userId(), permission)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
    }

    @Override
    public void authenticate(Actor actor) {
        Boolean enabled = enabledUsers.get(actor.userId());
        if (enabled == null) {
            throw new BusinessException(CommonErrorCode.UNAUTHORIZED);
        }
        if (!enabled) {
            throw new BusinessException(CommonErrorCode.ACCOUNT_DISABLED);
        }
    }

    void putBusinessState(String key, String value) {
        TxWorkspace tx = activeTx.get();
        if (tx == null) {
            committedBusinessState.put(key, value);
            return;
        }
        tx.deletedBusinessKeys.remove(key);
        tx.stagedBusinessState.put(key, value);
    }

    void removeBusinessState(String key) {
        TxWorkspace tx = activeTx.get();
        if (tx == null) {
            committedBusinessState.remove(key);
            return;
        }
        tx.stagedBusinessState.remove(key);
        tx.deletedBusinessKeys.add(key);
    }

    String getBusinessState(String key) {
        TxWorkspace tx = activeTx.get();
        if (tx != null) {
            if (tx.deletedBusinessKeys.contains(key)) {
                return null;
            }
            if (tx.stagedBusinessState.containsKey(key)) {
                return tx.stagedBusinessState.get(key);
            }
        }
        return committedBusinessState.get(key);
    }

    boolean isInActiveTransaction() {
        return activeTx.get() != null;
    }

    void failNextCommitBeforePersist(RuntimeException failure) {
        failNextCommitBeforePersist.set(failure);
    }

    void failNextCommitAfterPersist(RuntimeException failure) {
        failNextCommitAfterPersist.set(failure);
    }

    void failNextOutboxAppend(RuntimeException failure) {
        failNextOutboxAppend.set(failure);
    }

    void failNextAuditAppend(RuntimeException failure) {
        failNextAuditAppend.set(failure);
    }

    void failNextReadOnly(RuntimeException failure) {
        failNextReadOnly.set(failure);
    }

    void onBeforeNextReadOnly(Runnable hook) {
        beforeNextReadOnly.set(hook);
    }

    void seedCommittedReceipt(KernelCommandReceipt receipt) {
        CompositeKey key = new CompositeKey(receipt.commandName(), receipt.idempotencyKey());
        committedReceipts.put(key, receipt);
        activeClaims.put(key, Boolean.TRUE);
    }

    List<KernelAuditRecord> committedAudits() {
        synchronized (committedAudits) {
            return List.copyOf(committedAudits);
        }
    }

    List<KernelOutboxRecord> committedOutbox() {
        synchronized (committedOutbox) {
            return List.copyOf(committedOutbox);
        }
    }

    Map<CompositeKey, KernelCommandReceipt> committedReceipts() {
        return Map.copyOf(committedReceipts);
    }

    @Override
    public <T> T inTransaction(Supplier<T> work) {
        if (activeTx.get() != null) {
            return work.get();
        }
        return executeIsolatedTx(false, work);
    }

    @Override
    public <T> T inNewTransaction(Supplier<T> work) {
        TxWorkspace suspended = activeTx.get();
        activeTx.remove();
        try {
            return executeIsolatedTx(false, work);
        } finally {
            if (suspended != null) {
                activeTx.set(suspended);
            }
        }
    }

    @Override
    public <T> T readOnly(Supplier<T> work) {
        Runnable hook = beforeNextReadOnly.getAndSet(null);
        if (hook != null) {
            hook.run();
        }
        RuntimeException injectedReadFailure = failNextReadOnly.getAndSet(null);
        if (injectedReadFailure != null) {
            throw injectedReadFailure;
        }
        TxWorkspace suspended = activeTx.get();
        activeTx.remove();
        try {
            return executeIsolatedTx(true, work);
        } finally {
            if (suspended != null) {
                activeTx.set(suspended);
            }
        }
    }

    private <T> T executeIsolatedTx(boolean readOnly, Supplier<T> work) {
        TxWorkspace workspace = new TxWorkspace(readOnly);
        activeTx.set(workspace);
        try {
            T result = work.get();
            if (!readOnly) {
                commitWorkspace(workspace);
            }
            return result;
        } catch (RuntimeException failure) {
            rollbackWorkspace(workspace);
            throw failure;
        } finally {
            releaseLocks(workspace);
            activeTx.remove();
        }
    }

    private void commitWorkspace(TxWorkspace workspace) {
        RuntimeException preCommitFailure = failNextCommitBeforePersist.getAndSet(null);
        if (preCommitFailure != null) {
            throw preCommitFailure;
        }
        for (Map.Entry<CompositeKey, KernelCommandReceipt> entry : workspace.stagedReceipts.entrySet()) {
            committedReceipts.put(entry.getKey(), entry.getValue());
        }
        for (String deletedKey : workspace.deletedBusinessKeys) {
            committedBusinessState.remove(deletedKey);
        }
        committedBusinessState.putAll(workspace.stagedBusinessState);
        committedAudits.addAll(workspace.stagedAudits);
        committedOutbox.addAll(workspace.stagedOutbox);

        RuntimeException postCommitFailure = failNextCommitAfterPersist.getAndSet(null);
        if (postCommitFailure != null) {
            throw postCommitFailure;
        }
    }

    private void rollbackWorkspace(TxWorkspace workspace) {
        for (CompositeKey claimedKey : workspace.claimedPendingKeys) {
            if (!committedReceipts.containsKey(claimedKey)) {
                activeClaims.remove(claimedKey);
            }
        }
    }

    private static void releaseLocks(TxWorkspace workspace) {
        for (int index = workspace.acquiredLocks.size() - 1; index >= 0; index--) {
            ReentrantLock lock = workspace.acquiredLocks.get(index);
            if (lock.isHeldByCurrentThread()) {
                lock.unlock();
            }
        }
    }

    @Override
    public Optional<KernelCommandReceipt> find(String commandName, String idempotencyKey) {
        CompositeKey key = new CompositeKey(commandName, idempotencyKey);
        TxWorkspace tx = activeTx.get();
        if (tx != null && tx.stagedReceipts.containsKey(key)) {
            return Optional.of(tx.stagedReceipts.get(key));
        }
        return Optional.ofNullable(committedReceipts.get(key));
    }

    @Override
    public Optional<KernelCommandReceipt> findForUpdate(String commandName, String idempotencyKey) {
        CompositeKey key = new CompositeKey(commandName, idempotencyKey);
        TxWorkspace tx = activeTx.get();
        if (tx != null && tx.stagedReceipts.containsKey(key)) {
            return Optional.of(tx.stagedReceipts.get(key));
        }
        // 对齐 InnoDB 间隙锁语义：目标行不存在时不阻塞其他事务并发推进至 tryAcquirePending 唯一键抢占点。
        if (!committedReceipts.containsKey(key)) {
            return Optional.empty();
        }
        if (tx != null && !tx.readOnly) {
            acquireRowLock(tx, key);
        }
        return Optional.ofNullable(committedReceipts.get(key));
    }

    @Override
    public boolean tryAcquirePending(KernelCommandReceipt pendingReceipt) {
        TxWorkspace tx = requireWritableTx();
        CompositeKey key = new CompositeKey(pendingReceipt.commandName(), pendingReceipt.idempotencyKey());
        if (activeClaims.putIfAbsent(key, Boolean.TRUE) != null) {
            return false;
        }
        acquireRowLock(tx, key);
        tx.claimedPendingKeys.add(key);
        tx.stagedReceipts.put(key, pendingReceipt);
        return true;
    }

    private void acquireRowLock(TxWorkspace tx, CompositeKey key) {
        ReentrantLock lock = rowLocks.computeIfAbsent(key, unused -> new ReentrantLock());
        if (!lock.isHeldByCurrentThread()) {
            lock.lock();
            tx.acquiredLocks.add(lock);
        }
    }

    @Override
    public KernelCommandReceipt markSucceeded(
            String commandName,
            String idempotencyKey,
            long expectedVersion,
            String resultType,
            String resultPayload,
            Instant updatedAt) {
        TxWorkspace tx = requireWritableTx();
        CompositeKey key = new CompositeKey(commandName, idempotencyKey);
        KernelCommandReceipt current = find(commandName, idempotencyKey)
                .orElseThrow(() -> new BusinessException(CommonErrorCode.VERSION_CONFLICT));
        if (current.version() != expectedVersion || !current.status().canTransitionTo(ReceiptStatus.SUCCEEDED)) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        KernelCommandReceipt next = new KernelCommandReceipt(
                current.receiptId(),
                current.commandName(),
                current.idempotencyKey(),
                current.actorId(),
                current.requestHash(),
                ReceiptStatus.SUCCEEDED,
                resultType,
                resultPayload,
                current.intentPayload(),
                "",
                current.createdAt(),
                updatedAt,
                current.version() + 1);
        tx.stagedReceipts.put(key, next);
        return next;
    }

    @Override
    public KernelCommandReceipt markUnknownOutcome(
            String commandName,
            String idempotencyKey,
            long expectedVersion,
            String failureCode,
            Instant updatedAt) {
        TxWorkspace tx = requireWritableTx();
        CompositeKey key = new CompositeKey(commandName, idempotencyKey);
        KernelCommandReceipt current = find(commandName, idempotencyKey)
                .orElseThrow(() -> new BusinessException(CommonErrorCode.VERSION_CONFLICT));
        if (current.version() != expectedVersion || !current.status().canTransitionTo(ReceiptStatus.UNKNOWN_OUTCOME)) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        KernelCommandReceipt next = new KernelCommandReceipt(
                current.receiptId(),
                current.commandName(),
                current.idempotencyKey(),
                current.actorId(),
                current.requestHash(),
                ReceiptStatus.UNKNOWN_OUTCOME,
                current.resultType(),
                current.resultPayload(),
                current.intentPayload(),
                failureCode,
                current.createdAt(),
                updatedAt,
                current.version() + 1);
        tx.stagedReceipts.put(key, next);
        return next;
    }

    @Override
    public KernelCommandReceipt markFailed(
            String commandName,
            String idempotencyKey,
            long expectedVersion,
            String failureCode,
            Instant updatedAt) {
        TxWorkspace tx = requireWritableTx();
        CompositeKey key = new CompositeKey(commandName, idempotencyKey);
        KernelCommandReceipt current = find(commandName, idempotencyKey)
                .orElseThrow(() -> new BusinessException(CommonErrorCode.VERSION_CONFLICT));
        if (current.version() != expectedVersion || !current.status().canTransitionTo(ReceiptStatus.FAILED)) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        KernelCommandReceipt next = new KernelCommandReceipt(
                current.receiptId(),
                current.commandName(),
                current.idempotencyKey(),
                current.actorId(),
                current.requestHash(),
                ReceiptStatus.FAILED,
                current.resultType(),
                current.resultPayload(),
                current.intentPayload(),
                failureCode,
                current.createdAt(),
                updatedAt,
                current.version() + 1);
        tx.stagedReceipts.put(key, next);
        return next;
    }

    @Override
    public void append(KernelAuditRecord auditRecord) {
        TxWorkspace tx = requireWritableTx();
        RuntimeException failure = failNextAuditAppend.getAndSet(null);
        if (failure != null) {
            throw failure;
        }
        tx.stagedAudits.add(auditRecord);
    }

    @Override
    public void append(KernelOutboxRecord event) {
        TxWorkspace tx = requireWritableTx();
        RuntimeException failure = failNextOutboxAppend.getAndSet(null);
        if (failure != null) {
            throw failure;
        }
        tx.stagedOutbox.add(event);
    }

    private TxWorkspace requireWritableTx() {
        TxWorkspace tx = activeTx.get();
        if (tx == null || tx.readOnly) {
            throw new IllegalStateException("写操作必须在活跃的可写关系型事务内执行");
        }
        return tx;
    }
}
