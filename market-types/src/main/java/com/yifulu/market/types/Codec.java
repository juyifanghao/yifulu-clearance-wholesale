package com.yifulu.market.types;
/** 传输/持久化边界，领域行为不调用 JSON。实现必须只实例化显式指定类型。 */
public interface Codec {
    String encode(Object value);
    <T> T decode(String json,Class<T> type);
    Object parse(String json);
    <T> T convert(Object value,Class<T> type);
}
