package com.yifulu.market.cases;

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

/** 标准用例运行期能力实现：封装事务工作单元、编解码、安全哈希、时钟、配置、前置校验与诊断日志。 */
public final class DefaultCaseRuntime implements CaseRuntime {
    private final UnitOfWork uow;
    private final Codec codec;
    private final SecurityPort security;
    private final Clock clock;
    private final Settings settings;
    private final AccessPolicy access;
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
        this(uow, codec, security, clock, settings, new AccessPolicy(Objects.requireNonNull(clock, "clock")), log);
    }

    public DefaultCaseRuntime(
            UnitOfWork uow,
            Codec codec,
            SecurityPort security,
            Clock clock,
            Settings settings,
            AccessPolicy access,
            DiagnosticLogPort log) {
        this.uow = Objects.requireNonNull(uow, "uow");
        this.codec = Objects.requireNonNull(codec, "codec");
        this.security = Objects.requireNonNull(security, "security");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.settings = Objects.requireNonNull(settings, "settings");
        this.access = Objects.requireNonNull(access, "access");
        this.validation = new CommandValidation(this.access, this.settings);
        this.log = log == null ? DiagnosticLogPort.NOOP : log;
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
    public <T> T readOnly(Function<ReadRepository, T> work) {
        return uow.readOnly(work);
    }
}
