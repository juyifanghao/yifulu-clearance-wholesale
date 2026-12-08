package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * RBAC（{@code role_definition} / {@code role_definition_permission} / {@code role_binding} /
 * {@code permission_revision}）与 {@code /api/me} 权限上下文受控原生 MyBatis Mapper。
 */
public interface RbacMapper {

    /** 新增角色定义主表记录。 */
    @Insert("""
            INSERT INTO role_definition (
                id, version, scope_type, scope_id, code, name, enabled, created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{scopeType}, #{scopeId}, #{code}, #{name}, #{enabled}, #{createdAt}, #{updatedAt}
            )
            """)
    int insertRoleDefinition(
            @Param("id") String id,
            @Param("version") long version,
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("code") String code,
            @Param("name") String name,
            @Param("enabled") boolean enabled,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 新增角色权限关联明细行。 */
    @Insert("""
            INSERT INTO role_definition_permission (role_id, permission_code)
            VALUES (#{roleId}, #{permissionCode})
            """)
    int insertRolePermission(
            @Param("roleId") String roleId,
            @Param("permissionCode") String permissionCode);

    /** 按角色 ID 清空旧权限明细（用于原子替换写入）：命中 PRIMARY (role_id, permission_code)。 */
    @Delete("""
            DELETE FROM role_definition_permission
            WHERE role_id = #{roleId}
            """)
    int deleteRolePermissions(@Param("roleId") String roleId);

    /** 显式乐观锁更新角色定义主表：WHERE id = #{id} AND version = #{expectedVersion}。 */
    @Update("""
            UPDATE role_definition
            SET version = version + 1,
                name = #{name},
                enabled = #{enabled},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateRoleDefinitionOptimistic(
            @Param("id") String id,
            @Param("name") String name,
            @Param("enabled") boolean enabled,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 按角色主键查询角色及其权限明细（LEFT JOIN 保证空权限集也能还原）：命中两表 PRIMARY。 */
    @Select("""
            SELECT rd.id,
                   rd.version,
                   rd.scope_type,
                   rd.scope_id,
                   rd.code,
                   rd.name,
                   rd.enabled,
                   rdp.permission_code
            FROM role_definition rd
            LEFT JOIN role_definition_permission rdp
                   ON rdp.role_id = rd.id
            WHERE rd.id = #{roleId}
            ORDER BY rdp.permission_code ASC
            """)
    List<RoleDefinitionFlatRow> selectRoleDefinitionById(@Param("roleId") String roleId);

    /** 按作用域查询角色定义及其权限明细：命中 uk_role_definition_scope_code 与 rdp PRIMARY。 */
    @Select("""
            SELECT rd.id,
                   rd.version,
                   rd.scope_type,
                   rd.scope_id,
                   rd.code,
                   rd.name,
                   rd.enabled,
                   rdp.permission_code
            FROM role_definition rd
            LEFT JOIN role_definition_permission rdp
                   ON rdp.role_id = rd.id
            WHERE rd.scope_type = #{scopeType}
              AND rd.scope_id = #{scopeId}
            ORDER BY rd.code ASC, rdp.permission_code ASC
            """)
    List<RoleDefinitionFlatRow> selectRoleDefinitionsByScope(
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId);

    /** 新增用户角色绑定。 */
    @Insert("""
            INSERT INTO role_binding (
                id, version, user_id, scope_type, scope_id, role_id, enabled, created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{userId}, #{scopeType}, #{scopeId}, #{roleId}, #{enabled}, #{createdAt}, #{updatedAt}
            )
            """)
    int insertRoleBinding(
            @Param("id") String id,
            @Param("version") long version,
            @Param("userId") String userId,
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("roleId") String roleId,
            @Param("enabled") boolean enabled,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 显式乐观锁更新角色绑定启停状态：WHERE id = #{id} AND version = #{expectedVersion}。 */
    @Update("""
            UPDATE role_binding
            SET version = version + 1,
                enabled = #{enabled},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateRoleBindingOptimistic(
            @Param("id") String id,
            @Param("enabled") boolean enabled,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 按绑定主键点查角色绑定：命中 PRIMARY。 */
    @Select("""
            SELECT id,
                   version,
                   user_id,
                   scope_type,
                   scope_id,
                   role_id,
                   enabled
            FROM role_binding
            WHERE id = #{bindingId}
            """)
    RoleBindingRow selectRoleBindingById(@Param("bindingId") String bindingId);

    /** 按用户 ID 查全部生效角色绑定：命中 ix_role_binding_user_enabled_scope。 */
    @Select("""
            SELECT id,
                   version,
                   user_id,
                   scope_type,
                   scope_id,
                   role_id,
                   enabled
            FROM role_binding
            WHERE user_id = #{userId}
              AND enabled = 1
            ORDER BY scope_type ASC, scope_id ASC, role_id ASC
            """)
    List<RoleBindingRow> selectActiveRoleBindingsByUser(@Param("userId") String userId);

    /** 按作用域查全部角色绑定：命中 ix_role_binding_scope_enabled。 */
    @Select("""
            SELECT id,
                   version,
                   user_id,
                   scope_type,
                   scope_id,
                   role_id,
                   enabled
            FROM role_binding
            WHERE scope_type = #{scopeType}
              AND scope_id = #{scopeId}
            ORDER BY enabled DESC, role_id ASC, id ASC
            """)
    List<RoleBindingRow> selectRoleBindingsByScope(
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId);

    /** 按修订键点查权限修订号：命中 PRIMARY。 */
    @Select("""
            SELECT id,
                   version,
                   scope_type,
                   scope_id,
                   revision,
                   updated_at
            FROM permission_revision
            WHERE id = #{id}
            """)
    PermissionRevisionRow selectPermissionRevisionById(@Param("id") String id);

    /** 原子递增作用域权限修订号（高并发无丢失更新）。 */
    @Insert("""
            INSERT INTO permission_revision (
                id, version, scope_type, scope_id, revision, updated_at
            ) VALUES (
                #{id}, 0, #{scopeType}, #{scopeId}, 1, #{updatedAt}
            )
            ON DUPLICATE KEY UPDATE
                revision = revision + 1,
                version = version + 1,
                updated_at = #{updatedAt}
            """)
    int upsertBumpPermissionRevision(
            @Param("id") String id,
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** /api/me SQL #1：按主键点查用户账号并顺带读取 PLATFORM 权限修订号。 */
    @Select("""
            SELECT ua.id,
                   ua.version,
                   ua.login_enc,
                   ua.enabled,
                   COALESCE(pr.revision, 0) AS platform_revision
            FROM user_account ua
            LEFT JOIN permission_revision pr
                   ON pr.id = #{platformRevisionId}
            WHERE ua.id = #{userId}
            """)
    AccessUserRow selectAccessUserWithPlatformRevision(
            @Param("userId") String userId,
            @Param("platformRevisionId") String platformRevisionId);

    /**
     * /api/me SQL #2：按用户 ID 走 ix_role_binding_user_enabled_scope 展开有效角色、权限码及关联商家摘要与修订号。
     * 强制校验 rb.enabled = 1 与 rd.enabled = 1 且作用域一致，彻底阻断停用角色与跨作用域权限泄漏。
     */
    @Select("""
            SELECT rb.scope_type,
                   rb.scope_id,
                   rb.role_id,
                   rd.code AS role_code,
                   rdp.permission_code,
                   m.owner_id AS merchant_owner_id,
                   m.legal_name_enc AS merchant_legal_name_enc,
                   m.state AS merchant_state,
                   m.seller_type AS merchant_seller_type,
                   COALESCE(pr.revision, 0) AS merchant_revision
            FROM role_binding rb
            INNER JOIN role_definition rd
                    ON rd.id = rb.role_id
                   AND rd.enabled = 1
                   AND rd.scope_type = rb.scope_type
                   AND rd.scope_id = rb.scope_id
            LEFT JOIN role_definition_permission rdp
                   ON rdp.role_id = rd.id
            LEFT JOIN merchant m
                   ON rb.scope_type = 'MERCHANT'
                  AND m.id = rb.scope_id
            LEFT JOIN permission_revision pr
                   ON rb.scope_type = 'MERCHANT'
                  AND pr.scope_type = 'MERCHANT'
                  AND pr.scope_id = rb.scope_id
            WHERE rb.user_id = #{userId}
              AND rb.enabled = 1
            ORDER BY rb.scope_type ASC, rb.scope_id ASC, rd.code ASC, rdp.permission_code ASC
            """)
    List<AccessBindingDetailRow> selectActiveAccessBindingsByUser(@Param("userId") String userId);

    /** /api/me SQL #3：按店主 ID 走 ix_merchant_owner_state 反查名下直属商家及其权限修订号。 */
    @Select("""
            SELECT m.id AS merchant_id,
                   m.legal_name_enc,
                   m.state AS merchant_state,
                   m.seller_type,
                   COALESCE(pr.revision, 0) AS merchant_revision
            FROM merchant m
            LEFT JOIN permission_revision pr
                   ON pr.scope_type = 'MERCHANT'
                  AND pr.scope_id = m.id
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
