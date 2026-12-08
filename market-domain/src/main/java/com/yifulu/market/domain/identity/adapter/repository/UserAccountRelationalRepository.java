package com.yifulu.market.domain.identity.adapter.repository;

import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import java.util.List;
import java.util.Optional;

/**
 * 用户账号（{@link UserAccount}）规范化关系型仓储契约。
 *
 * <p>登录名与微信 OpenID 的精确检索由底层基础设施通过盲索引列执行，禁止全表解密扫描；
 * 所有变更均通过显式乐观锁版本号防御并发覆盖。
 */
public interface UserAccountRelationalRepository {

    /** 按用户主键精确查询。 */
    Optional<UserAccount> findById(String userId);

    /** 按登录名（经归一化盲索引）精确查询。 */
    Optional<UserAccount> findByLogin(String login);

    /** 按微信 OpenID（经归一化盲索引）精确查询。 */
    Optional<UserAccount> findByWechatOpenId(String openId);

    /** 按账号启停状态分页查询（仅读索引并按需解密当前页）。 */
    List<UserAccount> findByState(AccountLifecycleState state, int limit, int offset);

    /** 新增用户账号；登录名或 OpenID 唯一冲突时抛出受控领域异常。 */
    UserAccount insert(UserAccount account);

    /** 基于显式乐观锁版本号更新账号；版本冲突抛出 {@code VERSION_CONFLICT}。 */
    UserAccount updateWithOptimisticLock(UserAccount account, long expectedVersion);
}
