package com.yifulu.market.app.spring;

import org.springframework.aop.config.AopConfigUtils;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.beans.factory.support.BeanDefinitionRegistry;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.DeferredImportSelector;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.ImportBeanDefinitionRegistrar;
import org.springframework.context.annotation.Role;
import org.springframework.core.type.AnnotationMetadata;

/**
 * 应用层声明式切面统一装配配置：
 * <ol>
 *   <li>注册 CGLIB 自动代理并挂载 {@link RetryOnDeadlockAdvisor}（最外层）与 {@link IdempotentCommandAdvisor}；</li>
 *   <li>当上下文存在 {@link PlatformTransactionManager} 时通过延迟导入激活原生
 *       {@code @EnableTransactionManagement(proxyTargetClass = true, order = Ordered.LOWEST_PRECEDENCE)}，
 *       保证纯内存单元测试零阻断、真实 MySQL 模式下 {@code @RetryOnDeadlock -> @IdempotentCommand -> @Transactional}
 *       严格按序嵌套。</li>
 * </ol>
 */
@Configuration(proxyBeanMethods = false)
@Import({
        MarketAspectConfig.ClassProxyAutoCreatorRegistrar.class,
        MarketAspectConfig.DeclarativeTxSelector.class
})
public class MarketAspectConfig {

    @Bean
    @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
    RetryOnDeadlockAdvisor retryOnDeadlockAdvisor() {
        return new RetryOnDeadlockAdvisor();
    }

    @Bean
    @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
    IdempotentCommandAdvisor idempotentCommandAdvisor() {
        return new IdempotentCommandAdvisor();
    }

    static final class ClassProxyAutoCreatorRegistrar implements ImportBeanDefinitionRegistrar {
        @Override
        public void registerBeanDefinitions(
                AnnotationMetadata importingClassMetadata, BeanDefinitionRegistry registry) {
            AopConfigUtils.registerAutoProxyCreatorIfNecessary(registry);
            AopConfigUtils.forceAutoProxyCreatorToUseClassProxying(registry);
        }
    }

    static final class DeclarativeTxSelector implements DeferredImportSelector {
        @Override
        public String[] selectImports(AnnotationMetadata importingClassMetadata) {
            return new String[]{DeclarativeTransactionConfig.class.getName()};
        }
    }
}
