package com.yifulu.market.cases.shared;

import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.trade.adapter.repository.BuyerAddressStore;
import com.yifulu.market.domain.trade.adapter.repository.BuyerFavoriteStore;
import java.util.function.Function;

/** 写用例与后台任务运行期能力：在只读能力基础上额外提供 ID 生成、写事务工作单元与 A1 基础设施强类型 Store。 */
public interface CaseRuntime extends ReadOnlyCaseRuntime {
    String id(String prefix);

    UnitOfWork uow();

    default AuditLogStore auditLogStore() {
        return requireStoreProvider().auditLogStore();
    }

    default InboxStore inboxStore() {
        return requireStoreProvider().inboxStore();
    }

    default EvidenceStore evidenceStore() {
        return requireStoreProvider().evidenceStore();
    }

    default ReviewRecordStore reviewRecordStore() {
        return requireStoreProvider().reviewRecordStore();
    }

    default UserSessionStore userSessionStore() {
        return requireStoreProvider().userSessionStore();
    }

    default UserRoleStore userRoleStore() {
        return requireStoreProvider().userRoleStore();
    }

    default BuyerAddressStore buyerAddressStore() {
        return requireStoreProvider().buyerAddressStore();
    }

    default BuyerFavoriteStore buyerFavoriteStore() {
        return requireStoreProvider().buyerFavoriteStore();
    }

    private InfraStoreProvider requireStoreProvider() {
        if (uow() instanceof InfraStoreProvider provider) {
            return provider;
        }
        throw new IllegalStateException("UnitOfWork 未实现 InfraStoreProvider，请显式注入 A1 基础设施 Store");
    }

    @Override
    default <T> T readOnly(Function<ReadRepository, T> work) {
        return uow().readOnly(work);
    }
}
