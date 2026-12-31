package com.yifulu.market.infrastructure.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;

/**
 * 验证 {@link SecurityAdapter} 升级 Spring Security {@code DelegatingPasswordEncoder} + {@code Argon2id} 后的：
 * <ul>
 *   <li>新口令产出 {@code {argon2}$argon2id$...} 且密码策略错误码 100% 保持不变；</li>
 *   <li>存量 {@code pbkdf2-sha256$210000$...} 口令零感知验证通过且被 {@code needsPasswordRehash} 精确识别；</li>
 *   <li>登录验密通过后在事务外计算新哈希并在同一登录写事务内无感升级持久化，不破坏防枚举与既有字段。</li>
 * </ul>
 */
class SecurityAdapterArgon2Test {
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-12-31T08:00:00Z"), ZoneOffset.UTC);

    @Test
    void encodesNewPasswordsWithArgon2idAndPreservesPasswordPolicyErrorCodes() {
        var adapter = new SecurityAdapter();

        long startNanos = System.nanoTime();
        String strongHash = adapter.hashPassword("AdminStrong#2026!");
        long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;

        assertTrue(strongHash.startsWith("{argon2}$argon2id$v=19$m=16384,t=2,p=1$"), strongHash);
        assertTrue(adapter.matches("AdminStrong#2026!", strongHash));
        assertFalse(adapter.matches("AdminStrong#2026?", strongHash));
        assertFalse(adapter.needsPasswordRehash(strongHash));
        assertTrue(elapsedMs < 3000L, "Single Argon2id hash took unexpectedly long: " + elapsedMs + "ms");

        String buyerHash = adapter.hashBuyerPassword("Abc12345");
        assertTrue(buyerHash.startsWith("{argon2}$argon2id$"), buyerHash);
        assertTrue(adapter.matches("Abc12345", buyerHash));
        assertFalse(adapter.matches("Abc12346", buyerHash));
        assertFalse(adapter.needsPasswordRehash(buyerHash));

        // 策略错误码 100% 保持不变
        BusinessException strongShort = assertThrows(BusinessException.class,
                () -> adapter.hashPassword("Short123!@#"));
        assertSame(GatewayErrorCode.PASSWORD_TOO_SHORT, strongShort.errorCode().orElseThrow());

        BusinessException strongWeak = assertThrows(BusinessException.class,
                () -> adapter.hashPassword("123456789012"));
        assertSame(GatewayErrorCode.PASSWORD_TOO_WEAK, strongWeak.errorCode().orElseThrow());

        BusinessException buyerShort = assertThrows(BusinessException.class,
                () -> adapter.hashBuyerPassword("Ab12345"));
        assertSame(GatewayErrorCode.PASSWORD_TOO_SHORT, buyerShort.errorCode().orElseThrow());

        BusinessException buyerSingleClass = assertThrows(BusinessException.class,
                () -> adapter.hashBuyerPassword("abcdefgh"));
        assertSame(GatewayErrorCode.PASSWORD_TOO_WEAK, buyerSingleClass.errorCode().orElseThrow());
    }

    @Test
    void verifiesLegacyPbkdf2HashesSeamlesslyAndFlagsRehashAccurately() {
        var adapter = new SecurityAdapter();

        String legacyStrongHash = Crypto.password("LegacyAdmin#2026!");
        String legacyBuyerHash = Crypto.buyerPassword("Buyer88a");
        assertTrue(legacyStrongHash.startsWith("pbkdf2-sha256$210000$"));
        assertTrue(legacyBuyerHash.startsWith("pbkdf2-sha256$210000$"));

        // 100% 兼容验证存量 PBKDF2 哈希
        assertTrue(adapter.matches("LegacyAdmin#2026!", legacyStrongHash));
        assertFalse(adapter.matches("LegacyAdmin#2026?", legacyStrongHash));
        assertTrue(adapter.matches("Buyer88a", legacyBuyerHash));
        assertFalse(adapter.matches("Buyer88b", legacyBuyerHash));

        // needsPasswordRehash 精确判定
        assertTrue(adapter.needsPasswordRehash(legacyStrongHash));
        assertTrue(adapter.needsPasswordRehash(legacyBuyerHash));
        assertFalse(adapter.needsPasswordRehash(null));
        assertFalse(adapter.needsPasswordRehash(""));
        assertFalse(adapter.needsPasswordRehash("   "));

        // 较弱参数 Argon2 哈希也应触发升级，标准 v5.8 Argon2 哈希无需升级
        String weakArgon2Hash = "{argon2}" + new Argon2PasswordEncoder(16, 32, 1, 4096, 1)
                .encode("LegacyAdmin#2026!");
        assertTrue(adapter.matches("LegacyAdmin#2026!", weakArgon2Hash));
        assertTrue(adapter.needsPasswordRehash(weakArgon2Hash));

        String currentArgon2Hash = adapter.hashPassword("LegacyAdmin#2026!");
        assertFalse(adapter.needsPasswordRehash(currentArgon2Hash));
        assertFalse(adapter.matches("anything", "malformed-hash-without-prefix"));
        assertFalse(adapter.matches("anything", "{argon2}not-a-valid-argon2-hash"));

        // 5 类畸形 {argon2} 哈希容错验证：双方法均安全返回且绝不逃逸 RuntimeException
        assertFalse(adapter.matches("anything", "{argon2}"));
        assertTrue(adapter.needsPasswordRehash("{argon2}"));
        assertFalse(adapter.matches("anything", "{argon2}   "));
        assertTrue(adapter.needsPasswordRehash("{argon2}   "));

        String truncatedTrailingDollar = "{argon2}$argon2id$v=19$m=16384,t=2,p=1$";
        assertFalse(adapter.matches("anything", truncatedTrailingDollar));
        assertTrue(adapter.needsPasswordRehash(truncatedTrailingDollar));

        String unsupportedVersion = "{argon2}$argon2id$v=99$m=16384,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g";
        assertFalse(adapter.matches("anything", unsupportedVersion));
        assertTrue(adapter.needsPasswordRehash(unsupportedVersion));

        String zeroParallelismAndIterations = "{argon2}$argon2id$v=19$m=16384,t=0,p=0$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g";
        assertFalse(adapter.matches("anything", zeroParallelismAndIterations));
        assertTrue(adapter.needsPasswordRehash(zeroParallelismAndIterations));

        String zeroParallelismOnly = "{argon2}$argon2id$v=19$m=16384,t=2,p=0$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g";
        assertFalse(adapter.matches("anything", zeroParallelismOnly));
        assertTrue(adapter.needsPasswordRehash(zeroParallelismOnly));

        String shortHash = "{argon2}$argon2id$v=19$m=16384,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$AA";
        assertFalse(adapter.matches("anything", shortHash));
        assertTrue(adapter.needsPasswordRehash(shortHash));
    }

    @Test
    void loginSilentlyUpgradesLegacyPbkdf2AccountToArgon2idInSameWriteTransaction() {
        try (var uow = new MemoryUnitOfWork()) {
            var activeTx = new AtomicBoolean(false);
            var writeTxCount = new AtomicInteger();
            var rehashInTx = new AtomicBoolean(false);
            var rehashCalls = new AtomicInteger();

            var trackingUow = new MemoryUnitOfWork.DelegatingUnitOfWork(uow) {
                @Override
                public <T> T readOnly(Function<ReadRepository, T> work) {
                    activeTx.set(true);
                    try {
                        return super.readOnly(work);
                    } finally {
                        activeTx.set(false);
                    }
                }

                @Override
                public <T> T transact(Function<Repository, T> work) {
                    writeTxCount.incrementAndGet();
                    activeTx.set(true);
                    try {
                        return super.transact(work);
                    } finally {
                        activeTx.set(false);
                    }
                }
            };

            var realSecurity = new SecurityAdapter();
            SecurityPort spySecurity = new SecurityPort() {
                @Override
                public String token() {
                    return realSecurity.token();
                }

                @Override
                public String hash(String text) {
                    return realSecurity.hash(text);
                }

                @Override
                public String hashBytes(byte[] bytes) {
                    return realSecurity.hashBytes(bytes);
                }

                @Override
                public String hashPassword(String text) {
                    return realSecurity.hashPassword(text);
                }

                @Override
                public String hashBuyerPassword(String text) {
                    return realSecurity.hashBuyerPassword(text);
                }

                @Override
                public boolean matches(String text, String hash) {
                    return realSecurity.matches(text, hash);
                }

                @Override
                public boolean needsPasswordRehash(String encodedHash) {
                    return realSecurity.needsPasswordRehash(encodedHash);
                }

                @Override
                public String rehashPassword(String rawPassword) {
                    rehashCalls.incrementAndGet();
                    if (activeTx.get()) {
                        rehashInTx.set(true);
                    }
                    return realSecurity.rehashPassword(rawPassword);
                }

                @Override
                public String generatePickupCode() {
                    return realSecurity.generatePickupCode();
                }
            };

            String legacyBuyerPbkdf2 = Crypto.buyerPassword("BuyerOld99");
            uow.transact(tx -> {
                tx.save(new UserAccount(
                        "usr_legacy_1", 0, "legacy_buyer", legacyBuyerPbkdf2, "", "13800138999", Set.of(), true),
                        -1L);
                return null;
            });

            var support = new CaseSupport(
                    trackingUow, new StrictJacksonJsonCodec(), spySecurity, FIXED_CLOCK, Settings.local());
            var identity = new IdentityCases(support, null, new AuthorizationCases(support));

            // 1) 错误密码登录：拒绝登录，不触发 rehash，也不修改旧哈希
            writeTxCount.set(0);
            rehashCalls.set(0);
            BusinessException wrongPass = assertThrows(BusinessException.class,
                    () -> identity.login("legacy_buyer", "WrongPass99"));
            assertEquals(CommonErrorCode.INVALID_CREDENTIALS.code(), wrongPass.code());
            assertEquals(0, writeTxCount.get());
            assertEquals(0, rehashCalls.get());
            assertEquals(legacyBuyerPbkdf2,
                    uow.readOnly(tx -> tx.get(UserAccount.class, "usr_legacy_1")).passwordHash());

            // 2) 正确密码登录：在事务外完成 Argon2id 派生，并在同一登录写事务内升级落库且保留手机号等字段
            IdentityCases.LoginResult firstLogin = identity.login("legacy_buyer", "BuyerOld99");
            assertTrue(firstLogin.token() != null && firstLogin.token().length() >= 40);
            assertEquals(1, writeTxCount.get(), "Login + silent rehash must commit in the single login write tx");
            assertEquals(1, rehashCalls.get());
            assertFalse(rehashInTx.get(), "Argon2id rehash calculation must run outside DB write transaction");

            UserAccount upgraded = uow.readOnly(tx -> tx.get(UserAccount.class, "usr_legacy_1"));
            assertEquals(1L, upgraded.version());
            assertEquals("13800138999", upgraded.phone());
            assertNotEquals(legacyBuyerPbkdf2, upgraded.passwordHash());
            assertTrue(upgraded.passwordHash().startsWith("{argon2}$argon2id$"), upgraded.passwordHash());
            assertTrue(realSecurity.matches("BuyerOld99", upgraded.passwordHash()));
            assertFalse(realSecurity.needsPasswordRehash(upgraded.passwordHash()));

            // 3) 再次登录：已升级为 Argon2id，不再重复 rehash 或递增 UserAccount.version
            rehashCalls.set(0);
            writeTxCount.set(0);
            IdentityCases.LoginResult secondLogin = identity.login("legacy_buyer", "BuyerOld99");
            assertTrue(secondLogin.token() != null && secondLogin.token().length() >= 40);
            assertEquals(0, rehashCalls.get());
            assertEquals(1, writeTxCount.get());
            UserAccount afterSecondLogin = uow.readOnly(tx -> tx.get(UserAccount.class, "usr_legacy_1"));
            assertEquals(1L, afterSecondLogin.version());
            assertEquals(upgraded.passwordHash(), afterSecondLogin.passwordHash());
        }
    }
}
