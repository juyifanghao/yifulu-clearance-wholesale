package com.yifulu.market.cases.kernel.port;

/**
 * 强类型命令回执响应与两阶段意图编解码端口（默认纯 JDK 确定性 JSON 实现，可无缝对接 Jackson ObjectMapper）。
 */
public interface ReceiptSerializerPort {
    String serialize(Object value);

    <T> T deserialize(String payload, Class<T> type);
}
