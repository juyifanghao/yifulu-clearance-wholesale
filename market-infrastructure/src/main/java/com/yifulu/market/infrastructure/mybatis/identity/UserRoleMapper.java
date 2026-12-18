package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/**
 * 用户静态角色绑定表（{@code user_role}）与 {@code /api/me} 权限上下文受控原生 MyBatis Mapper。
 */
public interface UserRoleMapper {

    /** 幂等授予静态角色（命中复合主键则忽略）。 */
    int insertIgnore(
            @Param("userId") String userId,
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("roleCode") String roleCode,
            @Param("createdAt") LocalDateTime createdAt);

    /** 精确撤销单条角色绑定：命中 PRIMARY (user_id, scope_type, scope_id, role_code)。 */
    int deleteOne(
            @Param("userId") String userId,
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("roleCode") String roleCode);

    /** 清空指定用户全部角色绑定：命中 PRIMARY 前缀 (user_id)。 */
    int deleteAllByUser(@Param("userId") String userId);

    /** 查询指定用户全部角色绑定：命中 PRIMARY 前缀 (user_id)。 */
    List<UserRoleRow> selectByUser(@Param("userId") String userId);

    /** 查询指定用户在单个作用域下的角色绑定：命中 PRIMARY 前缀 (user_id, scope_type, scope_id)。 */
    List<UserRoleRow> selectByUserAndScope(
            @Param("userId") String userId,
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId);

    /** 查询单个作用域下的全部成员角色绑定：命中 ix_user_role_scope (scope_type, scope_id, role_code, user_id)。 */
    List<UserRoleRow> selectByScope(
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId);

    /** 查询单个作用域下持有指定角色的全部用户 ID：命中 ix_user_role_scope。 */
    List<String> selectUserIdsByRole(
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("roleCode") String roleCode);

    /** 排他锁定并查询持有指定角色的全部用户 ID（末位管理员并发保底）：命中 ix_user_role_scope。 */
    List<String> selectUserIdsByRoleForUpdate(
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("roleCode") String roleCode);

    /** /api/me SQL #1：按主键点查用户账号（明文 login）。 */
    AccessUserRow selectAccessUser(@Param("userId") String userId);

    /** /api/me SQL #2：按用户 ID 走 user_role PRIMARY 关联商家摘要（零 role_definition / permission_revision JOIN）。 */
    List<AccessBindingDetailRow> selectAccessRolesByUser(@Param("userId") String userId);

    /** /api/me SQL #3：按店主 ID 走 ix_merchant_owner_state 反查名下直属商家（明文 legal_name）。 */
    List<OwnedMerchantAccessRow> selectOwnedMerchantsByUser(@Param("userId") String userId);

    /** /api/me SQL #4：按用户 ID 走 ix_supplier_member_user 反查启用中（ACTIVE）的供应商归属。 */
    List<ActiveSupplierAccessRow> selectActiveSuppliersByUser(@Param("userId") String userId);
}
