package com.yifulu.market.cases.shared;

import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.DefaultActorAuthorization;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import java.time.Instant;
import java.util.Objects;
import java.util.Optional;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;

/** 向后兼容的用例协作复合门面：全部能力委托给四个职责单一的默认协作者。 */
public final class CaseSupport extends DefaultActorAuthorization
        implements
            CommandKernel,
            EventJournal,
            CaseRuntime {

    public static final class CommandOutcomeScope implements AutoCloseable {
        private final KernelOutcomeScope delegate;

        private CommandOutcomeScope(KernelOutcomeScope delegate) {
            this.delegate = delegate;
        }

        public CommandExecutionOutcome outcome() {
            return delegate.outcome();
        }

        @Override
        public void close() {
            delegate.close();
        }
    }

    static {
        CaseErrorCodeBootstrap.ensureRegistered();
    }

    public static CommandOutcomeScope openCommandOutcomeScope() {
        return new CommandOutcomeScope(DefaultCommandKernel.openCommandOutcomeScope());
    }

    public static boolean isDefiniteActionRejection(BusinessException ex) {
        return DefaultCommandKernel.isDefiniteActionRejection(ex);
    }

    public final UnitOfWork uow;
    public final Codec codec;
    public final SecurityPort security;
    public final Clock clock;
    public final Settings settings;
    public final AccessPolicy access;
    public final CommandValidation validation;
    public final DiagnosticLogPort log;

    private final CaseRuntime runtime;
    private final ActorAuthorization authorization;
    private final EventJournal journal;
    private final CommandKernel kernel;

    public CaseSupport(UnitOfWork uow, Codec codec, SecurityPort security, Clock clock, Settings settings) {
        this(uow, codec, security, clock, settings, DiagnosticLogPort.NOOP);
    }

    public CaseSupport(UnitOfWork uow, Codec codec, SecurityPort security, Clock clock, Settings settings,
            DiagnosticLogPort log) {
        this(new DefaultCaseRuntime(uow, codec, security, clock, settings, log));
    }

    private CaseSupport(DefaultCaseRuntime runtime) {
        this(runtime, new DefaultActorAuthorization(runtime), new DefaultEventJournal(runtime), null);
    }

    public CaseSupport(CaseRuntime runtime, ActorAuthorization authorization, EventJournal journal,
            CommandKernel kernel) {
        super(resolveAccessPolicy(Objects.requireNonNull(runtime, "runtime"),
                Objects.requireNonNull(authorization, "authorization")));
        this.runtime = runtime;
        this.authorization = authorization;
        this.journal = Objects.requireNonNull(journal, "journal");
        this.kernel = kernel != null ? kernel : new DefaultCommandKernel(runtime, authorization);
        this.uow = runtime.uow();
        this.codec = runtime.codec();
        this.security = runtime.security();
        this.clock = runtime.clock();
        this.settings = runtime.settings();
        this.access = accessPolicy();
        this.validation = runtime.validation();
        this.log = runtime.log();
    }

    private static AccessPolicy resolveAccessPolicy(CaseRuntime runtime, ActorAuthorization authorization) {
        if (authorization instanceof DefaultActorAuthorization defaultAuth) {
            return defaultAuth.accessPolicy();
        }
        if (runtime instanceof DefaultCaseRuntime defaultRuntime) {
            return defaultRuntime.accessPolicy();
        }
        return new AccessPolicy(runtime.clock(), runtime.userRoleStore());
    }

    public CaseRuntime runtime() {
        return runtime;
    }

    public ActorAuthorization authorization() {
        return authorization;
    }

    public EventJournal journal() {
        return journal;
    }

    public CommandKernel kernel() {
        return kernel;
    }

    @Override
    public String id(String prefix) {
        return runtime.id(prefix);
    }

    @Override
    public Instant now() {
        return runtime.now();
    }

    @Override
    public UnitOfWork uow() {
        return runtime.uow();
    }

    @Override
    public Codec codec() {
        return runtime.codec();
    }

    @Override
    public SecurityPort security() {
        return runtime.security();
    }

    @Override
    public Clock clock() {
        return runtime.clock();
    }

    @Override
    public Settings settings() {
        return runtime.settings();
    }

    @Override
    public CommandValidation validation() {
        return runtime.validation();
    }

    @Override
    public DiagnosticLogPort log() {
        return runtime.log();
    }

    @Override
    public AuditLogStore auditLogStore() {
        return runtime.auditLogStore();
    }

    @Override
    public InboxStore inboxStore() {
        return runtime.inboxStore();
    }

    @Override
    public EvidenceStore evidenceStore() {
        return runtime.evidenceStore();
    }

    @Override
    public ReviewRecordStore reviewRecordStore() {
        return runtime.reviewRecordStore();
    }

    @Override
    public UserSessionStore userSessionStore() {
        return runtime.userSessionStore();
    }

    @Override
    public UserRoleStore userRoleStore() {
        return runtime.userRoleStore();
    }

    @Override
    public <T> T readOnly(Function<ReadRepository, T> work) {
        return runtime.readOnly(work);
    }

    @Override
    public void recordCommandOutcome(CommandExecutionOutcome outcome) {
        kernel.recordCommandOutcome(outcome);
    }

    @Override
    public <T extends Aggregate> T write(Actor actor, String command, String key, Object payload, Class<T> type,
            Consumer<ReadRepository> guard, Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard) {
        return kernel.write(actor, command, key, payload, type, guard, action, receiptGuard);
    }

    @Override
    public <T> T write(Actor actor, String command, String key, Object payload, Class<T> type,
            Function<T, String> idExtractor, Function<T, String> merchantIdExtractor,
            Consumer<ReadRepository> guard, Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard) {
        return kernel.write(actor, command, key, payload, type, idExtractor, merchantIdExtractor,
                guard, action, receiptGuard);
    }

    @Override
    public <T extends Aggregate> T writeWithIdentity(Actor actor, String command, ReceiptIdentity receipt,
            Class<T> type, Consumer<ReadRepository> authenticate, Consumer<ReadRepository> guard,
            Function<Repository, T> action, BiConsumer<ReadRepository, T> receiptGuard, String auditKey) {
        return kernel.writeWithIdentity(
                actor, command, receipt, type, authenticate, guard, action, receiptGuard, auditKey);
    }

    @Override
    public ReceiptIdentity receiptIdentity(Actor actor, String command, String key, Object payload) {
        return kernel.receiptIdentity(actor, command, key, payload);
    }

    @Override
    public <T> Optional<T> priorResult(ReadRepository tx, ReceiptIdentity receipt, Class<T> type) {
        return kernel.priorResult(tx, receipt, type);
    }

    @Override
    public <T extends Aggregate> T executeWithReceipt(Repository tx, Actor actor, String command, String key,
            ReceiptIdentity receipt, Class<T> type, Function<Repository, T> action) {
        return kernel.executeWithReceipt(tx, actor, command, key, receipt, type, action);
    }

    @Override
    public <T> T executeWithReceipt(Repository tx, Actor actor, String command, String key,
            ReceiptIdentity receipt, Class<T> type, Function<T, String> idExtractor,
            Function<T, String> merchantIdExtractor, Function<Repository, T> action) {
        return kernel.executeWithReceipt(tx, actor, command, key, receipt, type, idExtractor, merchantIdExtractor,
                action);
    }

    @Override
    public void emit(Repository tx, Actor actor, String eventType, Aggregate aggregate) {
        journal.emit(tx, actor, eventType, aggregate);
    }

    @Override
    public void emit(Repository tx, Actor actor, String eventType, String ownerId, String merchantId,
            String targetType, String targetId) {
        journal.emit(tx, actor, eventType, ownerId, merchantId, targetType, targetId);
    }

    @Override
    public void recordReview(Repository tx, Actor reviewer, String merchantId, String targetType, String targetId,
            long targetVersion, String decision, String reason, Object snapshot) {
        journal.recordReview(tx, reviewer, merchantId, targetType, targetId, targetVersion, decision, reason, snapshot);
    }

    @Override
    public void attachWechatShipping(WechatShippingSyncCases service) {
        journal.attachWechatShipping(service);
    }

    @Override
    public void attachWechatSubscriptionNotifier(WechatSubscriptionNotifyPort notifier) {
        journal.attachWechatSubscriptionNotifier(notifier);
    }

    public boolean categoryAllowed(ReadRepository tx, String code, String scene) {
        return validation.categoryAllowed(tx, code, scene);
    }

    public static Repository.Query owned(String id) {
        return new Repository.Query(id, null, null, null, 100);
    }
}
