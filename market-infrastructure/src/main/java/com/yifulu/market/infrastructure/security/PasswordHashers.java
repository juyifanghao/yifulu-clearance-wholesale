package com.yifulu.market.infrastructure.security;

import java.util.Base64;
import java.util.Map;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.DelegatingPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

/**
 * 基于 Spring Security {@link DelegatingPasswordEncoder} + {@link Argon2PasswordEncoder}（Argon2id v5.8 默认参数：
 * 16 MiB / 2 iterations / 1 parallelism）的现代口令哈希封装。
 * <p>
 * 新口令统一产出 {@code {argon2}$argon2id$...}；存量无前缀的 {@code pbkdf2-sha256$210000$...} 通过
 * {@code setDefaultPasswordEncoderForMatches} 委托至纯 JDK {@link Crypto#matchesLegacyPbkdf2} 零感知兼容验证，
 * 并通过 {@link #needsRehash(String)} 配合登录路径无感升级。
 * <p>
 * 该类与 {@link Crypto} 严格物理隔离，确保 {@code tools/restore_verify.py} 独立编译 {@link Crypto} 无需引入
 * Spring Security 或 BouncyCastle 依赖。
 */
final class PasswordHashers {
    private static final String ARGON2_ID = "argon2";
    private static final String ARGON2_PREFIX = "{" + ARGON2_ID + "}";
    private static final String ARGON2ID_V19_PREFIX = "$argon2id$v=19$";
    private static final int MIN_ARGON2_SALT_BYTES = 16;
    private static final int MIN_ARGON2_HASH_BYTES = 32;

    private static final DelegatingPasswordEncoder DELEGATING_ENCODER = buildDelegatingEncoder();

    private PasswordHashers() {
    }

    private static DelegatingPasswordEncoder buildDelegatingEncoder() {
        Argon2PasswordEncoder argon2 = Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8();
        DelegatingPasswordEncoder encoder = new DelegatingPasswordEncoder(ARGON2_ID, Map.of(ARGON2_ID, argon2));
        encoder.setDefaultPasswordEncoderForMatches(new LegacyPbkdf2PasswordEncoder());
        return encoder;
    }

    static String encode(String rawPassword) {
        return DELEGATING_ENCODER.encode(rawPassword);
    }

    static boolean matches(String rawPassword, String encodedHash) {
        if (rawPassword == null || encodedHash == null || encodedHash.isBlank()) {
            return false;
        }
        if (encodedHash.startsWith(ARGON2_PREFIX) && encodedHash.substring(ARGON2_PREFIX.length()).isBlank()) {
            return false;
        }
        try {
            return DELEGATING_ENCODER.matches(rawPassword, encodedHash);
        } catch (RuntimeException e) {
            return false;
        }
    }

    static boolean needsRehash(String encodedHash) {
        if (encodedHash == null || encodedHash.isBlank()) {
            return false;
        }
        if (!encodedHash.startsWith(ARGON2_PREFIX)) {
            return true;
        }
        String suffix = encodedHash.substring(ARGON2_PREFIX.length());
        if (suffix.isBlank() || !suffix.startsWith(ARGON2ID_V19_PREFIX)) {
            return true;
        }
        String[] parts = suffix.split("\\$", -1);
        if (parts.length != 6 || parts[4].isEmpty() || parts[5].isEmpty()) {
            return true;
        }
        try {
            boolean validParallelism = false;
            for (String param : parts[3].split(",")) {
                if (param.startsWith("p=")) {
                    validParallelism = Integer.parseInt(param.substring(2)) >= 1;
                }
            }
            if (!validParallelism
                    || Base64.getDecoder().decode(parts[4]).length < MIN_ARGON2_SALT_BYTES
                    || Base64.getDecoder().decode(parts[5]).length < MIN_ARGON2_HASH_BYTES) {
                return true;
            }
            return DELEGATING_ENCODER.upgradeEncoding(encodedHash);
        } catch (RuntimeException e) {
            return true;
        }
    }

    private static final class LegacyPbkdf2PasswordEncoder implements PasswordEncoder {
        @Override
        public String encode(CharSequence rawPassword) {
            throw new UnsupportedOperationException("Legacy PBKDF2 encoder is verify-only");
        }

        @Override
        public boolean matches(CharSequence rawPassword, String encodedPassword) {
            return rawPassword != null
                    && encodedPassword != null
                    && Crypto.matchesLegacyPbkdf2(rawPassword.toString(), encodedPassword);
        }

        @Override
        public boolean upgradeEncoding(String encodedPassword) {
            return encodedPassword != null && !encodedPassword.isBlank();
        }
    }
}
