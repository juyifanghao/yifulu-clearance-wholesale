package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 用户静态角色绑定表（{@code user_role}）与 {@code /api/me} 权限上下文受控原生 MyBatis Mapper。
 */
public interface UserRoleMapper {

    /** 幂等授予静态角色（命中复合主键则忽略）。 */
    @Insert("""
            INSERT IGNORE INTO user_role (
                user_id, scope_type, scope_id, role_code, created_at
            ) VALUES (
                #{userId}, #{scopeType}, #{scopeId}, #{roleCode}, #{createdAt}
            )
            """)
    int insertIgnore(
            @Param("userId") String userId,
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("roleCode") String roleCode,
            @Param("createdAt") LocalDateTime createdAt);

    /** 精确撤销单条角色绑定：命中 PRIMARY (user_id, scope_type, scope_id, role_code)。 */
    @Delete("""
            DELETE FROM user_role
            WHERE user_id = #{userId}
              AND scope_type = #{scopeType}
              AND scope_id = #{scopeId}
              AND role_code = #{roleCode}
            """)
    int deleteOne(
            @Param("userId") String userId,
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("roleCode") String roleCode);

    /** 清空指定用户全部角色绑定：命中 PRIMARY 前缀 (user_id)。 */
    @Delete("""
            DELETE FROM user_role
            WHERE user_id = #{userId}
            """)
    int deleteAllByUser(@Param("userId") String userId);

    /** 查询指定用户全部角色绑定：命中 PRIMARY 前缀 (user_id)。 */
    @Select("""
            SELECT user_id,
                   scope_type,
                   scope_id,
                   role_code,
                   created_at
            FROM user_role
            WHERE user_id = #{userId}
            ORDER BY scope_type ASC, scope_id ASC, role_code ASC
            """)
    List<UserRoleRow> selectByUser(@Param("userId") String userId);

    /** 查询指定用户在单个作用域下的角色绑定：命中 PRIMARY 前缀 (user_id, scope_type, scope_id)。 */
    @Select("""
            SELECT user_id,
                   scope_type,
                   scope_id,
                   role_code,
                   created_at
            FROM user_role
            WHERE user_id = #{userId}
              AND scope_type = #{scopeType}
              AND scope_id = #{scopeId}
            ORDER BY role_code ASC
            """)
    List<UserRoleRow> selectByUserAndScope(
            @Param("userId") String userId,
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId);

    /** 查询单个作用域下的全部成员角色绑定：命中 ix_user_role_scope (scope_type, scope_id, role_code, user_id)。 */
    @Select("""
            SELECT user_id,
                   scope_type,
                   scope_id,
                   role_code,
                   created_at
            FROM user_role
            WHERE scope_type = #{scopeType}
              AND scope_id = #{scopeId}
            ORDER BY role_code ASC, user_id ASC
            """)
    List<UserRoleRow> selectByScope(
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId);

    /** 查询单个作用域下持有指定角色的全部用户 ID：命中 ix_user_role_scope。 */
    @Select("""
            SELECT user_id
            FROM user_role
            WHERE scope_type = #{scopeType}
              AND scope_id = #{scopeId}
              AND role_code = #{roleCode}
            ORDER BY user_id ASC
            """)
    List<String> selectUserIdsByRole(
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("roleCode") String roleCode);

    /** 排他锁定并查询持有指定角色的全部用户 ID（末位管理员并发保底）：命中 ix_user_role_scope。 */
    @Select("""
            SELECT user_id
            FROM user_role
            WHERE scope_type = #{scopeType}
              AND scope_id = #{scopeId}
              AND role_code = #{roleCode}
            ORDER BY user_id ASC
            FOR UPDATE
            """)
    List<String> selectUserIdsByRoleForUpdate(
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("roleCode") String roleCode);

    /** /api/me SQL #1：按主键点查用户账号（明文 login）。 */
    @Select("""
            SELECT id,
                   version,
                   login,
                   enabled
            FROM user_account
            WHERE id = #{userId}
            """)
    AccessUserRow selectAccessUser(@Param("userId") String userId);

    /** /api/me SQL #2：按用户 ID 走 user_role PRIMARY 关联商家摘要（零 role_definition / permission_revision JOIN）。 */
    @Select("""
            SELECT ur.scope_type,
                   ur.scope_id,
                   ur.role_code,
                   m.owner_id AS merchant_owner_id,
                   m.legal_name AS merchant_legal_name,
                   m.state AS merchant_state,
                   m.seller_type AS merchant_seller_type
            FROM user_role ur
            LEFT JOIN merchant m
                   ON ur.scope_type = 'MERCHANT'
                  AND m.id = ur.scope_id
            WHERE ur.user_id = #{userId}
            ORDER BY ur.scope_type ASC, ur.scope_id ASC, ur.role_code ASC
            """)
    List<AccessBindingDetailRow> selectAccessRolesByUser(@Param("userId") String userId);

    /** /api/me SQL #3：按店主 ID 走 ix_merchant_owner_state 反查名下直属商家（明文 legal_name）。 */
    @Select("""
            SELECT m.id AS merchant_id,
                   m.legal_name,
                   m.state AS merchant_state,
                   m.seller_type
            FROM merchant m
            WHERE m.owner_id = #{userId}
            ORDER BY m.id ASC
            """)
    List<OwnedMerchantAccessRow> selectOwnedMerchantsByUser(@Param("userId") String userId);

    /** /api/me SQL #4：按用户 ID 走 ix_supplier_member_user 反查启用中（ACTIVE）的供应商归属。 */
    @Select("""
            SELECT sup.id AS supplier_id,
                   sup.merchant_id,
                   sup.name AS supplier_name,
                   sup.state
            FROM supplier_member sm
            INNER JOIN supplier sup
                    ON sup.id = sm.supplier_id
            WHERE sm.user_id = #{userId}
              AND sup.state = 'ACTIVE'
            ORDER BY sm.supplier_id ASC
            """)
    List<ActiveSupplierAccessRow> selectActiveSuppliersByUser(@Param("userId") String userId);
}
