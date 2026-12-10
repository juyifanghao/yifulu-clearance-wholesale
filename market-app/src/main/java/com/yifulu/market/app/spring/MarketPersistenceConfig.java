package com.yifulu.market.app.spring;

import com.yifulu.market.app.MarketRuntimeConfig;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRecordingRepository;
import com.yifulu.market.domain.inventory.adapter.repository.CheckoutStockRepository;
import com.yifulu.market.domain.inventory.adapter.repository.PaymentReservationRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalCheckoutStockRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.TrustedProxyResolver;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import java.util.function.Function;
import org.springframework.beans.factory.ListableBeanFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

/** 持久化守卫、运行期基础能力与事务仓储工厂的 Spring Bean 装配配置（用例层与核心协作者均由 {@code @Service} 自动装配）。 */
@Configuration
public class MarketPersistenceConfig {

    @Bean
    MarketEnvironment marketEnvironment(Environment springEnv, ListableBeanFactory beanFactory) {
        var marketEnv = new MarketEnvironment(MarketConfiguration.resolveEnvironment(springEnv));
        if (marketEnv.live() && !beanFactory.containsBeanDefinition(MarketDefaultPortsConfig.DEFAULT_UOW_BEAN)) {
            throw new IllegalStateException("Custom CatalogUnitOfWork override is forbidden when LIVE_MODE=true");
        }
        return marketEnv;
    }

    @Bean
    Clock marketClock() {
        return Clock.systemUTC();
    }

    @Bean
    Codec marketCodec() {
        return new StrictJacksonJsonCodec();
    }

    @Bean
    SecurityPort securityPort() {
        return new SecurityAdapter();
    }

    @Bean
    Settings marketSettings(MarketEnvironment marketEnv) {
        return MarketRuntimeConfig.buildSettings(marketEnv.env(), marketEnv.live());
    }

    @Bean
    Object piiPlaintextStartupGate(
            CatalogUnitOfWork uow, MarketEnvironment marketEnv, DiagnosticLogPort diagnosticLogPort) {
        boolean allowPlaintextRead = MarketRuntimeConfig.parseAllowPlaintextRead(
                marketEnv.env(), marketEnv.live());
        MarketRuntimeConfig.verifyPiiPlaintextGate(uow, allowPlaintextRead, diagnosticLogPort);
        return new Object();
    }

    @Bean
    Function<Repository, CheckoutStockRepository> checkoutStockRepositoryFactory() {
        return TransactionalCheckoutStockRepository::new;
    }

    @Bean
    Function<Repository, PaymentReservationRepository> paymentReservationRepositoryFactory() {
        return TransactionalPaymentReservationRepository::new;
    }

    @Bean
    Function<Repository, ShipmentRecordingRepository> shipmentRecordingRepositoryFactory() {
        return TransactionalShipmentRecordingRepository::new;
    }

    @Bean
    TrustedProxyResolver trustedProxyResolver(MarketEnvironment marketEnv) {
        return TrustedProxyResolver.fromEnvironment(marketEnv.env());
    }
}
