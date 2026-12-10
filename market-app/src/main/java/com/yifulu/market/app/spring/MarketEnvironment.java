package com.yifulu.market.app.spring;

import com.yifulu.market.app.MarketRuntimeConfig;
import java.nio.file.Path;
import java.util.Map;

/** 经安全红线校验的 Spring 启动环境视图（原始键值，不做 ${...} 占位符展开）。 */
public final class MarketEnvironment {
    private final Map<String, String> env;
    private final boolean live;
    private final String pickupSecret;
    private final boolean wechatPaySimulator;
    private final boolean wechatPayEnabled;
    private final Path dataDir;

    public MarketEnvironment(Map<String, String> rawEnv) {
        this.env = Map.copyOf(rawEnv);
        MarketRuntimeConfig.validateCoreEnvironment(this.env);
        this.live = MarketRuntimeConfig.isLive(this.env);
        this.pickupSecret = MarketRuntimeConfig.optionalPickupSecret(this.env);
        this.wechatPaySimulator = MarketRuntimeConfig.wechatPaySimulatorEnabled(this.env, this.live);
        this.wechatPayEnabled = Boolean.parseBoolean(this.env.getOrDefault("WECHAT_PAY_ENABLED", "false"));
        this.dataDir = MarketRuntimeConfig.dataDir(this.env);
    }

    public Map<String, String> env() {
        return env;
    }

    public boolean live() {
        return live;
    }

    public String pickupSecret() {
        return pickupSecret;
    }

    public boolean wechatPaySimulator() {
        return wechatPaySimulator;
    }

    public boolean wechatPayEnabled() {
        return wechatPayEnabled;
    }

    public Path dataDir() {
        return dataDir;
    }
}
