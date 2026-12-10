package com.yifulu.market.app.spring;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.core.Ordered;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.EnableTransactionManagement;

/**
 * 延迟导入的原生 Spring 声明式事务配置：
 * 不标注 {@code @Configuration}（避免被 {@code @ComponentScan} 提前扫描），
 * 仅由 {@link MarketAspectConfig.DeclarativeTxSelector} 在所有业务配置注册完
 * {@link PlatformTransactionManager} 后延迟导入生效。
 */
@ConditionalOnBean(PlatformTransactionManager.class)
@EnableTransactionManagement(proxyTargetClass = true, order = Ordered.LOWEST_PRECEDENCE)
class DeclarativeTransactionConfig {
}
