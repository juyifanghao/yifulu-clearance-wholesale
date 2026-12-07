package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import java.util.List;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 履约、售后与电子发票关系型 MyBatis 装配入口。
 *
 * <p>强制经由 {@link MyBatisConfigurationGuard#buildGuardedSessionFactory(DataSource, java.util.Collection)}
 * 校验二级缓存关闭、下划线驼峰映射及零黑名单隐式插件约束。
 */
public final class FulfillmentMyBatisMappers {
    private static final List<Class<?>> ALL_MAPPERS = List.of(
            FulfillmentDispatchMapper.class,
            ShipmentMapper.class,
            WechatShippingSyncMapper.class,
            AfterSalesCaseMapper.class,
            InvoiceProfileMapper.class,
            InvoiceRequestMapper.class);

    private FulfillmentMyBatisMappers() {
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
