package com.yifulu.market.infrastructure.crypto;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * 盲索引业务域与文本归一化策略。
 *
 * <p>不同业务域在 HMAC 计算中携带独立域标签，避免同一明文在不同字段语义下生成相同盲索引。
 */
public enum BlindIndexScope {
    /** 登录名：去首尾空白并转小写。 */
    LOGIN {
        @Override
        public String normalize(String rawText) {
            return rawText.strip().toLowerCase(Locale.ROOT);
        }
    },
    /** 手机号/联系电话：去空白与连字符。 */
    PHONE {
        @Override
        public String normalize(String rawText) {
            return stripSeparators(rawText).toLowerCase(Locale.ROOT);
        }
    },
    /** 纳税人识别号：去空白并转大写。 */
    TAX_ID {
        @Override
        public String normalize(String rawText) {
            return stripSeparators(rawText).toUpperCase(Locale.ROOT);
        }
    },
    /** 银行账号/收款卡号：去空白与连字符并转大写。 */
    BANK_ACCOUNT {
        @Override
        public String normalize(String rawText) {
            return stripSeparators(rawText).toUpperCase(Locale.ROOT);
        }
    },
    /** 微信 OpenID：区分大小写，仅去首尾空白。 */
    OPEN_ID {
        @Override
        public String normalize(String rawText) {
            return rawText.strip();
        }
    },
    /** 收款主体引用：去空白并转大写。 */
    PAYEE_REF {
        @Override
        public String normalize(String rawText) {
            return rawText.strip().toUpperCase(Locale.ROOT);
        }
    },
    /** 供应商 API 密钥哈希：去空白并转小写。 */
    API_KEY_HASH {
        @Override
        public String normalize(String rawText) {
            return rawText.strip().toLowerCase(Locale.ROOT);
        }
    },
    /** 对公银行转账水单参考号：区分大小写，仅去首尾空白。 */
    BANK_REFERENCE {
        @Override
        public String normalize(String rawText) {
            return rawText.strip();
        }
    },
    /** 通用外部流水防重键：去首尾空白。 */
    PROVIDER_CLAIM {
        @Override
        public String normalize(String rawText) {
            return rawText.strip();
        }
    };

    private static final String DOMAIN_PREFIX = "yfl-bidx-v1";
    private final byte[] prefixedScopeBytes;

    BlindIndexScope() {
        byte[] prefixBytes = DOMAIN_PREFIX.getBytes(StandardCharsets.US_ASCII);
        byte[] scopeBytes = name().getBytes(StandardCharsets.US_ASCII);
        ByteBuffer buffer = ByteBuffer.allocate(prefixBytes.length + Integer.BYTES + scopeBytes.length);
        buffer.put(prefixBytes);
        buffer.putInt(scopeBytes.length);
        buffer.put(scopeBytes);
        this.prefixedScopeBytes = buffer.array();
    }

    /** 预编码后的固定域前缀（yfl-bidx-v1 || int32(scopeLen) || scope），仅供同包 BlindIndexHasher 只读使用。 */
    byte[] prefixedScopeBytes() {
        return prefixedScopeBytes;
    }

    /** 按本域规则将输入文本规范化。 */
    public abstract String normalize(String rawText);

    private static String stripSeparators(String rawText) {
        var builder = new StringBuilder(rawText.length());
        for (int index = 0; index < rawText.length(); index++) {
            char current = rawText.charAt(index);
            if (!Character.isWhitespace(current) && current != '-') {
                builder.append(current);
            }
        }
        return builder.toString();
    }
}
