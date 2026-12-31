package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/**
 * {@code user_account} 表受控原生 MyBatis Mapper。
 *
 * <p>所有点查与分页均显式命中主键、原生唯一键（{@code uk_user_account_login} / {@code uk_user_account_open_id}）
 * 或状态排序复合索引，接受 {@code MyBatisExplainGate} 校验。
 */
public interface UserAccountMapper {

    /** 按用户主键点查：命中 PRIMARY。 */
    UserAccountRow selectById(@Param("id") String id);

    /** 按用户主键悲观行锁查询：命中 PRIMARY。 */
    UserAccountRow selectByIdForUpdate(@Param("id") String id);

    /** 按规范化登录名点查：命中 uk_user_account_login。 */
    UserAccountRow selectByLogin(@Param("login") String login);

    /** 按规范化登录名点查用户主键：覆盖命中 uk_user_account_login。 */
    String selectIdByLogin(@Param("login") String login);

    /** 按微信 OpenID 点查：命中 uk_user_account_open_id。 */
    UserAccountRow selectByOpenId(@Param("openId") String openId);

    /** 按微信 OpenID 点查用户主键：覆盖命中 uk_user_account_open_id。 */
    String selectIdByOpenId(@Param("openId") String openId);

    /** 按绑定手机号盲索引点查用户主键：覆盖命中 uk_user_account_phone_bidx。 */
    String selectIdByPhoneBidx(@Param("phoneBidx") String phoneBidx);

    /** 按启停状态分页查询后台账号列表：强制走 ix_user_account_enabled_updated 避免高占比启用态退化为全表扫描+filesort。 */
    List<UserAccountRow> selectByEnabledPage(
            @Param("enabled") boolean enabled,
            @Param("limit") int limit,
            @Param("offset") int offset);

    /** 新增用户账号记录。 */
    int insert(
            @Param("id") String id,
            @Param("version") long version,
            @Param("login") String login,
            @Param("passwordHash") String passwordHash,
            @Param("openId") String openId,
            @Param("phoneEnc") String phoneEnc,
            @Param("phoneBidx") String phoneBidx,
            @Param("enabled") boolean enabled,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 显式乐观锁更新用户账号：WHERE id = #{id} AND version = #{expectedVersion}。 */
    int updateOptimistic(
            @Param("id") String id,
            @Param("login") String login,
            @Param("passwordHash") String passwordHash,
            @Param("openId") String openId,
            @Param("phoneEnc") String phoneEnc,
            @Param("phoneBidx") String phoneBidx,
            @Param("enabled") boolean enabled,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);
}
