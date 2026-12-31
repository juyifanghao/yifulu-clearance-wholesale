package com.yifulu.market.trigger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class TrustedProxyResolverTest {

    @ParameterizedTest
    @ValueSource(strings = {
            "::１",
            "::١",
            "::۱",
            "[::１]",
            "２００１:db8::1",
            "１２７.0.0.1",
            "١٢٧.0.0.1",
            "::ffff:１２７.0.0.1",
            "127．0．0．1",
            "\u3000127.0.0.1",
            "fe80::1%eth０"
    })
    void rejectsNonAsciiFullwidthAndArabicNumeralsEverywhere(String nonAsciiLiteral) {
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(nonAsciiLiteral, false));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(nonAsciiLiteral, true));

        var resolver = new TrustedProxyResolver("127.0.0.1/32,::1/128,fe80::/10");
        assertFalse(resolver.isTrustedIpLiteral(nonAsciiLiteral));
        assertEquals("127.0.0.1", resolver.resolveClientIp("127.0.0.1", nonAsciiLiteral, null));
        assertEquals("127.0.0.1", resolver.resolveClientIp("127.0.0.1", null, nonAsciiLiteral));
        assertEquals(nonAsciiLiteral.strip(), resolver.resolveClientIp(nonAsciiLiteral, "203.0.113.10", null));
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyResolver(nonAsciiLiteral));
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyResolver("10.0.0.0/８"));
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyResolver("10.0.0.0/٨"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "127.0.0.1\u0000",
            "\u0000127.0.0.1",
            "127.0.0.1\r\n",
            "127.0.0.1\u001f",
            "[::1]\u0000",
            "\u0000[::1]",
            "::1\r\n",
            "::1\u007f"
    })
    void rejectsNulAndAsciiControlCharactersWithoutSilentTrimming(String poisonedLiteral) {
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(poisonedLiteral, false));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(poisonedLiteral, true));

        var resolver = new TrustedProxyResolver("127.0.0.1/32, ::1/128");
        assertFalse(resolver.isTrustedIpLiteral(poisonedLiteral));
        assertEquals("127.0.0.1", resolver.resolveClientIp("127.0.0.1", poisonedLiteral, null));
        assertEquals("127.0.0.1", resolver.resolveClientIp("127.0.0.1", null, poisonedLiteral));
        // Untrusted poisoned remoteAddr must never trust spoofed X-Forwarded-For
        assertEquals(poisonedLiteral.strip(), resolver.resolveClientIp(poisonedLiteral, "203.0.113.10", null));
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyResolver(poisonedLiteral));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "010.0.0.1",
            "127.0.0.01",
            "00.0.0.0",
            "0x7f.0.0.1",
            "0x7f000001",
            "2130706433",
            "127.1",
            "127.0.1",
            "::ffff:010.0.0.1",
            "::ffff:127.0.0.01",
            "127.0.0.*",
            "127.0.0.1-5",
            "*",
            "[127.0.0.1]",
            "2001:00db8::1"
    })
    void rejectsLeadingZerosInetAtonSingleSegmentAndWildcards(String nonCanonical) {
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(nonCanonical, false));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(nonCanonical, true));

        var resolver = new TrustedProxyResolver("10.0.0.0/8,127.0.0.0/8,::1/128");
        assertFalse(resolver.isTrustedIpLiteral(nonCanonical));
        assertEquals("127.0.0.1", resolver.resolveClientIp("127.0.0.1", nonCanonical, null));
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyResolver(nonCanonical));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "localhost",
            "proxy.internal",
            "example.com",
            "bad host",
            "4)+k&C#VzJ4br>0wv%Yp"
    })
    void rejectsHostnamesAndBase85WithZeroDnsResolution(String hostnameOrExotic) {
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(hostnameOrExotic, false));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(hostnameOrExotic, true));

        var resolver = new TrustedProxyResolver("127.0.0.1/32");
        assertFalse(resolver.isTrustedIpLiteral(hostnameOrExotic));
        assertEquals("127.0.0.1", resolver.resolveClientIp("127.0.0.1", hostnameOrExotic, "203.0.113.8"));
        assertEquals("127.0.0.1", resolver.resolveClientIp("127.0.0.1", null, hostnameOrExotic));
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyResolver(hostnameOrExotic));
    }

    @Test
    void normalizesIpv4MappedIpv6LiteralsAndCidrsSeamlessly() {
        assertEquals(Optional.of("127.0.0.1"), TrustedProxyResolver.normalizeIpLiteral("::ffff:127.0.0.1", false));
        assertEquals(Optional.of("127.0.0.1"), TrustedProxyResolver.normalizeIpLiteral("[::ffff:127.0.0.1]", false));
        assertEquals(Optional.of("127.0.0.1"), TrustedProxyResolver.normalizeIpLiteral("::ffff:7f00:0001", false));
        assertEquals(Optional.of("::1"), TrustedProxyResolver.normalizeIpLiteral("[::1]", false));
        assertEquals(
                Optional.of("2001:db8::1"),
                TrustedProxyResolver.normalizeIpLiteral("2001:0DB8:0000:0000:0000:0000:0000:0001", false));

        var mappedCidrResolver = new TrustedProxyResolver("::ffff:10.0.0.0/104, [::1]/128");
        assertTrue(mappedCidrResolver.isTrustedIpLiteral("10.25.30.40"));
        assertTrue(mappedCidrResolver.isTrustedIpLiteral("::ffff:10.25.30.40"));
        assertTrue(mappedCidrResolver.isTrustedIpLiteral("[::1]"));
        assertFalse(mappedCidrResolver.isTrustedIpLiteral("11.0.0.1"));
        assertFalse(mappedCidrResolver.isTrustedIpLiteral("::10.25.30.40"));

        // Dual-stack socket delivering ::ffff:10.0.0.2 as remoteAddr must match IPv4 CIDR 10.0.0.0/8
        var ipv4CidrResolver = new TrustedProxyResolver("10.0.0.0/8");
        assertEquals(
                "203.0.113.55",
                ipv4CidrResolver.resolveClientIp("::ffff:10.0.0.2", "198.51.100.1, 203.0.113.55, ::ffff:10.0.0.3",
                        null));
    }

    @Test
    void supportsZeroPrefixCatchAllCidrsWithoutCrossFamilyConfusion() {
        var trustAllIpv4 = new TrustedProxyResolver("0.0.0.0/0");
        assertTrue(trustAllIpv4.isTrustedIpLiteral("203.0.113.1"));
        assertTrue(trustAllIpv4.isTrustedIpLiteral("::ffff:203.0.113.1"));
        assertFalse(trustAllIpv4.isTrustedIpLiteral("2001:db8::1"));
        assertEquals(
                "198.51.100.42",
                trustAllIpv4.resolveClientIp("203.0.113.1", "198.51.100.42, 10.0.0.1", null));

        // ::/0 trusts all native IPv6 hops, but MUST NOT trust IPv4 or IPv4-mapped IPv6 clients
        var trustAllIpv6 = new TrustedProxyResolver("::/0");
        assertTrue(trustAllIpv6.isTrustedIpLiteral("::1"));
        assertTrue(trustAllIpv6.isTrustedIpLiteral("2001:db8::99"));
        assertFalse(trustAllIpv6.isTrustedIpLiteral("203.0.113.1"));
        assertFalse(trustAllIpv6.isTrustedIpLiteral("::ffff:203.0.113.1"));
        assertEquals(
                "203.0.113.77",
                trustAllIpv6.resolveClientIp("2001:db8::1", "198.51.100.9, 203.0.113.77, 2001:db8::2", null));
        assertEquals(
                "203.0.113.77",
                trustAllIpv6.resolveClientIp("203.0.113.77", "198.51.100.9", "198.51.100.8"));
    }

    @Test
    void fastRejectsOversizedIpTokensOver80Chars() {
        // Exact 80-char valid bracketed IPv6 + 32-char ZoneId remains accepted when allowZoneId=true
        String maxValidZonedIpv6 = "[ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255%" + "a".repeat(32) + "]";
        assertEquals(80, maxValidZonedIpv6.length());
        assertEquals(
                Optional.of("ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"),
                TrustedProxyResolver.normalizeIpLiteral(maxValidZonedIpv6, true));

        String oversizedToken81 = "1" + "0".repeat(80);
        String oversizedXffFlood = "203.0.113.1" + "9".repeat(10_000);
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(oversizedToken81, false));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(oversizedToken81, true));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral(oversizedXffFlood, false));

        var resolver = new TrustedProxyResolver("127.0.0.1/32, 10.0.0.0/8");
        assertFalse(resolver.isTrustedIpLiteral(oversizedXffFlood));
        assertEquals("127.0.0.1", resolver.resolveClientIp("127.0.0.1", oversizedXffFlood + ", 10.0.0.2", null));
        assertEquals("127.0.0.1", resolver.resolveClientIp("127.0.0.1", null, oversizedXffFlood));
    }

    @Test
    void enforcesZoneIdOnlyWhenExplicitlyAllowed() {
        assertEquals(Optional.of("fe80::1"), TrustedProxyResolver.normalizeIpLiteral("fe80::1%eth0", true));
        assertEquals(Optional.of("fe80::1"), TrustedProxyResolver.normalizeIpLiteral("[fe80::1%en0_1.2-a]", true));
        assertEquals(Optional.of("127.0.0.1"), TrustedProxyResolver.normalizeIpLiteral("::ffff:127.0.0.1%eth0", true));

        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral("fe80::1%eth0", false));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral("127.0.0.1%eth0", true));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral("fe80::1%", true));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral("fe80::1%eth0%eth1", true));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral("fe80::1%bad/zone", true));
        assertEquals(Optional.empty(), TrustedProxyResolver.normalizeIpLiteral("fe80::1%" + "a".repeat(33), true));

        var resolver = new TrustedProxyResolver("fe80::/64");
        assertFalse(resolver.isTrustedIpLiteral("fe80::1%eth0"));
        assertEquals("203.0.113.9", resolver.resolveClientIp("fe80::1%eth0", "203.0.113.9", null));
        assertEquals("fe80::1", resolver.resolveClientIp("fe80::1%eth0", "fe80::2%eth0", null));
    }

    @Test
    void stripsTrustedProxyChainRightToLeftAndPreventsXffSpoofing() {
        var resolver = TrustedProxyResolver.fromEnvironment(
                Map.of(TrustedProxyResolver.ENV_KEY, "127.0.0.1/32, 10.0.0.0/8, 2001:db8:abcd::/48"));

        // Direct untrusted peer cannot spoof X-Forwarded-For or X-Real-IP
        assertEquals(
                "198.51.100.10",
                resolver.resolveClientIp("198.51.100.10", "1.1.1.1", "2.2.2.2"));

        // Client spoofs leftmost XFF "1.2.3.4, ::１" before reverse proxy appends real client IP & internal hop
        assertEquals(
                "203.0.113.77",
                resolver.resolveClientIp(
                        "127.0.0.1",
                        Map.of("x-forwarded-for", "1.2.3.4, ::１, 203.0.113.77, 10.1.2.3", "x-real-ip", "1.2.3.4")));

        // IPv6 trusted proxy chain stops at first untrusted IPv6 client and canonicalizes output
        assertEquals(
                "2001:db8:9999::42",
                resolver.resolveClientIp(
                        "[2001:db8:abcd::1]",
                        "198.51.100.9, 2001:0DB8:9999:0000:0000:0000:0000:0042, [2001:db8:abcd::2]",
                        null));

        // All hops trusted -> returns leftmost valid hop
        assertEquals("10.9.8.7", resolver.resolveClientIp("127.0.0.1", "10.9.8.7, 10.0.0.2", null));

        // Malformed hop encountered while peeling trusted hops falls back to direct remoteAddr
        assertEquals("127.0.0.1", resolver.resolveClientIp("127.0.0.1", "evil.host, 10.0.0.2", "203.0.113.5"));

        // Empty XFF falls back to X-Real-IP when peer is trusted
        assertEquals("203.0.113.88", resolver.resolveClientIp("127.0.0.1", "   ", " 203.0.113.88 "));
        assertEquals("unknown", resolver.resolveClientIp(" ", "203.0.113.88", null));

        // Default environment trusts only loopback IPv4 and IPv6
        var defaultResolver = TrustedProxyResolver.fromEnvironment(Map.of());
        assertTrue(defaultResolver.isTrustedIpLiteral("127.0.0.1"));
        assertTrue(defaultResolver.isTrustedIpLiteral("::1"));
        assertFalse(defaultResolver.isTrustedIpLiteral("10.0.0.1"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "10.0.0.0/33",
            "10.0.0.0/-1",
            "10.0.0.0/+8",
            "10.0.0.0/00",
            "10.0.0.0/08",
            "10.0.0.0/2147483648",
            "10.0.0.0/999999999999",
            "10.0.0.0/",
            "/24",
            "10.0.0.0/8/16",
            "10.0.0.0/255.0.0.0",
            "::1/129",
            "::/00",
            "2001:db8::/064",
            "2001:db8::/2147483648",
            "[::1/128]",
            "[127.0.0.1]/32",
            "fe80::1%eth0/64"
    })
    void invalidCidrFailsFastAtStartup(String invalidCidr) {
        assertThrows(
                IllegalArgumentException.class,
                () -> new TrustedProxyResolver("127.0.0.1/32, " + invalidCidr));
    }
}
