package com.yifulu.market.cases.operations;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.valobj.AuditAction;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.UnitOfWork;
import java.util.Map;
import java.util.Objects;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PlatformMaintenanceCases {
    public record RotationResult(int batchLimit, int reencrypted, String activeKeyId, long remainingUnencrypted,
            long remainingStaleKey) {}

    public record PiiEncryptionStatusView(
            int sensitiveTypeCount,
            long unencryptedCount,
            long staleKeyCount,
            String activeKeyId,
            boolean allowPlaintextRead,
            boolean fullyEncrypted) {
        public static PiiEncryptionStatusView from(UnitOfWork.PiiEncryptionStatus status) {
            Objects.requireNonNull(status, "status");
            return new PiiEncryptionStatusView(
                    status.sensitiveTypeCount(),
                    status.unencryptedCount(),
                    status.staleKeyCount(),
                    status.activeKeyId(),
                    status.allowPlaintextRead(),
                    status.fullyEncrypted());
        }
    }

    public record AdminJobRunResult(
            int expiredOrders,
            int deliveredEvents,
            Map<String, Integer> wechatSweep,
            Map<String, Integer> wechatShippingSweep) {}

    private final ActorAuthorization authorization;
    private final CaseRuntime runtime;
    private final AuditLogStore auditLogs;

    public PlatformMaintenanceCases(CaseSupport support) {
        this(support, support, Objects.requireNonNull(support, "support").auditLogStore());
    }

    public PlatformMaintenanceCases(ActorAuthorization authorization, CaseRuntime runtime) {
        this(authorization, runtime, Objects.requireNonNull(runtime, "runtime").auditLogStore());
    }

    @Autowired
    public PlatformMaintenanceCases(
            ActorAuthorization authorization, CaseRuntime runtime, AuditLogStore auditLogs) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.auditLogs = Objects.requireNonNull(auditLogs, "auditLogs");
    }

    public void requireAdministrator(Actor actor) {
        runtime.uow().readOnly(tx -> {
            authorization.role(tx, actor, PermissionCatalog.ROLE_ADMIN);
            return null;
        });
    }

    @Transactional(readOnly = true)
    public UnitOfWork.PiiEncryptionStatus encryptionStatus(Actor actor) {
        requireAdministrator(actor);
        return runtime.uow().piiEncryptionStatus();
    }

    public RotationResult reencrypt(Actor actor, int requestedBatchLimit) {
        requireAdministrator(actor);
        int batchLimit = Math.max(1, Math.min(1000, requestedBatchLimit));
        int reencrypted = runtime.uow().reencryptSensitiveAggregates(batchLimit);
        var encryptionStatus = runtime.uow().piiEncryptionStatus();
        String activeKeyId = encryptionStatus.activeKeyId();
        long remainingUnencrypted = encryptionStatus.unencryptedCount();
        long remainingStaleKey = encryptionStatus.staleKeyCount();
        runtime.uow().transact(tx -> {
            auditLogs.append(new AuditEntry(
                    runtime.id("audit"),
                    0,
                    actor.userId(),
                    "",
                    AuditAction.REENCRYPT_SENSITIVE_AGGREGATES.code(),
                    "AggregateSnapshot",
                    activeKeyId,
                    "batchLimit=" + batchLimit + ",reencrypted=" + reencrypted
                            + ",remainingUnencrypted=" + remainingUnencrypted
                            + ",remainingStaleKey=" + remainingStaleKey,
                    runtime.now()));
            return null;
        });
        runtime.log().info("security.pii.reencrypted", Map.of(
                "actorId", actor.userId(),
                "batchLimit", batchLimit,
                "reencrypted", reencrypted,
                "activeKeyId", activeKeyId,
                "remainingUnencrypted", remainingUnencrypted,
                "remainingStaleKey", remainingStaleKey));
        return new RotationResult(batchLimit, reencrypted, activeKeyId, remainingUnencrypted, remainingStaleKey);
    }
}
