package com.yifulu.market.domain.identity.adapter.repository;

import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * RBAC 角色定义、角色绑定、作用域权限修订号与 {@code /api/me} 权限上下文关系型仓储契约。
 */
public interface RbacRelationalRepository {

    /** 新增角色定义及其权限明细子表记录（单事务原子写入）。 */
    RoleDefinition insertRoleDefinition(RoleDefinition role);

    /** 基于乐观锁更新角色定义并原子替换其权限明细集合；版本冲突抛出 {@code VERSION_CONFLICT}。 */
    RoleDefinition updateRoleDefinitionWithOptimisticLock(RoleDefinition role, long expectedVersion);

    /** 按角色主键查询角色定义及其权限码集合（空权限集同样准确还原）。 */
    Optional<RoleDefinition> findRoleDefinitionById(String roleId);

    /** 按作用域查询该平台或商家下的全部角色定义及其权限码集合。 */
    List<RoleDefinition> findRoleDefinitionsByScope(RoleScopeType scopeType, String scopeId);

    /** 新增用户角色绑定；重复绑定抛出受控冲突错误码。 */
    RoleBinding insertRoleBinding(RoleBinding binding);

    /** 基于乐观锁更新用户角色绑定启停状态；版本冲突抛出 {@code VERSION_CONFLICT}。 */
    RoleBinding updateRoleBindingWithOptimisticLock(RoleBinding binding, long expectedVersion);

    /** 按绑定主键查询角色绑定。 */
    Optional<RoleBinding> findRoleBindingById(String bindingId);

    /** 按用户 ID 查出该用户当前全部生效（{@code enabled = true}）的角色绑定。 */
    List<RoleBinding> findActiveRoleBindingsByUser(String userId);

    /** 按作用域查询该平台或商家下的全部角色绑定。 */
    List<RoleBinding> findRoleBindingsByScope(RoleScopeType scopeType, String scopeId);

    /** 查询指定作用域当前的权限修订号；尚未初始化时返回 {@code 0}。 */
    long findCurrentRevision(RoleScopeType scopeType, String scopeId);

    /** 按作用域查询完整的权限修订号聚合记录。 */
    Optional<PermissionRevision> findPermissionRevision(RoleScopeType scopeType, String scopeId);

    /**
     * 原子递增指定作用域的权限修订号（不存在时初始化为 1，存在时 {@code revision + 1, version + 1}）。
     *
     * <p>保证高并发下修订号严格单调递增、零丢失增量。
     */
    PermissionRevision bumpRevision(RoleScopeType scopeType, String scopeId, Instant updatedAt);

    /**
     * 面向 {@code /api/me} 的高性能权限上下文加载契约（固定 ≤ 4 条索引 SQL，与全库商家/供应商规模无关）。
     */
    Optional<RelationalAccessContext> loadAccessContext(String userId);
}
