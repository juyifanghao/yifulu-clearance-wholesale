package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import java.util.List;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 凭证、审核快照、对账报告、幂等回执、Outbox/Inbox、审计日志与调度租约关系型 MyBatis 装配入口。
 *
 * <p>强制经由 {@link MyBatisConfigurationGuard#buildGuardedSessionFactory(DataSource, java.util.Collection)}
 * 并校验二级缓存关闭、下划线驼峰映射及零黑名单隐式插件约束。
 */
public final class OperationsMyBatisMappers {
    private static final List<Class<?>> ALL_MAPPERS = List.of(
            EvidenceMapper.class,
            ReviewRecordMapper.class,
            ReconciliationMapper.class,
            CommandReceiptMapper.class,
            OutboxEventMapper.class,
            InboxEntryMapper.class,
            AuditLogMapper.class,
            SchedulerLeaseMapper.class);

    private OperationsMyBatisMappers() {
    }

    /** 返回本业务域全部受控 MyBatis Mapper 接口列表。 */
    public static List<Class<?>> allMappers() {
        return ALL_MAPPERS;
    }

    /** 构建并通过 {@link MyBatisConfigurationGuard#verify(SqlSessionFactory)} 校验的会话工厂。 */
    public static SqlSessionFactory buildGuardedSessionFactory(DataSource dataSource) {
        SqlSessionFactory factory = MyBatisConfigurationGuard.buildGuardedSessionFactory(dataSource, ALL_MAPPERS);
        MyBatisConfigurationGuard.verify(factory);
        return factory;
    }
}
