package com.yifulu.market.cases.identity;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.identity.UserStatusChangeRequestDTO;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceProfileState;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.ErrorCodeRegistry;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.adapter.port.WechatIdentityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class IdentityCases {
    private static final String PASSWORD_TOO_SHORT_CODE = "PASSWORD_TOO_SHORT";
    private static final String PASSWORD_TOO_WEAK_CODE = "PASSWORD_TOO_WEAK";

    public record LoginResult(String token, String userId, Set<String> platformRoles) {}
    private final CommandKernel commandKernel;
    private final ActorAuthorization actorAuthorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final WechatIdentityPort wechat;
    private final AuthorizationCases authorization;
    private final UserSessionStore userSessions;
    private final AuditLogStore auditLogs;
    private final String dummyPasswordHash;

    public IdentityCases(CaseSupport caseSupport, WechatIdentityPort wechat, AuthorizationCases authorization) {
        this(caseSupport, caseSupport, caseSupport, caseSupport, wechat, authorization,
                Objects.requireNonNull(caseSupport, "caseSupport").userSessionStore(),
                caseSupport.auditLogStore());
    }

    public IdentityCases(
            CommandKernel commandKernel,
            ActorAuthorization actorAuthorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            WechatIdentityPort wechat,
            AuthorizationCases authorization) {
        this(commandKernel, actorAuthorization, eventJournal, runtime, wechat, authorization,
                Objects.requireNonNull(runtime, "runtime").userSessionStore(),
                runtime.auditLogStore());
    }

    public IdentityCases(
            CommandKernel commandKernel,
            ActorAuthorization actorAuthorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            WechatIdentityPort wechat,
            AuthorizationCases authorization,
            UserSessionStore userSessions) {
        this(commandKernel, actorAuthorization, eventJournal, runtime, wechat, authorization, userSessions,
                Objects.requireNonNull(runtime, "runtime").auditLogStore());
    }

    @Autowired
    public IdentityCases(
            CommandKernel commandKernel,
            ActorAuthorization actorAuthorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            WechatIdentityPort wechat,
            AuthorizationCases authorization,
            UserSessionStore userSessions,
            AuditLogStore auditLogs) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.actorAuthorization = Objects.requireNonNull(actorAuthorization, "actorAuthorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.wechat = wechat;
        this.authorization = authorization;
        this.userSessions = Objects.requireNonNull(userSessions, "userSessions");
        this.auditLogs = Objects.requireNonNull(auditLogs, "auditLogs");
        this.dummyPasswordHash = buildDummyPasswordHash(this.runtime.security());
    }

    private static String buildDummyPasswordHash(SecurityPort security) {
        String randomToken = security.token();
        String seed = "DummyTimingGuard#"
                + (randomToken == null || randomToken.isBlank() ? "9Kx!vP2qR7mL" : randomToken);
        if (seed.length() > 120) {
            seed = seed.substring(0, 120);
        }
        return security.hashPassword(seed);
    }
    public boolean wechatLoginConfigured() {
        return wechat != null && wechat.configured();
    }
    @RetryOnDeadlock
    @Transactional
    public UserAccount bootstrap(String login, String password) {
        require(login != null && password != null, IdentityErrorCode.BOOTSTRAP_CONFIG_REQUIRED);
        String normalized = normalize(login);
        String hash = runtime.security().hashPassword(password);
        return runtime.uow().transact(tx -> {
            var old = tx.findUserIdByLogin(normalized);
            if (old.isPresent()) {
                var existing = tx.get(UserAccount.class, old.get());
                boolean alreadyAdmin = actorAuthorization.platformRolesForUser(tx, existing.id())
                        .contains(PermissionCatalog.ROLE_ADMIN)
                        || existing.platformRoles().contains(PermissionCatalog.ROLE_ADMIN);
                boolean passwordMatches = !existing.passwordHash().isBlank()
                        && runtime.security().verifyPassword(password, existing.passwordHash());
                if (!alreadyAdmin && !passwordMatches)
                    throw new IllegalStateException(
                            "Refusing to grant ADMIN to pre-existing non-admin account with mismatched password: "
                                    + normalized);
                authorization.replacePresetRoles(tx, existing.id(), RoleScopeType.PLATFORM, "",
                        Set.of(PermissionCatalog.ROLE_ADMIN));
                return existing;
            }
            var user = new UserAccount(runtime.id("usr"), 0, normalized, hash, "", Set.of(), true);
            tx.save(user, -1);
            authorization.replacePresetRoles(tx, user.id(), RoleScopeType.PLATFORM, "",
                    Set.of(PermissionCatalog.ROLE_ADMIN));
            return user;
        });
    }
    public void authorizeRegistration(String token) {
        if (runtime.settings().pcStorefrontEnabled()) {
            return;
        }
        if (token == null || token.isBlank()) {
            throw new BusinessException(CommonErrorCode.PC_STOREFRONT_DISABLED);
        }
        Actor caller = authenticate(token);
        runtime.uow().readOnly(tx -> {
            var ctx = actorAuthorization.accessContext(tx, caller);
            boolean canProvisionStaff = ctx.admin()
                    || ctx.hasPlatformPermission(PermissionCatalog.PLATFORM_ROLE_MANAGE)
                    || ctx.merchants().values().stream()
                            .anyMatch(scope -> scope.permissions().contains(PermissionCatalog.MERCHANT_STAFF_MANAGE));
            require(canProvisionStaff, CommonErrorCode.PC_STOREFRONT_DISABLED);
            return null;
        });
    }
    public LoginResult register(String login, String password) {
        String normalized = normalize(login);
        if (runtime.settings().liveMode() && isReservedLogin(normalized))
            throw new BusinessException(IdentityErrorCode.RESERVED_LOGIN);
        String hash = runtime.security().hashBuyerPassword(password);
        UserAccount user;
        try {
            user = runtime.uow().transact(tx -> {
                require(tx.findUserIdByLogin(normalized).isEmpty(), IdentityErrorCode.LOGIN_ALREADY_EXISTS);
                var u = new UserAccount(runtime.id("usr"), 0, normalized, hash, "", Set.of(), true);
                tx.save(u, -1);
                return u;
            });
        } catch (BusinessException conflict) {
            if (CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code().equals(conflict.code())
                    || CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code().equals(conflict.code())) {
                throw new BusinessException(IdentityErrorCode.LOGIN_ALREADY_EXISTS);
            }
            throw conflict;
        }
        return session(user);
    }
    public LoginResult login(String login, String password) {
        String normalized = normalize(login);
        Checks.text(password, "PASSWORD", 200);
        UserAccount user = runtime.uow().readOnly(tx -> tx.findUserIdByLogin(normalized)
                .map(id -> tx.get(UserAccount.class, id))
                .orElse(null));
        boolean hasStoredPassword = user != null
                && user.enabled()
                && user.passwordHash() != null
                && !user.passwordHash().isBlank();
        String hashToVerify = hasStoredPassword ? user.passwordHash() : dummyPasswordHash;
        boolean passwordMatched = runtime.security().verifyPassword(password, hashToVerify);
        require(hasStoredPassword && passwordMatched, CommonErrorCode.INVALID_CREDENTIALS);
        // 存量口令（如 pbkdf2-sha256$）验密通过后在事务外计算 Argon2id 新哈希，并在同一登录写事务内原子落库，
        // 既避免持有 UserAccount 行锁计算哈希，又不破坏恒定时间防枚举与既有会话签发语义。
        String upgradedHash = runtime.security().needsPasswordRehash(user.passwordHash())
                ? runtime.security().rehashPassword(password)
                : null;
        return session(user, upgradedHash);
    }
    public LoginResult wechat(String code) {
        Checks.text(code, "WECHAT_CODE", 200);
        String openId = wechat.exchangeCode(code);
        Checks.text(openId, "OPENID", 160);
        String openIdHash = runtime.security().hash(openId);
        UserAccount user;
        try {
            user = runtime.uow().transact(tx -> {
                var owner = tx.findUserIdByOpenId(openId);
                if (owner.isPresent())
                    return tx.get(UserAccount.class, owner.get());
                var created = new UserAccount(runtime.id("usr"), 0,
                        "wx_" + openIdHash.substring(0, 32), "", openId,
                        Set.of(), true);
                tx.save(created, -1);
                return created;
            });
        } catch (BusinessException conflict) {
            if (!CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code().equals(conflict.code())
                    && !CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code().equals(conflict.code())
                    && !IdentityErrorCode.LOGIN_ALREADY_EXISTS.code().equals(conflict.code())) {
                throw conflict;
            }
            user = runtime.uow().readOnly(tx -> {
                String winnerId = tx.findUserIdByOpenId(openId)
                        .orElseThrow(() -> conflict);
                return tx.get(UserAccount.class, winnerId);
            });
        }
        require(user.enabled(), CommonErrorCode.ACCOUNT_DISABLED);
        return session(user);
    }
    private LoginResult session(UserAccount user) {
        return session(user, null);
    }

    private LoginResult session(UserAccount user, String upgradedPasswordHash) {
        return runtime.uow().transact(tx -> {
            var locked = actorAuthorization.lockActiveUser(tx, new Actor(user.id()));
            if (upgradedPasswordHash != null
                    && !upgradedPasswordHash.isBlank()
                    && !locked.isAnonymizedDeleted()
                    && Objects.equals(locked.passwordHash(), user.passwordHash())) {
                var upgraded = new UserAccount(
                        locked.id(),
                        locked.version() + 1,
                        locked.login(),
                        upgradedPasswordHash,
                        locked.openId(),
                        locked.phone(),
                        locked.platformRoles(),
                        locked.enabled());
                tx.save(upgraded, locked.version());
                return issueSessionInTx(tx, upgraded);
            }
            return issueSessionInTx(tx, locked);
        });
    }
    private LoginResult issueSessionInTx(Repository tx, UserAccount user) {
        String token = runtime.security().token();
        userSessions.insert(new Session(
                runtime.security().hash(token), 0, user.id(), runtime.now().plusSeconds(8 * 3600), false));
        var roles = actorAuthorization.platformRoles(tx, new Actor(user.id()));
        return new LoginResult(token, user.id(), roles);
    }
    @Transactional(readOnly = true)
    public Actor authenticate(String token) {
        require(token != null && token.length() >= 40 && token.length() <= 100, CommonErrorCode.UNAUTHORIZED);
        String tokenHash = runtime.security().hash(token);
        return runtime.uow().readOnly(tx -> {
            var snapshot = userSessions.findAuthSnapshotById(tokenHash)
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.UNAUTHORIZED));
            require(runtime.now().isBefore(snapshot.expiresAt()), CommonErrorCode.UNAUTHORIZED);
            if (snapshot.revoked()) {
                if (snapshot.userPresent()
                        && Boolean.FALSE.equals(snapshot.userEnabled())
                        && !snapshot.isAnonymizedDeleted()) {
                    throw new BusinessException(CommonErrorCode.ACCOUNT_DISABLED);
                }
                throw new BusinessException(CommonErrorCode.UNAUTHORIZED);
            }
            require(snapshot.userPresent(), CommonErrorCode.NOT_FOUND);
            require(Boolean.TRUE.equals(snapshot.userEnabled()), CommonErrorCode.ACCOUNT_DISABLED);
            return new Actor(snapshot.userId());
        });
    }
    @RetryOnDeadlock
    @Transactional
    public void logout(String token) {
        Actor actor = authenticate(token);
        String tokenHash = runtime.security().hash(token);
        runtime.uow().transact(tx -> {
            var session = userSessions.findById(tokenHash)
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
            actorAuthorization.owner(actor, session.ownerId());
            userSessions.revokeById(tokenHash);
            return null;
        });
    }
    private record ChangePasswordSnapshot(long version, String passwordHash, boolean platformAccount) {}

    @RetryOnDeadlock
    public LoginResult changePassword(Actor actor, String currentPassword, String newPassword) {
        Objects.requireNonNull(actor, "actor");
        Checks.text(currentPassword, "PASSWORD", 200);
        Checks.text(newPassword, "PASSWORD", 200);
        ChangePasswordSnapshot snapshot = runtime.uow().readOnly(tx -> {
            var user = actorAuthorization.user(tx, actor);
            require(!user.isAnonymizedDeleted(), CommonErrorCode.ACCOUNT_DISABLED);
            require(!user.login().startsWith("wx_")
                    && user.passwordHash() != null
                    && !user.passwordHash().isBlank(), CommonErrorCode.INVALID_ARGUMENT);
            boolean isPlatformAccount = !actorAuthorization.platformRolesForUser(tx, user.id()).isEmpty()
                    || !user.platformRoles().isEmpty();
            return new ChangePasswordSnapshot(user.version(), user.passwordHash(), isPlatformAccount);
        });
        // 在数据库写事务外执行 42 万轮 PBKDF2 验密与新哈希计算，避免持有 UserAccount 行锁耗尽连接池
        boolean currentMatched = runtime.security().verifyPassword(currentPassword, snapshot.passwordHash());
        require(currentMatched, CommonErrorCode.INVALID_CREDENTIALS);
        require(!newPassword.equals(currentPassword), CommonErrorCode.INVALID_ARGUMENT);
        String newHash = snapshot.platformAccount()
                ? hashStrongPassword(newPassword)
                : hashBuyerAccountPassword(newPassword);
        return runtime.uow().transact(tx -> {
            var user = actorAuthorization.lockActiveUser(tx, actor);
            require(!user.isAnonymizedDeleted(), CommonErrorCode.ACCOUNT_DISABLED);
            require(!user.login().startsWith("wx_")
                    && user.passwordHash() != null
                    && !user.passwordHash().isBlank(), CommonErrorCode.INVALID_ARGUMENT);
            boolean isPlatformAccount = !actorAuthorization.platformRolesForUser(tx, user.id()).isEmpty()
                    || !user.platformRoles().isEmpty();
            require(user.version() == snapshot.version()
                    && Objects.equals(user.passwordHash(), snapshot.passwordHash())
                    && isPlatformAccount == snapshot.platformAccount(),
                    CommonErrorCode.VERSION_CONFLICT);
            var updated = new UserAccount(
                    user.id(),
                    user.version() + 1,
                    user.login(),
                    newHash,
                    user.openId(),
                    user.phone(),
                    user.platformRoles(),
                    user.enabled());
            tx.save(updated, user.version());
            revokeAllUserSessions(tx, user.id());
            LoginResult freshSession = issueSessionInTx(tx, updated);
            auditLogs.append(new AuditEntry(
                    runtime.id("audit"),
                    0,
                    actor.userId(),
                    "",
                    "identity.changePassword",
                    "UserAccount",
                    user.id(),
                    "sessionsRevoked=true",
                    runtime.now()));
            return freshSession;
        });
    }
    @RetryOnDeadlock
    public UserAccount bindCredentials(Actor actor, String login, String password) {
        Objects.requireNonNull(actor, "actor");
        String normalized = normalize(login);
        if (runtime.settings().liveMode() && isReservedLogin(normalized)) {
            throw new BusinessException(IdentityErrorCode.RESERVED_LOGIN);
        }
        boolean isPlatformAccount = runtime.uow().readOnly(tx -> {
            var existing = tx.get(UserAccount.class, actor.userId());
            return !actorAuthorization.platformRolesForUser(tx, existing.id()).isEmpty()
                    || !existing.platformRoles().isEmpty();
        });
        String hash = isPlatformAccount
                ? hashStrongPassword(password)
                : hashBuyerAccountPassword(password);
        try {
            return runtime.uow().transact(tx -> {
                var user = actorAuthorization.lockActiveUser(tx, actor);
                require(!user.isAnonymizedDeleted(), CommonErrorCode.ACCOUNT_DISABLED);
                boolean isWechatUnbound = user.login().startsWith("wx_")
                        && (user.passwordHash() == null || user.passwordHash().isBlank());
                require(isWechatUnbound, CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                require(tx.findUserIdByLogin(normalized).isEmpty(), IdentityErrorCode.LOGIN_ALREADY_EXISTS);
                var updated = new UserAccount(
                        user.id(),
                        user.version() + 1,
                        normalized,
                        hash,
                        user.openId(),
                        user.phone(),
                        user.platformRoles(),
                        user.enabled());
                try {
                    tx.save(updated, user.version());
                } catch (BusinessException conflict) {
                    if (CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code().equals(conflict.code())
                            || CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code().equals(conflict.code())) {
                        throw new BusinessException(IdentityErrorCode.LOGIN_ALREADY_EXISTS);
                    }
                    throw conflict;
                }
                auditLogs.append(new AuditEntry(
                        runtime.id("audit"),
                        0,
                        actor.userId(),
                        "",
                        "identity.bindCredentials",
                        "UserAccount",
                        user.id(),
                        "boundLogin=" + normalized,
                        runtime.now()));
                return updated;
            });
        } catch (BusinessException conflict) {
            if (CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code().equals(conflict.code())) {
                throw new BusinessException(IdentityErrorCode.LOGIN_ALREADY_EXISTS);
            }
            throw conflict;
        }
    }
    @RetryOnDeadlock
    public UserAccount bindWechatPhone(Actor actor, String phoneCode) {
        Objects.requireNonNull(actor, "actor");
        Checks.text(phoneCode, "WECHAT_CODE", 200);
        // 严格在数据库写事务外完成微信官方 getuserphonenumber 外呼，避免占住数据库连接池
        String resolvedPhone = Checks.text(wechat.exchangePhoneCode(phoneCode.strip()), "PHONE", 32);
        try {
            return runtime.uow().transact(tx -> {
                var user = actorAuthorization.lockActiveUser(tx, actor);
                require(!user.isAnonymizedDeleted(), CommonErrorCode.ACCOUNT_DISABLED);
                if (resolvedPhone.equals(user.phone())) {
                    return user;
                }
                var existingOwner = tx.findUserIdByPhone(resolvedPhone);
                if (existingOwner.isPresent() && !existingOwner.get().equals(user.id())) {
                    throw new BusinessException(IdentityErrorCode.PHONE_ALREADY_BOUND);
                }
                var updated = user.bindPhone(resolvedPhone);
                try {
                    tx.save(updated, user.version());
                } catch (BusinessException conflict) {
                    if (CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code().equals(conflict.code())
                            || CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code().equals(conflict.code())) {
                        throw new BusinessException(IdentityErrorCode.PHONE_ALREADY_BOUND);
                    }
                    throw conflict;
                }
                auditLogs.append(new AuditEntry(
                        runtime.id("audit"),
                        0,
                        actor.userId(),
                        "",
                        "identity.bindWechatPhone",
                        "UserAccount",
                        user.id(),
                        "maskedPhone=" + maskPhoneForAudit(resolvedPhone),
                        runtime.now()));
                return updated;
            });
        } catch (BusinessException conflict) {
            if (CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code().equals(conflict.code())) {
                throw new BusinessException(IdentityErrorCode.PHONE_ALREADY_BOUND);
            }
            throw conflict;
        }
    }

    private static String maskPhoneForAudit(String phone) {
        if (phone == null || phone.length() < 7) {
            return "***";
        }
        return phone.substring(0, 3) + "****" + phone.substring(phone.length() - 4);
    }

    @RetryOnDeadlock
    public UserAccount adminResetPassword(Actor actor, String targetUserId, String newPassword, String reason) {
        Objects.requireNonNull(actor, "actor");
        String normalizedTargetUserId = Checks.text(targetUserId, "USER_ID", 80);
        String cleanReason = Checks.text(reason, "REASON", 500);
        Checks.text(newPassword, "PASSWORD", 200);
        require(!actor.userId().equals(normalizedTargetUserId), CommonErrorCode.FORBIDDEN);
        runtime.uow().readOnly(tx -> {
            actorAuthorization.role(tx, actor, PermissionCatalog.ROLE_ADMIN);
            return null;
        });
        String newHash = hashStrongPassword(newPassword);
        return runtime.uow().transact(tx -> {
            actorAuthorization.role(tx, actor, PermissionCatalog.ROLE_ADMIN);
            require(!actor.userId().equals(normalizedTargetUserId), CommonErrorCode.FORBIDDEN);
            var user = tx.getForUpdate(UserAccount.class, normalizedTargetUserId);
            require(user.enabled() && !user.isAnonymizedDeleted(), IdentityErrorCode.TARGET_ACCOUNT_DISABLED);
            require(!actorAuthorization.platformRolesForUser(tx, normalizedTargetUserId)
                    .contains(PermissionCatalog.ROLE_ADMIN)
                    && !user.platformRoles().contains(PermissionCatalog.ROLE_ADMIN),
                    IdentityErrorCode.ADMIN_CANNOT_BE_CHANGED_HERE);
            boolean isUnboundWechat = user.login().startsWith("wx_")
                    && (user.passwordHash() == null || user.passwordHash().isBlank());
            require(!isUnboundWechat, CommonErrorCode.INVALID_ARGUMENT);
            var updated = new UserAccount(
                    user.id(),
                    user.version() + 1,
                    user.login(),
                    newHash,
                    user.openId(),
                    user.phone(),
                    user.platformRoles(),
                    user.enabled());
            tx.save(updated, user.version());
            revokeAllUserSessions(tx, user.id());
            String auditMeta = "reason=" + (cleanReason.length() > 150 ? cleanReason.substring(0, 150) : cleanReason);
            auditLogs.append(new AuditEntry(
                    runtime.id("audit"),
                    0,
                    actor.userId(),
                    "",
                    "platform.resetUserPassword",
                    "UserAccount",
                    user.id(),
                    auditMeta,
                    runtime.now()));
            return updated;
        });
    }
    @RetryOnDeadlock
    @IdempotentCommand(command = "GrantRoles")
    public UserAccount grant(Actor actor, String key, RoleChangeRequestDTO cmd) {
        return commandKernel.write(actor, CommandId.PLATFORM_ROLES, key, cmd, UserAccount.class,
                tx -> actorAuthorization.role(tx, actor, PermissionCatalog.ROLE_ADMIN), tx -> {
                    require(cmd.roles() != null
                            && cmd.roles().stream().allMatch(Objects::nonNull)
                            && Set.of(PermissionCatalog.ROLE_REVIEWER, PermissionCatalog.ROLE_FINANCE,
                                    PermissionCatalog.ROLE_SUPPORT).containsAll(cmd.roles()),
                            IdentityErrorCode.INVALID_PLATFORM_ROLES);
                    var user = tx.getForUpdate(UserAccount.class, cmd.userId());
                    if (!cmd.roles().isEmpty()) {
                        require(user.enabled(), IdentityErrorCode.TARGET_ACCOUNT_DISABLED);
                    }
                    require(!actorAuthorization.platformRolesForUser(tx, cmd.userId())
                            .contains(PermissionCatalog.ROLE_ADMIN),
                            IdentityErrorCode.ADMIN_CANNOT_BE_CHANGED_HERE);
                    authorization.replacePresetRoles(tx, user.id(), RoleScopeType.PLATFORM, "", cmd.roles());
                    eventJournal.emit(tx, actor, OutboxEventType.PLATFORM_ROLES_CHANGED, user);
                    return user;
                });
    }
    @RetryOnDeadlock
    @IdempotentCommand(command = "ChangeUserStatus")
    public UserAccount changeStatus(Actor actor, String key, UserStatusChangeRequestDTO cmd) {
        return commandKernel.write(actor, CommandId.PLATFORM_USER_STATUS, key, cmd, UserAccount.class,
                tx -> actorAuthorization.role(tx, actor, PermissionCatalog.ROLE_ADMIN), tx -> {
                    Checks.text(cmd.reason(), "REASON", 500);
                    require(!actor.userId().equals(cmd.userId()), CommonErrorCode.SELF_DISABLE_FORBIDDEN);
                    var user = tx.getForUpdate(UserAccount.class, cmd.userId());
                    require(!user.isAnonymizedDeleted(), IdentityErrorCode.TARGET_ACCOUNT_DISABLED);
                    require(!actorAuthorization.platformRolesForUser(tx, cmd.userId())
                            .contains(PermissionCatalog.ROLE_ADMIN),
                            IdentityErrorCode.ADMIN_CANNOT_BE_CHANGED_HERE);
                    var updated = user.setEnabled(cmd.enabled());
                    tx.save(updated, user.version());
                    if (!cmd.enabled()) {
                        revokeAllUserSessions(tx, user.id());
                    }
                    eventJournal.emit(tx, actor,
                            cmd.enabled() ? OutboxEventType.USER_ENABLED : OutboxEventType.USER_DISABLED, updated);
                    return updated;
                });
    }
    @RetryOnDeadlock
    @IdempotentCommand(command = "DeleteAccount")
    public UserAccount deleteAccount(Actor actor, String key, AccountDeleteRequestDTO cmd) {
        return commandKernel.write(actor, CommandId.IDENTITY_DELETE_ACCOUNT, key, cmd, UserAccount.class, tx -> {
        }, tx -> {
            // 1. 锁定账号并校验注销前置约束（末位管理员保底、店铺/供应商解绑与买家未完结义务）
            require(cmd != null && "DELETE".equals(cmd.confirmation()), IdentityErrorCode.INVALID_CONFIRMATION);
            var user = actorAuthorization.lockActiveUser(tx, actor);
            if (actorAuthorization.platformRolesForUser(tx, user.id()).contains(PermissionCatalog.ROLE_ADMIN)
                    || user.platformRoles().contains(PermissionCatalog.ROLE_ADMIN)) {
                require(authorization.hasOtherActiveAdmin(tx, user.id()),
                        IdentityErrorCode.LAST_ADMIN_CANNOT_BE_REMOVED);
            }
            require(!hasActiveMerchantOrSupplierBinding(tx, user.id()),
                    MerchantErrorCode.MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE);
            require(!hasActiveBuyerObligations(tx, user.id()), IdentityErrorCode.ACCOUNT_HAS_ACTIVE_OBLIGATIONS);

            // 2. 停用角色绑定、吊销会话、软删发票抬头并释放登录名与微信占用
            disableAllUserRoleBindings(tx, user.id());
            revokeAllUserSessions(tx, user.id());
            softDeleteUserInvoiceProfiles(tx, user.id());
            closeStaleUserQuotationsAndAppointments(tx, user.id());
            runtime.buyerAddressStore().deleteAllByOwner(user.id());
            runtime.buyerFavoriteStore().deleteAllByOwner(user.id());
            var cartOpt = tx.findForUpdate(Cart.class, user.id());
            if (cartOpt.isPresent() && !cartOpt.get().items().isEmpty()) {
                var oldCart = cartOpt.get();
                tx.save(new Cart(oldCart.id(), oldCart.version() + 1, oldCart.ownerId(), List.of()), oldCart.version());
            }
            var deleted = user.anonymizeDeleted();
            tx.save(deleted, user.version());
            eventJournal.emit(tx, actor, OutboxEventType.ACCOUNT_DELETED, deleted);
            return deleted;
        });
    }
    private boolean hasActiveMerchantOrSupplierBinding(Repository tx, String userId) {
        for (MerchantState state : MerchantState.values()) {
            if (state == MerchantState.REJECTED) {
                continue;
            }
            if (!tx.query(Merchant.class, new Repository.Query(userId, null, state.name(), null, 1)).isEmpty()) {
                return true;
            }
        }
        var merchantScopeIds = runtime.userRoleStore().findByUser(userId).stream()
                .filter(binding -> binding.scopeTypeEnum().isMerchant())
                .map(binding -> binding.scopeId())
                .distinct()
                .toList();
        if (!merchantScopeIds.isEmpty()) {
            for (var merchant : tx.findAll(Merchant.class, merchantScopeIds).values()) {
                if (merchant.stateEnum() != MerchantState.REJECTED) {
                    return true;
                }
            }
        }
        String cursor = null;
        do {
            var page = tx.query(Supplier.class, new Repository.Query(null, null, null, cursor, 100));
            for (var sup : page) {
                if (sup.hasMember(userId))
                    return true;
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return false;
    }

    private boolean hasActiveBuyerObligations(Repository tx, String userId) {
        var now = runtime.now();
        for (TradeOrderState state : TradeOrderState.values()) {
            if (state.isTerminal()) {
                continue;
            }
            if (!tx.query(TradeOrder.class, new Repository.Query(userId, null, state.name(), null, 1)).isEmpty()) {
                return true;
            }
        }
        for (AfterSalesState state : AfterSalesState.values()) {
            if (state.isTerminal()) {
                continue;
            }
            if (!tx.query(AfterSalesCase.class, new Repository.Query(userId, null, state.name(), null, 1)).isEmpty()) {
                return true;
            }
        }
        for (RefundOrderState state : RefundOrderState.values()) {
            if (state.isTerminal()) {
                continue;
            }
            if (!tx.query(RefundOrder.class, new Repository.Query(userId, null, state.name(), null, 1)).isEmpty()) {
                return true;
            }
        }
        for (InvoiceRequestState state : InvoiceRequestState.values()) {
            if (state.isTerminal()) {
                continue;
            }
            if (!tx.query(InvoiceRequest.class, new Repository.Query(userId, null, state.name(), null, 1)).isEmpty()) {
                return true;
            }
        }
        String invoiceCursor = null;
        do {
            var page = tx.query(
                    InvoiceRequest.class,
                    new Repository.Query(userId, null, InvoiceRequestState.RED_FLUSHED.name(), invoiceCursor, 100));
            for (var invoice : page) {
                if (invoice.hasPendingObligation()) {
                    return true;
                }
            }
            invoiceCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (invoiceCursor != null);
        if (runtime.settings().isSceneEnabled(MarketScene.CLEARANCE.name())) {
            for (QuotationState state : QuotationState.values()) {
                if (!state.isWithdrawable()) {
                    continue;
                }
                String cursor = null;
                do {
                    var page = tx.query(
                            Quotation.class, new Repository.Query(userId, null, state.name(), cursor, 100));
                    for (var quotation : page) {
                        if (isActionableQuotation(tx, quotation, now)) {
                            return true;
                        }
                    }
                    cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
                } while (cursor != null);
            }
            for (AppointmentState state : AppointmentState.values()) {
                if (!state.isCancellable()) {
                    continue;
                }
                String cursor = null;
                do {
                    var page = tx.query(
                            Appointment.class, new Repository.Query(userId, null, state.name(), cursor, 100));
                    for (var apt : page) {
                        if (isActionableAppointment(tx, apt, now)) {
                            return true;
                        }
                    }
                    cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
                } while (cursor != null);
            }
        }
        return false;
    }
    private boolean isClearanceLotAndMerchantActive(ReadRepository tx, String lotId, String merchantId,
            java.time.Instant now) {
        var lotOpt = tx.find(com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot.class, lotId);
        if (lotOpt.isEmpty() || !now.isBefore(lotOpt.get().expiresAt())) {
            return false;
        }
        var merOpt = tx.find(Merchant.class, merchantId);
        return merOpt.isPresent()
                && merOpt.get().isActive()
                && runtime.settings().isSellerTypeAllowed(merOpt.get().sellerType());
    }
    private boolean isActionableQuotation(ReadRepository tx, Quotation quotation, java.time.Instant now) {
        if (!quotation.stateEnum().isWithdrawable()) {
            return false;
        }
        if (!isClearanceLotAndMerchantActive(tx, quotation.lotId(), quotation.merchantId(), now)) {
            return false;
        }
        if (quotation.stateEnum().isRequested()) {
            return true;
        }
        return quotation.expiresAt() != null && now.isBefore(quotation.expiresAt());
    }
    private boolean isActionableAppointment(ReadRepository tx, Appointment apt, java.time.Instant now) {
        if (!apt.stateEnum().isCancellable()) {
            return false;
        }
        if (apt.requestedAt() == null || !now.isBefore(apt.requestedAt())) {
            return false;
        }
        return isClearanceLotAndMerchantActive(tx, apt.lotId(), apt.merchantId(), now);
    }
    private void closeStaleUserQuotationsAndAppointments(Repository tx, String userId) {
        String cursor = null;
        do {
            var page = tx.query(Quotation.class, new Repository.Query(userId, null, null, cursor, 100));
            for (var quotation : page) {
                if (quotation.stateEnum().isWithdrawable()) {
                    var locked = tx.getForUpdate(Quotation.class, quotation.id());
                    if (locked.stateEnum().isWithdrawable()) {
                        tx.save(locked.withdraw(), locked.version());
                    }
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        cursor = null;
        do {
            var page = tx.query(Appointment.class, new Repository.Query(userId, null, null, cursor, 100));
            for (var apt : page) {
                if (apt.stateEnum().isCancellable()) {
                    var locked = tx.getForUpdate(Appointment.class, apt.id());
                    if (locked.stateEnum().isCancellable()) {
                        tx.save(locked.cancel(), locked.version());
                    }
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
    }
    private void softDeleteUserInvoiceProfiles(Repository tx, String userId) {
        var now = runtime.now();
        String cursor = null;
        do {
            var page = tx.query(InvoiceProfile.class,
                    new Repository.Query(userId, null, InvoiceProfileState.ACTIVE.name(), cursor, 100));
            for (var profile : page) {
                if (profile.isActive()) {
                    tx.save(profile.delete(now), profile.version());
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
    }
    private void disableAllUserRoleBindings(Repository tx, String userId) {
        runtime.userRoleStore().revokeAllByUser(userId);
    }
    private void revokeAllUserSessions(Repository tx, String userId) {
        userSessions.revokeAllByUserId(userId);
    }
    private String hashStrongPassword(String rawPassword) {
        Checks.text(rawPassword, "PASSWORD", 200);
        if (rawPassword.length() < 12) {
            throw new BusinessException(
                    ErrorCodeRegistry.find(PASSWORD_TOO_SHORT_CODE).orElse(CommonErrorCode.INVALID_ARGUMENT));
        }
        if (charClassCount(rawPassword) < 2 || isWeakPassword(rawPassword)) {
            throw new BusinessException(
                    ErrorCodeRegistry.find(PASSWORD_TOO_WEAK_CODE).orElse(CommonErrorCode.INVALID_ARGUMENT));
        }
        return runtime.security().hashPassword(rawPassword);
    }
    private String hashBuyerAccountPassword(String rawPassword) {
        Checks.text(rawPassword, "PASSWORD", 200);
        if (rawPassword.length() < 8) {
            throw new BusinessException(
                    ErrorCodeRegistry.find(PASSWORD_TOO_SHORT_CODE).orElse(CommonErrorCode.INVALID_ARGUMENT));
        }
        if (charClassCount(rawPassword) < 2 || isWeakPassword(rawPassword)) {
            throw new BusinessException(
                    ErrorCodeRegistry.find(PASSWORD_TOO_WEAK_CODE).orElse(CommonErrorCode.INVALID_ARGUMENT));
        }
        return runtime.security().hashBuyerPassword(rawPassword);
    }
    private static boolean isWeakPassword(String raw) {
        if (raw == null || raw.isEmpty() || raw.chars().distinct().count() <= 1) {
            return true;
        }
        boolean asciiAscending = true;
        boolean asciiDescending = true;
        boolean digitsOnly = true;
        boolean lettersOnly = true;
        for (int index = 0; index < raw.length(); index++) {
            char currentChar = raw.charAt(index);
            if (currentChar < '0' || currentChar > '9') {
                digitsOnly = false;
            }
            char lowerChar = Character.toLowerCase(currentChar);
            if (lowerChar < 'a' || lowerChar > 'z') {
                lettersOnly = false;
            }
            if (index > 0) {
                int charDelta = currentChar - raw.charAt(index - 1);
                asciiAscending = asciiAscending && charDelta == 1;
                asciiDescending = asciiDescending && charDelta == -1;
            }
        }
        if (asciiAscending || asciiDescending) {
            return true;
        }
        if (digitsOnly && isCyclicStepOne(raw, '0', 10)) {
            return true;
        }
        return lettersOnly && isCyclicStepOne(raw.toLowerCase(Locale.ROOT), 'a', 26);
    }
    private static boolean isCyclicStepOne(String value, char baseChar, int modulus) {
        boolean ascending = true;
        boolean descending = true;
        for (int index = 1; index < value.length(); index++) {
            int previousOffset = value.charAt(index - 1) - baseChar;
            int currentOffset = value.charAt(index) - baseChar;
            ascending = ascending && (previousOffset + 1) % modulus == currentOffset;
            descending = descending && (previousOffset + modulus - 1) % modulus == currentOffset;
        }
        return ascending || descending;
    }
    private static int charClassCount(String raw) {
        boolean hasLetter = false;
        boolean hasDigit = false;
        boolean hasOther = false;
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) {
                hasLetter = true;
            } else if (c >= '0' && c <= '9') {
                hasDigit = true;
            } else {
                hasOther = true;
            }
        }
        return (hasLetter ? 1 : 0) + (hasDigit ? 1 : 0) + (hasOther ? 1 : 0);
    }
    private String normalize(String login) {
        String value = Checks.text(login, "LOGIN", 80).toLowerCase(Locale.ROOT);
        require(value.matches("[a-z0-9][a-z0-9_.-]{2,79}")
                && !value.startsWith("wx_")
                && !value.startsWith("deleted_"), IdentityErrorCode.INVALID_LOGIN);
        return value;
    }
    private static boolean isReservedLogin(String normalized) {
        return Set.of("admin", "market_admin", "root", "system").contains(normalized)
                || normalized.startsWith("demo_")
                || normalized.startsWith("buyer_demo_");
    }
}
