package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.cases.kernel.port.PayloadFingerprintPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.Checks;
import java.util.Objects;

/**
 * 写命令统一信封：绑定权威命令标识、受信任会话解析的操作人、幂等键、确定性请求指纹与业务载荷。
 *
 * <p>{@code actor} 必须且只能来自认证层对 Bearer Session / API Key 的解析结果，绝不信任请求体中的操作人字段。
 */
public record CommandEnvelope<C>(
        CommandId commandId,
        Actor actor,
        String idempotencyKey,
        String requestHash,
        C payload) {
    public CommandEnvelope {
        Objects.requireNonNull(commandId, "commandId");
        Objects.requireNonNull(actor, "actor");
        idempotencyKey = Checks.text(idempotencyKey, "IDEMPOTENCY_KEY", 100);
        requestHash = Checks.text(requestHash, "REQUEST_HASH", 128);
    }

    /** 使用指纹端口根据命令载荷构造确定性命令信封。 */
    public static <C> CommandEnvelope<C> of(
            CommandId commandId,
            Actor actor,
            String idempotencyKey,
            C payload,
            PayloadFingerprintPort fingerprintPort) {
        Objects.requireNonNull(fingerprintPort, "fingerprintPort");
        String normalizedKey = Checks.text(idempotencyKey, "IDEMPOTENCY_KEY", 100);
        String computedHash = fingerprintPort.fingerprint(payload);
        return new CommandEnvelope<>(commandId, actor, normalizedKey, computedHash, payload);
    }

    /** 返回与历史回执、审计日志保持 100% 兼容的权威命令动作名。 */
    public String commandName() {
        return commandId.receiptAction();
    }
}
