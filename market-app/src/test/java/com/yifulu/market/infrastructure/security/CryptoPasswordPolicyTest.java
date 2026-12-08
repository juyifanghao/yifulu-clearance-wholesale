package com.yifulu.market.infrastructure.security;

import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.types.BusinessException;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Unit tests for {@link Crypto#password(String)} weak-password and boundary validation (#351). */
class CryptoPasswordPolicyTest {

    @Test
    void rejectsIdenticalAndSequentialWeakPasswords() {
        for (String weak : List.of(
                "111111111111",
                "aaaaaaaaaaaa",
                "AAAAAAAAAAAA",
                "123456789012",
                "012345678901",
                "987654321098",
                "abcdefghijkl",
                "AbCdEfGhIjKl",
                "zyxwvutsrqpo")) {
            assertTrue(Crypto.isWeakPassword(weak), "Expected weak password: " + weak);
            BusinessException ex = assertThrows(BusinessException.class, () -> Crypto.password(weak));
            assertSame(GatewayErrorCode.PASSWORD_TOO_WEAK, ex.errorCode().orElseThrow(), weak);
        }
    }

    @Test
    void enforcesMinAndMaxPasswordLengths() {
        BusinessException tooShort = assertThrows(BusinessException.class, () -> Crypto.password("Pass123456!"));
        assertSame(GatewayErrorCode.PASSWORD_TOO_SHORT, tooShort.errorCode().orElseThrow());

        BusinessException tooLong = assertThrows(BusinessException.class,
                () -> Crypto.password("A1!" + "b".repeat(198)));
        assertEquals("INVALID_PASSWORD", tooLong.code());
    }

    @Test
    void acceptsValidStrongPasswordsAndMatchesHash() {
        for (String valid : List.of("Password123456!", "MyShop2026!!", "ValidPassw0rd123!")) {
            assertFalse(Crypto.isWeakPassword(valid), "Should accept valid password: " + valid);
        }
        String hash = Crypto.password("Password123456!");
        assertTrue(Crypto.matches("Password123456!", hash));
        assertFalse(Crypto.matches("Password123456?", hash));
    }
}
