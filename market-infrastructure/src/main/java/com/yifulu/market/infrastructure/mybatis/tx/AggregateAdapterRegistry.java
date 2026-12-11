package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/**
 * 基于 O(1) 哈希映射的子域聚合持久化适配器注册表。
 *
 * <p>启动构造时即强制校验全 27 个现役领域聚合的完整覆盖与唯一归属（重复注册或缺失注册立即 fail-fast）。
 */
public final class AggregateAdapterRegistry {
    private final Map<Class<? extends Aggregate>, SubdomainAggregateAdapter> adaptersByType;

    AggregateAdapterRegistry(List<? extends SubdomainAggregateAdapter> adapters) {
        Objects.requireNonNull(adapters, "adapters");
        var index = new HashMap<Class<? extends Aggregate>, SubdomainAggregateAdapter>(
                RelationalAggregateTable.values().length * 2);
        for (SubdomainAggregateAdapter adapter : adapters) {
            Objects.requireNonNull(adapter, "adapter");
            Set<Class<? extends Aggregate>> types = Objects.requireNonNull(
                    adapter.supportedTypes(), "adapter.supportedTypes()");
            if (types.isEmpty()) {
                throw new IllegalArgumentException(
                        "Adapter declares no supported aggregate types: " + adapter.getClass().getSimpleName());
            }
            for (Class<? extends Aggregate> type : types) {
                Objects.requireNonNull(type, "aggregateType");
                SubdomainAggregateAdapter previous = index.putIfAbsent(type, adapter);
                if (previous != null) {
                    throw new IllegalStateException("Duplicate aggregate adapter registration for "
                            + type.getSimpleName() + ": " + previous.getClass().getSimpleName()
                            + " vs " + adapter.getClass().getSimpleName());
                }
            }
        }
        var missing = new ArrayList<String>();
        for (RelationalAggregateTable table : RelationalAggregateTable.values()) {
            if (!index.containsKey(table.aggregateClass())) {
                missing.add(table.aggregateClass().getSimpleName());
            }
        }
        if (!missing.isEmpty()) {
            throw new IllegalStateException("Missing aggregate adapter registrations: " + String.join(", ", missing));
        }
        this.adaptersByType = Map.copyOf(index);
    }

    Set<Class<? extends Aggregate>> registeredTypes() {
        return adaptersByType.keySet();
    }

    SubdomainAggregateAdapter adapterFor(Class<? extends Aggregate> type) {
        Objects.requireNonNull(type, "type");
        SubdomainAggregateAdapter adapter = adaptersByType.get(type);
        if (adapter == null) {
            throw new IllegalArgumentException("No aggregate adapter registered for " + type.getName());
        }
        return adapter;
    }

    public <T extends Aggregate> Optional<T> find(SqlSession session, Class<T> type, String id) {
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        return adapterFor(type).find(session, type, id);
    }

    public <T extends Aggregate> Optional<T> findForUpdate(SqlSession session, Class<T> type, String id) {
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        return adapterFor(type).findForUpdate(session, type, id);
    }

    public <T extends Aggregate> Map<String, T> findAllByIds(
            SqlSession session, Class<T> type, Collection<String> ids) {
        return adapterFor(type).findAllByIds(session, type, ids);
    }

    public void save(SqlSession session, Aggregate aggregate, long expectedVersion) {
        Objects.requireNonNull(aggregate, "aggregate");
        BusinessException.require(
                expectedVersion == -1L ? aggregate.version() == 0L : aggregate.version() > expectedVersion,
                PersistenceErrorCode.INVALID_AGGREGATE_VERSION);
        adapterFor(aggregate.getClass()).save(session, aggregate, expectedVersion);
    }
}
