package com.yifulu.market.infrastructure.mybatis.identity;

import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.types.ErrorCode;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Locale;
import java.util.Objects;

/**
 * 身份与 RBAC 关系型 MyBatis 仓储公共辅助工具。
 *
 * <p>集中维护表名/列名 AAD 常量、UTC 毫秒时间转换、受控数据库约束冲突翻译与可重试锁冲突识别，
 * 确保底层 {@code SQLIntegrityConstraintViolationException} 与原始数据库诊断永不向外泄漏。
 */
public final class IdentityMyBatisSupport {
    static final String TABLE_USER_ACCOUNT = "user_account";
    static final String COL_LOGIN_ENC = "login_enc";
    static final String COL_OPEN_ID_ENC = "open_id_enc";
    static final String TABLE_MERCHANT = "merchant";
    static final String COL_LEGAL_NAME_ENC = "legal_name_enc";

    private static final int MYSQL_ERR_DEADLOCK = 1213;
    private static final int MYSQL_ERR_LOCK_WAIT_TIMEOUT = 1205;

    private IdentityMyBatisSupport() {
    }

    /** 返回身份与 RBAC 业务域全部 MyBatis Mapper 接口清单，供启动装配与 EXPLAIN 门禁统一注册。 */
    public static List<Class<?>> mapperClasses() {
        return List.of(UserAccountMapper.class, UserSessionMapper.class, RbacMapper.class);
    }

    /** 将 UTC {@link Instant} 截断至毫秒精度并转为写入 MySQL {@code DATETIME(3)} 的 {@link LocalDateTime}。 */
    static LocalDateTime toUtcDateTime(Instant instant) {
        Objects.requireNonNull(instant, "instant");
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    /** 将 MySQL {@code DATETIME(3)} 读出的 UTC {@link LocalDateTime} 还原为 {@link Instant}。 */
    static Instant fromUtcDateTime(LocalDateTime dateTime) {
        Objects.requireNonNull(dateTime, "dateTime");
        return dateTime.toInstant(ZoneOffset.UTC);
    }

    /**
     * 将 MyBatis / JDBC 异常转换为受控领域或重试异常，严禁向外泄漏原始
     * {@code SQLIntegrityConstraintViolationException} 及敏感键值。
     */
    static RuntimeException translatePersistenceError(RuntimeException failure) {
        SQLException sqlException = findSqlException(failure);
        if (sqlException == null) {
            return failure;
        }
        if (isRetryableLockConflict(sqlException)) {
            return new DatabaseRetryableConflict(sqlException);
        }
        if (isIntegrityViolation(sqlException)) {
            return new BusinessException(resolveConstraintErrorCode(sqlException));
        }
        return new IllegalStateException(
                "身份与 RBAC 数据库操作失败，SQLState=" + sqlException.getSQLState(),
                new SQLException("Database operation failed", sqlException.getSQLState(), sqlException.getErrorCode()));
    }

    /** 判断给定异常链中是否包含 MySQL 可重试死锁（1213）或锁等待超时（1205）。 */
    static boolean isRetryableLockConflict(Throwable failure) {
        SQLException sqlException = findSqlException(failure);
        return sqlException != null
                && (sqlException.getErrorCode() == MYSQL_ERR_DEADLOCK
                        || sqlException.getErrorCode() == MYSQL_ERR_LOCK_WAIT_TIMEOUT);
    }

    private static SQLException findSqlException(Throwable failure) {
        Throwable cursor = failure;
        while (cursor != null) {
            if (cursor instanceof SQLException sqlException) {
                return sqlException;
            }
            cursor = cursor.getCause();
        }
        return null;
    }

    private static boolean isIntegrityViolation(SQLException sqlException) {
        String state = sqlException.getSQLState();
        return state != null && state.startsWith("23");
    }

    private static ErrorCode resolveConstraintErrorCode(SQLException sqlException) {
        String raw = sqlException.getMessage();
        String message = raw == null ? "" : raw.toLowerCase(Locale.ROOT);
        if (message.contains("uk_user_account_login_bidx")) {
            return IdentityErrorCode.LOGIN_ALREADY_EXISTS;
        }
        if (message.contains("uk_user_account_open_id_bidx")) {
            return CommonErrorCode.UNIQUE_CLAIM_CONFLICT;
        }
        if (message.contains("uk_role_definition_scope_code")) {
            return IdentityErrorCode.ROLE_CODE_CONFLICT;
        }
        if (message.contains("uk_role_binding_user_scope_role")) {
            return CommonErrorCode.UNIQUE_CLAIM_CONFLICT;
        }
        return CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT;
    }
}
