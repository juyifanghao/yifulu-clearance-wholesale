package com.yifulu.market.types;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** 传输/持久化边界，领域行为不调用 JSON。实现必须只实例化显式指定类型。 */
public interface Codec {
    String encode(Object value);
    <T> T decode(String json, Class<T> type);
    Object parse(String json);
    <T> T convert(Object value, Class<T> type);

    /** 直接将编码后的 UTF-8 JSON 写入输出流，避免中间 String/byte[] 堆拷贝。 */
    default void encodeTo(Object value, OutputStream out) throws IOException {
        out.write(encode(value).getBytes(StandardCharsets.UTF_8));
    }

    /** 持久化快照解码入口：允许受控演进（忽略已废弃旧字段、执行 Upcaster、补齐新增原始类型默认值）。 */
    default <T> T decodeSnapshot(String json, Class<T> type) {
        return decode(json, type);
    }

    /** Decode the result as observed at commit time for an authorized command replay. */
    default <T> T decodeReceipt(String json, Class<T> type) {
        return decodeSnapshot(json, type);
    }

    /** 持久化快照对象转换入口：用于从已解析的快照 Map 恢复领域聚合。 */
    default <T> T convertSnapshot(Object value, Class<T> type) {
        return convert(value, type);
    }

    /** 返回对指定类型在编码时省略 null 字段的编解码器视图（默认回退到当前实例）。 */
    default Codec omittingNullFieldsFor(Class<?>... types) {
        return this;
    }
}
