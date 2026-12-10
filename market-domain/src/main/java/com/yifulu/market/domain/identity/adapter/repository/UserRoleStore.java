package com.yifulu.market.domain.identity.adapter.repository;

import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.model.valobj.UserRole;
import java.util.List;
import java.util.Optional;

/**
 * 用户静态角色绑定表（{@code user_role}）强类型持久化端口（纯 JDK 零框架依赖）。
 *
 * <p>无乐观锁与动态角色定义表：授权即幂等 {@code INSERT IGNORE}，撤权即精确 {@code DELETE}，
 * {@code /api/me} 权限上下文固定 ≤ 4 条索引 SQL 组装完成。
 */
public interface UserRoleStore {

    /** 幂等授予角色（已存在则忽略），实际新增返回 {@code true}。 */
    boolean grant(String userId, RoleScopeType scopeType, String scopeId, String roleCode);

    /** 撤销指定作用域下的指定角色，实际删除返回 {@code true}。 */
    boolean revoke(String userId, RoleScopeType scopeType, String scopeId, String roleCode);

    /** 清空指定用户全部角色绑定（注销清理路径），返回实际删除条数。 */
    int revokeAllByUser(String userId);

    /** 查询指定用户在全作用域下的全部有效角色绑定（命中 PRIMARY (user_id, ...)）。 */
    List<UserRole> findByUser(String userId);

    /** 查询指定用户在单个作用域下的全部有效角色绑定（命中 PRIMARY (user_id, scope_type, scope_id, ...)）。 */
    List<UserRole> findByUserAndScope(String userId, RoleScopeType scopeType, String scopeId);

    /** 查询单个作用域下的全部有效角色绑定（命中 ix_user_role_scope）。 */
    List<UserRole> findByScope(RoleScopeType scopeType, String scopeId);

    /** 查询某作用域下持有指定角色的全部用户 ID（命中 ix_user_role_scope）。 */
    List<String> findUserIdsByRole(RoleScopeType scopeType, String scopeId, String roleCode);

    /** 排他锁定并查询某作用域下持有指定角色的全部用户 ID（用于末位管理员并发保底）。 */
    List<String> findUserIdsByRoleForUpdate(RoleScopeType scopeType, String scopeId, String roleCode);

    /**
     * 关系型高速下推：固定 ≤ 4 条索引 SQL 聚合 {@code /api/me} 权限上下文。
     * 纯内存实现返回 {@link Optional#empty()} 由 {@code AccessPolicy} 常规聚合装配。
     */
    default Optional<RelationalAccessContext> loadAccessContext(String userId) {
        return Optional.empty();
    }
}
