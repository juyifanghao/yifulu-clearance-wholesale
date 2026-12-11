package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.domain.shared.Aggregate;
import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/**
 * 子域聚合持久化适配器内部 SPI。
 *
 * <p>每个子域适配器仅持有自身限界上下文的 MyBatis 仓储与映射器，负责该子域内聚合的按主键读取、
 * 行锁读取、批量水合与乐观锁保存，确保子域间零跨界仓储依赖。
 */
public interface SubdomainAggregateAdapter {
    /** 本适配器所负责的领域聚合类型集合（不可变、非空）。 */
    Set<Class<? extends Aggregate>> supportedTypes();

    /** 按主键读取领域聚合。 */
    <T extends Aggregate> Optional<T> find(SqlSession session, Class<T> type, String id);

    /**
     * 按主键加排他行锁（{@code SELECT ... FOR UPDATE}）并读取领域聚合。
     *
     * <p>默认实现通过 {@link AggregateCursorQueryMapper#lockRowById} 对主表主键加锁后再回读；
     * 具备原生 {@code findByIdForUpdate} 语义的子域仓储可覆盖该方法直走原生行锁查询。
     */
    default <T extends Aggregate> Optional<T> findForUpdate(SqlSession session, Class<T> type, String id) {
        if (!supportedTypes().contains(type)) {
            throw new IllegalArgumentException("Unsupported aggregate type: " + type.getName());
        }
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        String lockedKey = session.getMapper(AggregateCursorQueryMapper.class).lockRowById(table, id);
        if (lockedKey == null) {
            return Optional.empty();
        }
        return find(session, type, id);
    }

    /** 按主键集合分片批量水合领域聚合（严格保序且空集合 0 SQL）。 */
    <T extends Aggregate> Map<String, T> findAllByIds(SqlSession session, Class<T> type, Collection<String> ids);

    /** 按乐观锁语义持久化领域聚合（{@code expectedVersion == -1L} 表示新建插入）。 */
    void save(SqlSession session, Aggregate aggregate, long expectedVersion);
}
