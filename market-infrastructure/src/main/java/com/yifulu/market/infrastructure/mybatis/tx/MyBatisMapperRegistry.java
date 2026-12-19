package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.catalog.CatalogInventoryMappers;
import com.yifulu.market.infrastructure.mybatis.catalog.query.CatalogQueryMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.identity.UserAccountMapper;
import com.yifulu.market.infrastructure.mybatis.identity.UserRoleMapper;
import com.yifulu.market.infrastructure.mybatis.identity.UserSessionMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.operations.OperationsMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.operations.query.DashboardQueryMapper;
import com.yifulu.market.infrastructure.mybatis.operations.query.ReconciliationQueryMapper;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.pii.PiiRotationMapper;
import com.yifulu.market.infrastructure.mybatis.trade.AppointmentMapper;
import com.yifulu.market.infrastructure.mybatis.trade.BuyerAddressMapper;
import com.yifulu.market.infrastructure.mybatis.trade.BuyerFavoriteMapper;
import com.yifulu.market.infrastructure.mybatis.trade.CartMapper;
import com.yifulu.market.infrastructure.mybatis.trade.QuotationMapper;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderMapper;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 关系型持久化全量 MyBatis Mapper 注册装配器（27 个现役聚合 + 6 张基础设施表 / 42 张 V1 透明基线表 + CQRS 读侧查询/游标行锁/批量水合/PII 轮换）。
 *
 * <p>强制通过 {@link MyBatisConfigurationGuard#buildSpringSessionFactory(DataSource, java.util.Collection)}
 * 校验二级缓存关闭、{@code LocalCacheScope.STATEMENT} 锁死、下划线转驼峰映射及零隐式插件。
 */
public final class MyBatisMapperRegistry {
    private static final List<Class<?>> CORE_QUERY_AND_TX_MAPPERS = List.of(
            AggregateCursorQueryMapper.class,
            CatalogQueryMapper.class,
            DashboardQueryMapper.class,
            ReconciliationQueryMapper.class,
            RelationalBatchMapper.class,
            PiiRotationMapper.class);

    private static final List<Class<?>> ALL_MAPPERS = buildAllMappers();

    private MyBatisMapperRegistry() {
    }

    /** 返回通用游标/行锁、CQRS 读侧查询、批量水合与 PII 轮换 Mapper 清单（供独立 EXPLAIN 门禁校验）。 */
    public static List<Class<?>> coreMappers() {
        return CORE_QUERY_AND_TX_MAPPERS;
    }

    /** 返回全 7 个业务域与跨聚合基础能力的全部受控 MyBatis Mapper 接口清单。 */
    public static List<Class<?>> allMappers() {
        return ALL_MAPPERS;
    }

    /** 构建并校验覆盖 42 张 V1 透明基线关系表的受控 Spring 托管 {@link SqlSessionFactory}。 */
    public static SqlSessionFactory buildGuardedSessionFactory(DataSource dataSource) {
        return buildSpringSessionFactory(dataSource);
    }

    /** 构建并校验覆盖 42 张 V1 透明基线关系表的受控 Spring 托管 {@link SqlSessionFactory}。 */
    public static SqlSessionFactory buildSpringSessionFactory(DataSource dataSource) {
        return MyBatisConfigurationGuard.buildSpringSessionFactory(dataSource, ALL_MAPPERS);
    }

    /** 仅注册通用游标/行锁、CQRS 读侧查询、批量水合与 PII 轮换 Mapper 的受控 {@link SqlSessionFactory}（供 EXPLAIN 补偿门禁使用）。 */
    public static SqlSessionFactory buildCoreOnlySessionFactory(DataSource dataSource) {
        return MyBatisConfigurationGuard.buildSpringSessionFactory(dataSource, CORE_QUERY_AND_TX_MAPPERS);
    }

    private static List<Class<?>> buildAllMappers() {
        var list = new ArrayList<Class<?>>();
        list.add(UserAccountMapper.class);
        list.add(UserSessionMapper.class);
        list.add(UserRoleMapper.class);
        list.addAll(MerchantMyBatisMappers.allMappers());
        list.addAll(CatalogInventoryMappers.all());
        list.add(CartMapper.class);
        list.add(QuotationMapper.class);
        list.add(TradeOrderMapper.class);
        list.add(AppointmentMapper.class);
        list.add(BuyerAddressMapper.class);
        list.add(BuyerFavoriteMapper.class);
        list.addAll(PaymentMyBatisMappers.allMappers());
        list.addAll(FulfillmentMyBatisMappers.allMappers());
        list.addAll(OperationsMyBatisMappers.allMappers());
        list.addAll(CORE_QUERY_AND_TX_MAPPERS);
        return Collections.unmodifiableList(list);
    }
}
