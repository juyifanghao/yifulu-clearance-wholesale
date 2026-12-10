package com.yifulu.market.infrastructure.mybatis.payment;

import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import java.util.List;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 资金域（支付单、对公水单、退款单）受控原生 MyBatis 装配入口。
 */
public final class PaymentMyBatisMappers {
    private static final List<Class<?>> ALL_MAPPERS = List.of(
            PaymentOrderMapper.class,
            PaymentVoucherMapper.class,
            RefundOrderMapper.class);

    private PaymentMyBatisMappers() {
    }

    /** 返回资金域全部受控 MyBatis Mapper 接口列表。 */
    public static List<Class<?>> allMappers() {
        return ALL_MAPPERS;
    }

    /** 构建并通过 {@link MyBatisConfigurationGuard#verify(SqlSessionFactory)} 校验的 Spring 托管会话工厂。 */
    public static SqlSessionFactory buildGuardedSessionFactory(DataSource dataSource) {
        return MyBatisConfigurationGuard.buildSpringSessionFactory(dataSource, ALL_MAPPERS);
    }
}
