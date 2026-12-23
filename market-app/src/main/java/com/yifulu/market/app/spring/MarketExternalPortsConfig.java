package com.yifulu.market.app.spring;

import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.adapter.port.WechatIdentityPort;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatIdentityAdapter;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Gateway;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** 外部通道端口适配器（微信登录、微信支付、物流轨迹、电子面单）的 Spring Bean 装配配置。 */
@Configuration
public class MarketExternalPortsConfig {

    @Bean
    WechatIdentityPort wechatIdentityPort(
            MarketEnvironment marketEnv, Codec codec, WechatAccessTokenManager tokenManager) {
        var env = marketEnv.env();
        return new WechatIdentityAdapter(
                env.get("WECHAT_APP_ID"), env.get("WECHAT_APP_SECRET"), codec, tokenManager, null);
    }

    @Bean
    WechatPayPort wechatPayPort(MarketEnvironment marketEnv, Codec codec, Clock clock) {
        if (marketEnv.wechatPaySimulator()) {
            return new WechatPaySimulator(
                    marketEnv.dataDir().resolve("wechat-pay-simulator.json"), codec, clock);
        }
        return WechatV3Gateway.fromEnvironment(marketEnv.env(), codec, clock);
    }

    @Bean
    LogisticsTrackingPort logisticsTrackingPort(MarketEnvironment marketEnv, Codec codec, Clock clock) {
        return LogisticsAdapterFactory.trackingFromEnvironment(
                marketEnv.env(), marketEnv.live(), codec, clock, null);
    }

    @Bean
    WaybillPort waybillPort(MarketEnvironment marketEnv, Codec codec) {
        return LogisticsAdapterFactory.waybillFromEnvironment(marketEnv.env(), marketEnv.live(), codec, null);
    }
}
