package com.yifulu.market.infrastructure.mybatis.payment;

import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import java.util.List;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 资金域（支付单、对公水单、退款单与通用唯一占位）受控原生 MyBatis 装配入口。
 *
 * <p>强制通过 {@link MyBatisConfigurationGuard#buildGuardedSessionFactory(DataSource, java.util.Collection)}
 * 校验二级缓存关闭、下划线转驼峰映射及零黑名单隐式插件约束。
 */
public final class PaymentMyBatisMappers {
    private static final List<Class<?>> ALL_MAPPERS = List.of(
            PaymentOrderMapper.class,
            PaymentVoucherMapper.class,
            RefundOrderMapper.class,
            UniqueClaimMapper.class);

    private PaymentMyBatisMappers() {
    }

    /** 返回资金域与通用唯一占位全部受控 MyBatis Mapper 接口列表。 */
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
