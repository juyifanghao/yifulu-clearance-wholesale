package com.yifulu.market.app.spring;

import org.springframework.context.annotation.DeferredImportSelector;
import org.springframework.core.type.AnnotationMetadata;

/** 延迟导入默认基础设施端口配置，确保测试 {@code @TestConfiguration} 中的替身 Bean 始终优先生效。 */
class MarketDefaultPortsSelector implements DeferredImportSelector {
    @Override
    public String[] selectImports(AnnotationMetadata importingClassMetadata) {
        return new String[]{MarketDefaultPortsConfig.class.getName()};
    }
}
