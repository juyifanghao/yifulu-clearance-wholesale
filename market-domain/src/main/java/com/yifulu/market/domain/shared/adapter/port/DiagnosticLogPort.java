package com.yifulu.market.domain.shared.adapter.port;

import java.util.Map;

/**
 * 框架无关的结构化诊断日志端口；domain/case/trigger 不直接依赖 SLF4J 或具体日志实现。
 * 严禁传入明文密码、令牌、密钥、提货码或完整请求体。
 */
public interface DiagnosticLogPort {
    void info(String event, Map<String, Object> fields);

    void warn(String event, Map<String, Object> fields, Throwable error);

    void error(String event, Map<String, Object> fields, Throwable error);

    default void warn(String event, Map<String, Object> fields) {
        warn(event, fields, null);
    }

    DiagnosticLogPort NOOP = new DiagnosticLogPort() {
        @Override
        public void info(String event, Map<String, Object> fields) {
        }

        @Override
        public void warn(String event, Map<String, Object> fields, Throwable error) {
        }

        @Override
        public void error(String event, Map<String, Object> fields, Throwable error) {
        }
    };
}
