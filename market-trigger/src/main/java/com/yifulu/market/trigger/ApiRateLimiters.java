package com.yifulu.market.trigger;

import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.util.Locale;
import java.util.function.Supplier;

/**
 * 路由入口限流与防暴力破解协作者：统一持有认证、供应商发货、证据上传、财务对账与自提核销 14 个有界限流/失败桶。
 */
public final class ApiRateLimiters {
    static final int AUTH_IP_LIMIT_PER_MIN = 60;
    static final int AUTH_ACCOUNT_LIMIT_PER_MIN = 15;
    static final int MAX_AUTH_ACCOUNT_FAILURES = 20;
    static final int PASSWORD_SECURITY_LIMIT_PER_MIN = 15;
    static final int MAX_PASSWORD_VERIFY_FAILURES = 10;
    static final int SUPPLIER_ID_LIMIT_PER_MIN = 120;
    static final int SUPPLIER_IP_CEILING_PER_MIN = 180;
    static final int SUPPLIER_BLANK_IP_LIMIT_PER_MIN = 30;
    static final int MAX_SUPPLIER_AUTH_PAIR_FAILURES = 15;
    static final int MAX_SUPPLIER_AUTH_IP_FAILURES = 30;
    static final int UPLOAD_LIMIT_PER_MIN = 60;
    static final int UPLOAD_IP_LIMIT_PER_MIN = 180;
    static final int RECONCILE_LIMIT_PER_MIN = 30;
    static final int RECONCILE_IP_LIMIT_PER_MIN = 60;
    static final long FAILURE_WINDOW_MS = 5 * 60 * 1000L;
    static final int MAX_PICKUP_ACTOR_FAILURES = 8;
    static final int MAX_PICKUP_IP_FAILURES = 20;

    private final LruRateLimiter authIpLimits;
    private final LruRateLimiter authAccountLimits;
    private final LruRateLimiter.SlidingFailureBucket authAccountFailureLimiter;
    private final LruRateLimiter passwordSecurityLimits;
    private final LruRateLimiter.SlidingFailureBucket passwordVerifyFailures;
    private final LruRateLimiter supplierShipLimits;
    private final LruRateLimiter supplierShipIpLimits;
    private final LruRateLimiter supplierShipBlankIpLimits;
    private final LruRateLimiter.SlidingFailureBucket supplierAuthPairFailures;
    private final LruRateLimiter.SlidingFailureBucket supplierAuthIpFailures;
    private final LruRateLimiter uploadLimits;
    private final LruRateLimiter uploadIpLimits;
    private final LruRateLimiter reconcileLimits;
    private final LruRateLimiter reconcileIpLimits;
    private final LruRateLimiter.SlidingFailureBucket pickupActorFailures;
    private final LruRateLimiter.SlidingFailureBucket pickupIpFailures;

    public ApiRateLimiters(Clock clock) {
        this(clock, null);
    }

    public ApiRateLimiters(Clock clock, LruRateLimiter.RateLimitBackend backend) {
        int maxEntries = LruRateLimiter.DEFAULT_MAX_ENTRIES;
        this.authIpLimits = new LruRateLimiter(clock, maxEntries, "auth_ip", backend);
        this.authAccountLimits = new LruRateLimiter(clock, maxEntries, "auth_acct", backend);
        this.authAccountFailureLimiter = new LruRateLimiter.SlidingFailureBucket(
                clock, FAILURE_WINDOW_MS, maxEntries, "auth_acct_fail", backend);
        this.passwordSecurityLimits = new LruRateLimiter(clock, maxEntries, "pwd_sec", backend);
        this.passwordVerifyFailures = new LruRateLimiter.SlidingFailureBucket(
                clock, FAILURE_WINDOW_MS, maxEntries, "pwd_verify_fail", backend);
        this.supplierShipLimits = new LruRateLimiter(clock, maxEntries, "sup_ship", backend);
        this.supplierShipIpLimits = new LruRateLimiter(clock, maxEntries, "sup_ship_ip", backend);
        this.supplierShipBlankIpLimits = new LruRateLimiter(clock, maxEntries, "sup_ship_blank_ip", backend);
        this.supplierAuthPairFailures = new LruRateLimiter.SlidingFailureBucket(
                clock, FAILURE_WINDOW_MS, maxEntries, "sup_auth_pair_fail", backend);
        this.supplierAuthIpFailures = new LruRateLimiter.SlidingFailureBucket(
                clock, FAILURE_WINDOW_MS, maxEntries, "sup_auth_ip_fail", backend);
        this.uploadLimits = new LruRateLimiter(clock, maxEntries, "upload", backend);
        this.uploadIpLimits = new LruRateLimiter(clock, maxEntries, "upload_ip", backend);
        this.reconcileLimits = new LruRateLimiter(clock, maxEntries, "reconcile", backend);
        this.reconcileIpLimits = new LruRateLimiter(clock, maxEntries, "reconcile_ip", backend);
        this.pickupActorFailures = new LruRateLimiter.SlidingFailureBucket(
                clock, FAILURE_WINDOW_MS, maxEntries, "pickup_actor_fail", backend);
        this.pickupIpFailures = new LruRateLimiter.SlidingFailureBucket(
                clock, FAILURE_WINDOW_MS, maxEntries, "pickup_ip_fail", backend);
    }

    public void acquireUpload(String userId, String clientIp) {
        uploadLimits.acquire(userId, UPLOAD_LIMIT_PER_MIN);
        uploadIpLimits.acquire(normalizeIpKey(clientIp), UPLOAD_IP_LIMIT_PER_MIN);
    }

    public void acquireReconcile(String userId, String clientIp) {
        reconcileLimits.acquire(userId, RECONCILE_LIMIT_PER_MIN);
        reconcileIpLimits.acquire(normalizeIpKey(clientIp), RECONCILE_IP_LIMIT_PER_MIN);
    }

    public String acquireAuthIp(String remoteAddress) {
        String ipKey = normalizeIpKey(remoteAddress);
        authIpLimits.acquire(ipKey, AUTH_IP_LIMIT_PER_MIN);
        return ipKey;
    }

    public void acquireAuthAccount(String ipKey, String normalizedLogin) {
        authAccountLimits.acquire(ipKey + "|" + normalizedLogin, AUTH_ACCOUNT_LIMIT_PER_MIN);
    }

    public void acquirePasswordSecurity(String ipKey, String userId) {
        String userKey = userId == null ? "" : LruRateLimiter.boundedKey(userId.strip());
        passwordSecurityLimits.acquire(ipKey + "|" + userKey, PASSWORD_SECURITY_LIMIT_PER_MIN);
    }

    public String acquireSupplierShipIngress(String remoteAddress, String supplierId) {
        String ipKey = normalizeIpKey(remoteAddress);
        supplierShipIpLimits.acquire(ipKey, SUPPLIER_IP_CEILING_PER_MIN);
        if (supplierId == null || supplierId.isBlank()) {
            supplierShipBlankIpLimits.acquire(ipKey, SUPPLIER_BLANK_IP_LIMIT_PER_MIN);
        }
        return ipKey;
    }

    public void acquireSupplierShipVerified(String verifiedSupplierId) {
        supplierShipLimits.acquire("sup:" + verifiedSupplierId, SUPPLIER_ID_LIMIT_PER_MIN);
    }

    public <T> T executeAuthLoginProtected(String normalizedLogin, Supplier<T> loginAction) {
        if (normalizedLogin == null || normalizedLogin.isEmpty()) {
            return loginAction.get();
        }
        var permit = authAccountFailureLimiter.reserve("acct:" + normalizedLogin, MAX_AUTH_ACCOUNT_FAILURES);
        boolean authFailed = false;
        try {
            return loginAction.get();
        } catch (BusinessException failure) {
            if (CommonErrorCode.INVALID_CREDENTIALS.code().equals(failure.code())
                    || CommonErrorCode.ACCOUNT_DISABLED.code().equals(failure.code())) {
                authFailed = true;
            }
            throw failure;
        } finally {
            if (!authFailed) {
                permit.release();
            }
        }
    }

    public <T> T executePasswordVerifyProtected(String userId, Supplier<T> action) {
        if (userId == null || userId.isBlank()) {
            return action.get();
        }
        var permit = passwordVerifyFailures.reserve(
                "pwd:" + LruRateLimiter.boundedKey(userId.strip()), MAX_PASSWORD_VERIFY_FAILURES);
        boolean verifyFailed = false;
        try {
            return action.get();
        } catch (BusinessException failure) {
            if (CommonErrorCode.INVALID_CREDENTIALS.code().equals(failure.code())
                    || CommonErrorCode.ACCOUNT_DISABLED.code().equals(failure.code())) {
                verifyFailed = true;
            }
            throw failure;
        } finally {
            if (!verifyFailed) {
                permit.release();
            }
        }
    }

    public String executeSupplierAuthProtected(String ipKey, String rawSupplierId, Supplier<String> authAction) {
        String pairKey = ipKey + "|" + normalizeSupplierKey(rawSupplierId);
        var pairPermit = supplierAuthPairFailures.reserve(pairKey, MAX_SUPPLIER_AUTH_PAIR_FAILURES);
        LruRateLimiter.SlidingFailureBucket.Permit ipPermit = null;
        boolean authFailed = false;
        try {
            ipPermit = supplierAuthIpFailures.reserve(ipKey, MAX_SUPPLIER_AUTH_IP_FAILURES);
            return authAction.get();
        } catch (BusinessException failure) {
            if (CommonErrorCode.UNAUTHORIZED.code().equals(failure.code())) {
                authFailed = true;
            }
            throw failure;
        } finally {
            if (!authFailed) {
                pairPermit.release();
                if (ipPermit != null) {
                    ipPermit.release();
                }
            }
        }
    }

    public <T> T executePickupProtected(String userId, String remoteAddress, String merchantId,
            Supplier<T> pickupAction) {
        String actorKey = userId + "|" + merchantId;
        String ipKey = normalizeIpKey(remoteAddress) + "|" + merchantId;
        var actorPermit = pickupActorFailures.reserve(actorKey, MAX_PICKUP_ACTOR_FAILURES);
        LruRateLimiter.SlidingFailureBucket.Permit ipPermit = null;
        boolean invalidCode = false;
        try {
            ipPermit = pickupIpFailures.reserve(ipKey, MAX_PICKUP_IP_FAILURES);
            return pickupAction.get();
        } catch (BusinessException failure) {
            if (FulfillmentErrorCode.INVALID_PICKUP_CODE.code().equals(failure.code())) {
                invalidCode = true;
            }
            throw failure;
        } finally {
            if (!invalidCode) {
                actorPermit.release();
                if (ipPermit != null) {
                    ipPermit.release();
                }
            }
        }
    }

    public static String normalizeIpKey(String remoteAddress) {
        if (remoteAddress == null || remoteAddress.isBlank()) {
            return "unknown";
        }
        return LruRateLimiter.boundedKey(remoteAddress.strip());
    }

    public static String normalizeLoginKey(String login) {
        if (login == null) {
            return "";
        }
        String normalized = login.strip().toLowerCase(Locale.ROOT);
        return normalized.length() <= 96 ? normalized : LruRateLimiter.boundedKey(normalized);
    }

    public static String normalizeSupplierKey(String supplierId) {
        if (supplierId == null || supplierId.isBlank()) {
            return "missing";
        }
        String normalized = supplierId.strip();
        return normalized.length() <= 96 ? normalized : LruRateLimiter.boundedKey(normalized);
    }
}
