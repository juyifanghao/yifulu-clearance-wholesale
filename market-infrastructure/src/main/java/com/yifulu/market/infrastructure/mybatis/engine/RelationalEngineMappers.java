package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.catalog.CatalogInventoryMappers;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.identity.RbacMapper;
import com.yifulu.market.infrastructure.mybatis.identity.UserAccountMapper;
import com.yifulu.market.infrastructure.mybatis.identity.UserSessionMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.operations.OperationsMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.trade.AppointmentMapper;
import com.yifulu.market.infrastructure.mybatis.trade.CartMapper;
import com.yifulu.market.infrastructure.mybatis.trade.CheckoutQuoteMapper;
import com.yifulu.market.infrastructure.mybatis.trade.QuotationMapper;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderMapper;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 关系型主引擎全量 MyBatis Mapper 注册装配器（33 个现役聚合 + 5 张 A1 直连基础设施表 / 61 张 V2 关系表 + 引擎查询/行锁/PII 轮换）。
 *
 * <p>强制通过 {@link MyBatisConfigurationGuard#buildSpringSessionFactory(DataSource, java.util.Collection)}
 * 校验二级缓存关闭、{@code LocalCacheScope.STATEMENT} 锁死、下划线转驼峰映射及零隐式插件。
 */
public final class RelationalEngineMappers {
    private static final List<Class<?>> ENGINE_MAPPERS = List.of(
            RelationalEngineQueryMapper.class,
            RelationalEngineBatchMapper.class,
            RelationalEngineWriteMapper.class,
            RelationalEnginePiiMapper.class);

    private static final List<Class<?>> ALL_MAPPERS = buildAllMappers();

    private RelationalEngineMappers() {
    }

    /** 返回仅包含关系型引擎新增 Mapper 的清单（供独立 EXPLAIN 门禁校验）。 */
    public static List<Class<?>> engineMappers() {
        return ENGINE_MAPPERS;
    }

    /** 返回全 7 个业务域与关系型引擎的全部受控 MyBatis Mapper 接口清单。 */
    public static List<Class<?>> allMappers() {
        return ALL_MAPPERS;
    }

    /** 构建并校验覆盖全 38 个聚合与 61 张关系表的受控 Spring 托管 {@link SqlSessionFactory}。 */
    public static SqlSessionFactory buildGuardedSessionFactory(DataSource dataSource) {
        return buildSpringSessionFactory(dataSource);
    }

    /** 构建并校验覆盖全 38 个聚合与 61 张关系表的受控 Spring 托管 {@link SqlSessionFactory}。 */
    public static SqlSessionFactory buildSpringSessionFactory(DataSource dataSource) {
        return MyBatisConfigurationGuard.buildSpringSessionFactory(dataSource, ALL_MAPPERS);
    }

    /** 仅注册新增引擎 Mapper 的受控 {@link SqlSessionFactory}（供 EXPLAIN 补偿门禁使用）。 */
    public static SqlSessionFactory buildEngineOnlySessionFactory(DataSource dataSource) {
        return MyBatisConfigurationGuard.buildSpringSessionFactory(dataSource, ENGINE_MAPPERS);
    }

    private static List<Class<?>> buildAllMappers() {
        var list = new ArrayList<Class<?>>();
        list.add(UserAccountMapper.class);
        list.add(UserSessionMapper.class);
        list.add(RbacMapper.class);
        list.addAll(MerchantMyBatisMappers.allMappers());
        list.addAll(CatalogInventoryMappers.all());
        list.add(CartMapper.class);
        list.add(QuotationMapper.class);
        list.add(CheckoutQuoteMapper.class);
        list.add(TradeOrderMapper.class);
        list.add(AppointmentMapper.class);
        list.addAll(PaymentMyBatisMappers.allMappers());
        list.addAll(FulfillmentMyBatisMappers.allMappers());
        list.addAll(OperationsMyBatisMappers.allMappers());
        list.addAll(ENGINE_MAPPERS);
        return Collections.unmodifiableList(list);
    }
}
