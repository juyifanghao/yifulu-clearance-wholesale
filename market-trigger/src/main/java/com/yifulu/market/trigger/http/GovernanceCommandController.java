package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingResponseDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleCreateRequestDTO;
import com.yifulu.market.api.dto.identity.RoleDefinitionResponseDTO;
import com.yifulu.market.api.dto.identity.RoleUpdateRequestDTO;
import com.yifulu.market.api.dto.identity.UserAccountResponseDTO;
import com.yifulu.market.api.dto.identity.UserStatusChangeRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceResponseDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.ReconciliationResponseDTO;
import jakarta.validation.Valid;
import com.yifulu.market.cases.AuthorizationCases;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.ReconciliationCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.CommandResponseMapper;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 证据上传、财务对账、账号状态与 RBAC 角色权限治理命令控制器（8 条显式端点；上传/对账复用预检标记防双扣限流配额）。 */
@RestController
@RequestMapping("/api/commands")
public class GovernanceCommandController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final EvidenceCases evidence;
    private final ReconciliationCases reconciliation;
    private final IdentityCases identity;
    private final AuthorizationCases authorization;
    private final ApiRateLimiters rateLimiters;

    public GovernanceCommandController(
            EvidenceCases evidence,
            ReconciliationCases reconciliation,
            IdentityCases identity,
            AuthorizationCases authorization,
            ApiRateLimiters rateLimiters) {
        this.evidence = Objects.requireNonNull(evidence, "evidence");
        this.reconciliation = Objects.requireNonNull(reconciliation, "reconciliation");
        this.identity = Objects.requireNonNull(identity, "identity");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.rateLimiters = Objects.requireNonNull(rateLimiters, "rateLimiters");
    }

    @CommandEndpoint("evidence.upload")
    @PostMapping("/evidence.upload")
    public EvidenceResponseDTO uploadEvidence(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody EvidenceUploadRequestDTO request,
            HttpServletRequest servletRequest) {
        if (!RequestContext.isPreflightVerified(servletRequest)) {
            rateLimiters.acquireUpload(actor.userId(), RequestContext.resolveClientIp(servletRequest));
        }
        var uploaded = evidence.upload(actor, idempotencyKey, request);
        String publicUrl = evidence.resolvePublicMediaUrl(uploaded, false).orElse(null);
        return CommandResponseMapper.from(uploaded, publicUrl);
    }

    @CommandEndpoint("finance.reconcile")
    @PostMapping("/finance.reconcile")
    public ReconciliationResponseDTO reconcileFinance(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ReconcileRequestDTO request,
            HttpServletRequest servletRequest) {
        if (!RequestContext.isPreflightVerified(servletRequest)) {
            rateLimiters.acquireReconcile(actor.userId(), RequestContext.resolveClientIp(servletRequest));
        }
        return CommandResponseMapper.from(reconciliation.reconcile(actor, idempotencyKey, request));
    }

    @CommandEndpoint("platform.roles")
    @PostMapping("/platform.roles")
    public UserAccountResponseDTO grantPlatformRoles(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody RoleChangeRequestDTO request) {
        return CommandResponseMapper.from(identity.grant(actor, idempotencyKey, request));
    }

    @CommandEndpoint("platform.userStatus")
    @PostMapping("/platform.userStatus")
    public UserAccountResponseDTO changeUserStatus(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody UserStatusChangeRequestDTO request) {
        return CommandResponseMapper.from(identity.changeStatus(actor, idempotencyKey, request));
    }

    @CommandEndpoint("identity.deleteAccount")
    @PostMapping("/identity.deleteAccount")
    public UserAccountResponseDTO deleteAccount(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AccountDeleteRequestDTO request) {
        return CommandResponseMapper.from(identity.deleteAccount(actor, idempotencyKey, request));
    }

    @CommandEndpoint("role.create")
    @PostMapping("/role.create")
    public RoleDefinitionResponseDTO createRole(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody RoleCreateRequestDTO request) {
        return CommandResponseMapper.from(authorization.create(actor, idempotencyKey, request));
    }

    @CommandEndpoint("role.update")
    @PostMapping("/role.update")
    public RoleDefinitionResponseDTO updateRole(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody RoleUpdateRequestDTO request) {
        return CommandResponseMapper.from(authorization.update(actor, idempotencyKey, request));
    }

    @CommandEndpoint("role.binding")
    @PostMapping("/role.binding")
    public RoleBindingResponseDTO changeRoleBinding(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody RoleBindingChangeRequestDTO request) {
        return CommandResponseMapper.from(authorization.bind(actor, idempotencyKey, request));
    }
}
