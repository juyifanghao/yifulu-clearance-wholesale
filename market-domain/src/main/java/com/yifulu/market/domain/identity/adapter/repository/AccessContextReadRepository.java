package com.yifulu.market.domain.identity.adapter.repository;

import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.shared.ReadRepository;
import java.util.Optional;

/** 面向 {@code /api/me} 授权快照的关系型索引直查扩展仓储契约（不向 {@code domain.shared} 反向引入身份子域依赖）。 */
public interface AccessContextReadRepository extends ReadRepository {
    /** 按用户 ID 索引直查完整权限上下文（不支持时返回 empty 回退扫描）。 */
    Optional<AccessContext> findAccessContext(String userId);
}
