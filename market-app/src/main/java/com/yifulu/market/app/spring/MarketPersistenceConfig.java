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
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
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
    SecurityPort securityPort() {
        return new SecurityAdapter();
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
    AccessPolicy accessPolicy(Clock clock, UserRoleStore userRoleStore) {
        return new AccessPolicy(clock, userRoleStore);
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
            DiagnosticLogPort diagnosticLogPort,
            AuditLogStore auditLogStore,
            InboxStore inboxStore,
            EvidenceStore evidenceStore,
            ReviewRecordStore reviewRecordStore,
            UserSessionStore userSessionStore,
            UserRoleStore userRoleStore) {
        MarketRuntimeConfig.verifyPiiPlaintextGate(uow, envelopeCipher, diagnosticLogPort);
        return new DefaultCaseRuntime(
                uow,
                codec,
                security,
                clock,
                settings,
                access,
                diagnosticLogPort,
                auditLogStore,
                inboxStore,
                evidenceStore,
                reviewRecordStore,
                userSessionStore,
                userRoleStore);
    }

    @Bean
    ActorAuthorization actorAuthorization(AccessPolicy access) {
        return new DefaultActorAuthorization(access);
    }

    @Bean
    EventJournal eventJournal(
            CaseRuntime caseRuntime, ReviewRecordStore reviewRecordStore, InboxStore inboxStore) {
        return new DefaultEventJournal(caseRuntime, reviewRecordStore, inboxStore);
    }

    @Bean
    CommandKernel commandKernel(
            CaseRuntime caseRuntime, ActorAuthorization actorAuthorization, AuditLogStore auditLogStore) {
        return new DefaultCommandKernel(caseRuntime, actorAuthorization, auditLogStore);
    }

    @Bean
    TrustedProxyResolver trustedProxyResolver(MarketEnvironment marketEnv) {
        return TrustedProxyResolver.fromEnvironment(marketEnv.env());
    }
}
