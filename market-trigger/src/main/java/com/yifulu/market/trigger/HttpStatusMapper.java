package com.yifulu.market.trigger;

import com.yifulu.market.cases.shared.CaseErrorCodeBootstrap;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;
import java.util.Optional;

/**
 * HTTP 状态码映射与路由分类器（无框架纯 JDK）。
 */
public final class HttpStatusMapper {
    public static final int DEFAULT_MAX_BODY_BYTES = 262_144;
    public static final int RECONCILE_MAX_BODY_BYTES = 2 * 1024 * 1024;
    public static final int UPLOAD_MAX_BODY_BYTES = 8 * 1024 * 1024;

    static {
        CaseErrorCodeBootstrap.ensureRegistered();
        ErrorCodeRegistry.register(TransportErrorCode.values());
    }

    private HttpStatusMapper() {
    }

    public static boolean isUploadRoute(String method, String path) {
        return "POST".equalsIgnoreCase(method)
                && ("/api/commands/evidence.upload".equals(path) || "/api/evidence/upload".equals(path));
    }

    public static boolean isMultipartEvidenceUploadRoute(String method, String path) {
        return "POST".equalsIgnoreCase(method) && "/api/evidence/upload".equals(path);
    }

    public static boolean isReconcileRoute(String method, String path) {
        return "POST".equalsIgnoreCase(method) && "/api/commands/finance.reconcile".equals(path);
    }

    public static boolean isAuthRoute(String path) {
        return path != null && ("/api/auth".equals(path) || path.startsWith("/api/auth/"));
    }

    public static boolean isSupplierApiRoute(String path) {
        return path != null && ("/api/supplier-api".equals(path) || path.startsWith("/api/supplier-api/"));
    }

    public static int maxBodyBytes(String method, String path) {
        if (isUploadRoute(method, path)) {
            return UPLOAD_MAX_BODY_BYTES;
        }
        if (isReconcileRoute(method, path)) {
            return RECONCILE_MAX_BODY_BYTES;
        }
        return DEFAULT_MAX_BODY_BYTES;
    }

    public static boolean isCommandWriteRoute(String method, String path) {
        return "POST".equals(method) && path != null && (path.startsWith("/api/commands/")
                || "/api/evidence/upload".equals(path)
                || "/api/wechat/refund-abnormal-resolve".equals(path)
                || "/api/waybills/issue".equals(path));
    }

    public static long elapsedMillis(long startNanos) {
        return Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L);
    }

    public static int httpStatus(BusinessException failure) {
        if (failure == null) {
            return 422;
        }
        Optional<ErrorCode> registered = failure.errorCode();
        if (registered.isPresent()) {
            return categoryStatus(registered.get().category());
        }
        return httpStatus(failure.code());
    }

    public static int httpStatus(String errorCode) {
        if (errorCode == null || errorCode.isBlank()) {
            return 422;
        }
        Optional<ErrorCode> registered = ErrorCodeRegistry.find(errorCode);
        if (registered.isPresent()) {
            return categoryStatus(registered.get().category());
        }
        return businessStatus(errorCode);
    }

    static int businessStatus(String code) {
        if (code == null || code.isBlank()) {
            return 422;
        }
        Optional<ErrorCode> registered = ErrorCodeRegistry.find(code);
        if (registered.isPresent()) {
            ErrorCategory category = registered.get().category();
            if (category == ErrorCategory.BAD_REQUEST
                    || category == ErrorCategory.PAYLOAD_TOO_LARGE
                    || category == ErrorCategory.INTERNAL) {
                return 422;
            }
            return categoryStatus(category);
        }
        return 422;
    }

    private static int categoryStatus(ErrorCategory category) {
        return switch (category) {
            case BAD_REQUEST -> 400;
            case UNAUTHORIZED -> 401;
            case FORBIDDEN -> 403;
            case NOT_FOUND -> 404;
            case CONFLICT -> 409;
            case PAYLOAD_TOO_LARGE -> 413;
            case UNPROCESSABLE -> 422;
            case RATE_LIMITED -> 429;
            case SERVICE_UNAVAILABLE -> 503;
            case INTERNAL -> 500;
        };
    }
}
