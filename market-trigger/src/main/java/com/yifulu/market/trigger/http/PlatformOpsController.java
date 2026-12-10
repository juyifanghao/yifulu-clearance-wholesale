package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.operations.ReencryptPiiRequestDTO;
import jakarta.validation.Valid;
import com.yifulu.market.api.dto.operations.AdminJobRunResponseDTO;
import com.yifulu.market.api.dto.operations.PiiEncryptionStatusResponseDTO;
import com.yifulu.market.api.dto.operations.ReencryptPiiResponseDTO;
import com.yifulu.market.cases.operations.PlatformMaintenanceCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.SpecialResponseMapper;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 平台运维与敏感数据密钥轮转管理原生强类型控制器（仅 ADMIN 可调用，3 条端点）。 */
@RestController
@RequestMapping("/api/admin")
public class PlatformOpsController {
    private final PlatformMaintenanceCases maintenance;
    private final ReliabilityJobs jobs;
    private final WechatPaymentCases wechat;
    private final WechatShippingSyncCases wechatShipping;

    public PlatformOpsController(
            PlatformMaintenanceCases maintenance,
            ReliabilityJobs jobs,
            Optional<WechatPaymentCases> wechat,
            Optional<WechatShippingSyncCases> wechatShipping) {
        this.maintenance = Objects.requireNonNull(maintenance, "maintenance");
        this.jobs = Objects.requireNonNull(jobs, "jobs");
        this.wechat = wechat.orElse(null);
        this.wechatShipping = wechatShipping.orElse(null);
    }

    @PostMapping("/run-jobs")
    public AdminJobRunResponseDTO runJobs(Actor actor) {
        maintenance.requireAdministrator(actor);
        var result = new PlatformMaintenanceCases.AdminJobRunResult(
                jobs.expire(),
                jobs.dispatch(),
                wechat != null && wechat.enabled()
                        ? wechat.sweep()
                        : Map.of("checked", 0, "failures", 0, "abnormalRefunds", 0),
                wechatShipping != null
                        ? wechatShipping.sweep()
                        : Map.of("synced", 0, "failed", 0, "skipped", 0));
        return SpecialResponseMapper.toAdminJobRun(result);
    }

    @GetMapping("/pii-encryption-status")
    public PiiEncryptionStatusResponseDTO piiEncryptionStatus(Actor actor) {
        return SpecialResponseMapper.toPiiEncryptionStatus(
                PlatformMaintenanceCases.PiiEncryptionStatusView.from(maintenance.encryptionStatus(actor)));
    }

    @PostMapping("/reencrypt-pii")
    public ReencryptPiiResponseDTO reencryptPii(
            Actor actor,
            @RequestParam(required = false) String batchLimit,
            @Valid @RequestBody(required = false) ReencryptPiiRequestDTO body) {
        maintenance.requireAdministrator(actor);
        Integer queryVal = (batchLimit != null && !batchLimit.isBlank())
                ? Integer.parseInt(batchLimit.strip())
                : null;
        Integer bodyVal = body != null ? body.batchLimit() : null;
        if (queryVal != null && bodyVal != null && !queryVal.equals(bodyVal)) {
            throw new IllegalArgumentException("Conflicting batchLimit in query and body");
        }
        int resolvedLimit = bodyVal != null ? bodyVal : (queryVal != null ? queryVal : 200);
        return SpecialResponseMapper.toReencryptPii(maintenance.reencrypt(actor, resolvedLimit));
    }
}
