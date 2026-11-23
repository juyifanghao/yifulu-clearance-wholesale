package com.yifulu.market.types;

/** 枚举关联的受控业务错误码，供边界编解码器在非法字符串输入时抛出精确领域异常。 */
public interface CodedEnum {
    String invalidCode();
}
