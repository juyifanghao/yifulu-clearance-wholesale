package com.yifulu.market.cases.shared;

import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 标准用例运行期能力实现：封装事务工作单元、编解码、安全哈希、时钟、配置、前置校验、诊断日志与强类型基础设施 Store。 */
@Service
public class DefaultCaseRuntime implements CaseRuntime {
    private final UnitOfWork uow;
    private final Codec codec;
    private final SecurityPort security;
    private final Clock clock;
    private final Settings settings;
    private final AccessPolicy access;
    private final AuditLogStore auditLogStore;
    private final InboxStore inboxStore;
    private final EvidenceStore evidenceStore;
    private final ReviewRecordStore reviewRecordStore;
    private final UserSessionStore userSessionStore;
    private final UserRoleStore userRoleStore;
    private final CommandValidation validation;
    private final DiagnosticLogPort log;

    public DefaultCaseRuntime(
            UnitOfWork uow, Codec codec, SecurityPort security, Clock clock, Settings settings) {
        this(uow, codec, security, clock, settings, DiagnosticLogPort.NOOP);
    }

    public DefaultCaseRuntime(
            UnitOfWork uow,
            Codec codec,
            SecurityPort security,
            Clock clock,
            Settings settings,
            DiagnosticLogPort log) {
        this(
                uow,
                codec,
                security,
                clock,
                settings,
                new AccessPolicy(Objects.requireNonNull(clock, "clock"), resolveProvider(uow).userRoleStore()),
                log);
    }

    public DefaultCaseRuntime(
            UnitOfWork uow,
            Codec codec,
            SecurityPort security,
            Clock clock,
            Settings settings,
            AccessPolicy access,
            DiagnosticLogPort log) {
        this(
                uow,
                codec,
                security,
                clock,
                settings,
                access,
                log,
                resolveProvider(uow).auditLogStore(),
                resolveProvider(uow).inboxStore(),
                resolveProvider(uow).evidenceStore(),
                resolveProvider(uow).reviewRecordStore(),
                resolveProvider(uow).userSessionStore(),
                resolveProvider(uow).userRoleStore());
    }

    @Autowired
    public DefaultCaseRuntime(
            UnitOfWork uow,
            Codec codec,
            SecurityPort security,
            Clock clock,
            Settings settings,
            AccessPolicy access,
            DiagnosticLogPort log,
            AuditLogStore auditLogStore,
            InboxStore inboxStore,
            EvidenceStore evidenceStore,
            ReviewRecordStore reviewRecordStore,
            UserSessionStore userSessionStore,
            UserRoleStore userRoleStore) {
        this.uow = Objects.requireNonNull(uow, "uow");
        this.codec = Objects.requireNonNull(codec, "codec");
        this.security = Objects.requireNonNull(security, "security");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.settings = Objects.requireNonNull(settings, "settings");
        this.access = Objects.requireNonNull(access, "access");
        this.auditLogStore = Objects.requireNonNull(auditLogStore, "auditLogStore");
        this.inboxStore = Objects.requireNonNull(inboxStore, "inboxStore");
        this.evidenceStore = Objects.requireNonNull(evidenceStore, "evidenceStore");
        this.reviewRecordStore = Objects.requireNonNull(reviewRecordStore, "reviewRecordStore");
        this.userSessionStore = Objects.requireNonNull(userSessionStore, "userSessionStore");
        this.userRoleStore = Objects.requireNonNull(userRoleStore, "userRoleStore");
        this.validation = new CommandValidation(this.access, this.settings, this.evidenceStore);
        this.log = log == null ? DiagnosticLogPort.NOOP : log;
    }

    private static InfraStoreProvider resolveProvider(UnitOfWork uow) {
        Objects.requireNonNull(uow, "uow");
        if (uow instanceof InfraStoreProvider provider) {
            return provider;
        }
        throw new IllegalArgumentException(
                "UnitOfWork 未实现 InfraStoreProvider，请使用显式注入 6 个基础设施 Store 的构造器");
    }

    public AccessPolicy accessPolicy() {
        return access;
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
    public AuditLogStore auditLogStore() {
        return auditLogStore;
    }

    @Override
    public InboxStore inboxStore() {
        return inboxStore;
    }

    @Override
    public EvidenceStore evidenceStore() {
        return evidenceStore;
    }

    @Override
    public ReviewRecordStore reviewRecordStore() {
        return reviewRecordStore;
    }

    @Override
    public UserSessionStore userSessionStore() {
        return userSessionStore;
    }

    @Override
    public UserRoleStore userRoleStore() {
        return userRoleStore;
    }

    @Override
    public <T> T readOnly(Function<ReadRepository, T> work) {
        return uow.readOnly(work);
    }
}
