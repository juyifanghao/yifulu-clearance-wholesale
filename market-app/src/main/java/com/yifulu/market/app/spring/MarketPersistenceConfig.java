package com.yifulu.market.app.spring;

import com.yifulu.market.app.MarketRuntimeConfig;
import com.yifulu.market.cases.AccessPolicy;
import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.CaseRuntime;
import com.yifulu.market.cases.CommandKernel;
import com.yifulu.market.cases.DefaultActorAuthorization;
import com.yifulu.market.cases.DefaultCaseRuntime;
import com.yifulu.market.cases.DefaultCommandKernel;
import com.yifulu.market.cases.DefaultEventJournal;
import com.yifulu.market.cases.EventJournal;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.TrustedProxyResolver;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import org.springframework.beans.factory.ListableBeanFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

/** 持久化守卫、运行期基础能力与四个用例核心协作者的 Spring Bean 装配配置。 */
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
        return new RecordJsonCodec();
    }

    @Bean
    SecurityPort securityPort(MarketEnvironment marketEnv) {
        return new SecurityAdapter(marketEnv.pickupSecret());
    }

    @Bean
    AggregateEnvelopeCipher aggregateEnvelopeCipher(MarketEnvironment marketEnv, Codec codec) {
        return AggregateEnvelopeCipher.fromEnvironment(
                marketEnv.env(), marketEnv.live(), marketEnv.pickupSecret(), codec);
    }

    @Bean
    Settings marketSettings(MarketEnvironment marketEnv) {
        return MarketRuntimeConfig.buildSettings(marketEnv.env(), marketEnv.live());
    }

    @Bean
    AccessPolicy accessPolicy(Clock clock) {
        return new AccessPolicy(clock);
    }

    @Bean
    CaseRuntime caseRuntime(
            CatalogUnitOfWork uow,
            AggregateEnvelopeCipher envelopeCipher,
            Codec codec,
            SecurityPort security,
            Clock clock,
            Settings settings,
            AccessPolicy access,
            DiagnosticLogPort diagnosticLogPort) {
        MarketRuntimeConfig.verifyPiiPlaintextGate(uow, envelopeCipher, diagnosticLogPort);
        return new DefaultCaseRuntime(uow, codec, security, clock, settings, access, diagnosticLogPort);
    }

    @Bean
    ActorAuthorization actorAuthorization(AccessPolicy access) {
        return new DefaultActorAuthorization(access);
    }

    @Bean
    EventJournal eventJournal(CaseRuntime caseRuntime) {
        return new DefaultEventJournal(caseRuntime);
    }

    @Bean
    CommandKernel commandKernel(CaseRuntime caseRuntime, ActorAuthorization actorAuthorization) {
        return new DefaultCommandKernel(caseRuntime, actorAuthorization);
    }

    @Bean
    TrustedProxyResolver trustedProxyResolver(MarketEnvironment marketEnv) {
        return TrustedProxyResolver.fromEnvironment(marketEnv.env());
    }
}
