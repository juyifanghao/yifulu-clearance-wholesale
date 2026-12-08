package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * {@code user_account} 表受控原生 MyBatis Mapper。
 *
 * <p>所有点查与分页均显式命中主键、盲索引唯一键或状态排序复合索引，接受 {@code MyBatisExplainGate} 校验。
 */
public interface UserAccountMapper {

    /** 按用户主键点查：命中 PRIMARY。 */
    @Select("""
            SELECT id,
                   version,
                   login_enc,
                   password_hash,
                   open_id_enc,
                   enabled
            FROM user_account
            WHERE id = #{id}
            """)
    UserAccountRow selectById(@Param("id") String id);

    /** 按登录名归一化盲索引点查：命中 uk_user_account_login_bidx。 */
    @Select("""
            SELECT id,
                   version,
                   login_enc,
                   password_hash,
                   open_id_enc,
                   enabled
            FROM user_account
            WHERE login_bidx = #{loginBidx}
            """)
    UserAccountRow selectByLoginBlindIndex(@Param("loginBidx") String loginBidx);

    /** 按微信 OpenID 归一化盲索引点查：命中 uk_user_account_open_id_bidx。 */
    @Select("""
            SELECT id,
                   version,
                   login_enc,
                   password_hash,
                   open_id_enc,
                   enabled
            FROM user_account
            WHERE open_id_bidx = #{openIdBidx}
            """)
    UserAccountRow selectByOpenIdBlindIndex(@Param("openIdBidx") String openIdBidx);

    /** 按启停状态分页查询后台账号列表：强制走 ix_user_account_enabled_updated 避免高占比启用态退化为全表扫描+filesort。 */
    @Select("""
            SELECT id,
                   version,
                   login_enc,
                   password_hash,
                   open_id_enc,
                   enabled
            FROM user_account FORCE INDEX (ix_user_account_enabled_updated)
            WHERE enabled = #{enabled}
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit} OFFSET #{offset}
            """)
    List<UserAccountRow> selectByEnabledPage(
            @Param("enabled") boolean enabled,
            @Param("limit") int limit,
            @Param("offset") int offset);

    /** 新增用户账号记录。 */
    @Insert("""
            INSERT INTO user_account (
                id, version, login_enc, login_bidx, password_hash,
                open_id_enc, open_id_bidx, enabled, created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{loginEnc}, #{loginBidx}, #{passwordHash},
                #{openIdEnc}, #{openIdBidx}, #{enabled}, #{createdAt}, #{updatedAt}
            )
            """)
    int insert(
            @Param("id") String id,
            @Param("version") long version,
            @Param("loginEnc") String loginEnc,
            @Param("loginBidx") String loginBidx,
            @Param("passwordHash") String passwordHash,
            @Param("openIdEnc") String openIdEnc,
            @Param("openIdBidx") String openIdBidx,
            @Param("enabled") boolean enabled,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 显式乐观锁更新用户账号：WHERE id = #{id} AND version = #{expectedVersion}。 */
    @Update("""
            UPDATE user_account
            SET version = version + 1,
                login_enc = #{loginEnc},
                login_bidx = #{loginBidx},
                password_hash = #{passwordHash},
                open_id_enc = #{openIdEnc},
                open_id_bidx = #{openIdBidx},
                enabled = #{enabled},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateOptimistic(
            @Param("id") String id,
            @Param("loginEnc") String loginEnc,
            @Param("loginBidx") String loginBidx,
            @Param("passwordHash") String passwordHash,
            @Param("openIdEnc") String openIdEnc,
            @Param("openIdBidx") String openIdBidx,
            @Param("enabled") boolean enabled,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);
}
