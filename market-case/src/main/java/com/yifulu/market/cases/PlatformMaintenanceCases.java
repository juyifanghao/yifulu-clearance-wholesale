package com.yifulu.market.cases;

import com.yifulu.market.domain.operations.model.aggregate.Records.AuditEntry;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.UnitOfWork;
import java.util.Map;

public final class PlatformMaintenanceCases {
    public record RotationResult(int batchLimit, int reencrypted, String activeKeyId, long remainingUnencrypted,
            long remainingStaleKey) {}

    private final CaseSupport support;
    public PlatformMaintenanceCases(CaseSupport support) {
        this.support = support;
    }

    public void requireAdministrator(Actor actor) {
        support.uow.readOnly(tx -> {
            support.role(tx, actor, "ADMIN");
            return null;
        });
    }

    public UnitOfWork.PiiEncryptionStatus encryptionStatus(Actor actor) {
        requireAdministrator(actor);
        return support.uow.piiEncryptionStatus();
    }

    public RotationResult reencrypt(Actor actor, int requestedBatchLimit) {
        requireAdministrator(actor);
        int batchLimit = Math.max(1, Math.min(1000, requestedBatchLimit));
        int reencrypted = support.uow.reencryptSensitiveAggregates(batchLimit);
        var encryptionStatus = support.uow.piiEncryptionStatus();
        String activeKeyId = encryptionStatus.activeKeyId();
        long remainingUnencrypted = encryptionStatus.unencryptedCount();
        long remainingStaleKey = encryptionStatus.staleKeyCount();
        support.uow.transact(tx -> {
            tx.save(new AuditEntry(
                    support.id("audit"),
                    0,
                    actor.userId(),
                    "",
                    "ReencryptSensitiveAggregates",
                    "AggregateSnapshot",
                    activeKeyId,
                    "batchLimit=" + batchLimit + ",reencrypted=" + reencrypted
                            + ",remainingUnencrypted=" + remainingUnencrypted
                            + ",remainingStaleKey=" + remainingStaleKey,
                    support.now()), -1);
            return null;
        });
        support.log.info("security.pii.reencrypted", Map.of(
                "actorId", actor.userId(),
                "batchLimit", batchLimit,
                "reencrypted", reencrypted,
                "activeKeyId", activeKeyId,
                "remainingUnencrypted", remainingUnencrypted,
                "remainingStaleKey", remainingStaleKey));
        return new RotationResult(batchLimit, reencrypted, activeKeyId, remainingUnencrypted, remainingStaleKey);
    }
}
