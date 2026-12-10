package com.yifulu.market.domain.shared;

import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;

/**
 * 基础设施强类型 Store 提供者契约（纯 JDK 零框架依赖）。
 *
 * <p>生产 Spring 容器优先直接注入独立 {@code @Bean}；无 Spring 独立装配与内存单测通过该接口
 * 获取与当前 {@link UnitOfWork} 共享同一事务边界的 6 个强类型基础设施 Store。
 */
public interface InfraStoreProvider {

    AuditLogStore auditLogStore();

    InboxStore inboxStore();

    EvidenceStore evidenceStore();

    ReviewRecordStore reviewRecordStore();

    UserSessionStore userSessionStore();

    UserRoleStore userRoleStore();
}
