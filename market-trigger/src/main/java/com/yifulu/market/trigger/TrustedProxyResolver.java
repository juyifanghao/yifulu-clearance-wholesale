package com.yifulu.market.trigger;

import inet.ipaddr.AddressStringException;
import inet.ipaddr.AddressStringParameters;
import inet.ipaddr.IPAddress;
import inet.ipaddr.IPAddressString;
import inet.ipaddr.IPAddressStringParameters;
import inet.ipaddr.IncompatibleAddressException;
import inet.ipaddr.ipv4.IPv4AddressStringParameters;
import inet.ipaddr.ipv6.IPv6Address;
import inet.ipaddr.ipv6.IPv6AddressStringParameters;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * 可信反向代理客户端 IP 解析器（基于 {@code seancfoley:ipaddress} 严格离线数值字面量解析）。
 * 仅当直连对端地址命中 {@code TRUSTED_PROXY_CIDRS} 白名单时才从右向左剥离 {@code X-Forwarded-For} / {@code X-Real-IP}；
 * 严格禁用主机名与 {@code inet_aton} 宽松格式，且在解析前拒绝一切非 ASCII 字符，彻底杜绝 DNS 查询与全角/多语种数字绕过。
 */
public final class TrustedProxyResolver {
    public static final String ENV_KEY = "TRUSTED_PROXY_CIDRS";
    public static final String DEFAULT_TRUSTED_CIDRS = "127.0.0.1/32,::1/128";

    private static final int MAX_IP_TOKEN_LENGTH = 80;
    private static final IPAddressStringParameters LITERAL_NO_ZONE_PARAMS = buildParams(false);
    private static final IPAddressStringParameters LITERAL_WITH_ZONE_PARAMS = buildParams(true);

    private final List<IPAddress> trustedCidrs;

    public TrustedProxyResolver(String cidrCsv) {
        if (cidrCsv == null || cidrCsv.isBlank()) {
            this.trustedCidrs = List.of();
            return;
        }
        var rules = new ArrayList<IPAddress>();
        for (String entry : cidrCsv.split(",")) {
            if (containsNonAscii(entry)) {
                throw new IllegalArgumentException("Non-ASCII character in TRUSTED_PROXY_CIDRS entry: " + entry);
            }
            String trimmed = trimHttpOws(entry);
            if (!trimmed.isEmpty()) {
                rules.add(parseCidr(trimmed));
            }
        }
        this.trustedCidrs = List.copyOf(rules);
    }

    public static TrustedProxyResolver fromEnvironment(Map<String, String> env) {
        String raw = env == null ? null : env.get(ENV_KEY);
        return new TrustedProxyResolver(raw == null ? DEFAULT_TRUSTED_CIDRS : raw);
    }

    public String resolveClientIp(String remoteAddr, Map<String, String> lowerCaseHeaders) {
        if (lowerCaseHeaders == null || lowerCaseHeaders.isEmpty()) {
            return resolveClientIp(remoteAddr, null, null);
        }
        return resolveClientIp(
                remoteAddr, lowerCaseHeaders.get("x-forwarded-for"), lowerCaseHeaders.get("x-real-ip"));
    }

    public String resolveClientIp(String remoteAddr, String xForwardedFor, String xRealIp) {
        if (remoteAddr == null || remoteAddr.isBlank()) {
            return "unknown";
        }
        String trimmedRemote = remoteAddr.strip();
        IPAddress remoteIp = parseIpAddress(remoteAddr, true);
        String fallback = remoteIp != null ? formatIp(remoteIp) : trimmedRemote;
        if (remoteIp == null || !isTrusted(remoteIp)) {
            return fallback;
        }
        if (xForwardedFor != null && !xForwardedFor.isBlank()) {
            IPAddress leftMostValid = null;
            int end = xForwardedFor.length();
            while (true) {
                int comma = xForwardedFor.lastIndexOf(',', end - 1);
                String rawToken = xForwardedFor.substring(comma + 1, end);
                IPAddress candidate = parseIpAddress(rawToken, false);
                if (candidate == null) {
                    return fallback;
                }
                if (!isTrusted(candidate)) {
                    return formatIp(candidate);
                }
                leftMostValid = candidate;
                if (comma < 0) {
                    break;
                }
                end = comma;
            }
            return leftMostValid != null ? formatIp(leftMostValid) : fallback;
        }
        if (xRealIp != null && !xRealIp.isBlank()) {
            IPAddress candidate = parseIpAddress(xRealIp, false);
            return candidate != null ? formatIp(candidate) : fallback;
        }
        return fallback;
    }

    public boolean isTrustedIpLiteral(String ipLiteral) {
        if (ipLiteral == null || ipLiteral.isBlank()) {
            return false;
        }
        IPAddress parsed = parseIpAddress(ipLiteral, false);
        return parsed != null && isTrusted(parsed);
    }

    public static Optional<String> normalizeIpLiteral(String raw, boolean allowZoneId) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        IPAddress parsed = parseIpAddress(raw, allowZoneId);
        return parsed == null ? Optional.empty() : Optional.of(formatIp(parsed));
    }

    private boolean isTrusted(IPAddress candidate) {
        for (IPAddress rule : trustedCidrs) {
            if (rule.contains(candidate)) {
                return true;
            }
        }
        return false;
    }

    private static IPAddress parseCidr(String spec) {
        if (spec == null || spec.isEmpty() || containsNonAscii(spec)) {
            throw new IllegalArgumentException("Invalid TRUSTED_PROXY_CIDRS entry: " + spec);
        }
        int slash = spec.indexOf('/');
        if (slash == 0 || (slash > 0 && spec.indexOf('/', slash + 1) >= 0)) {
            throw new IllegalArgumentException("Invalid TRUSTED_PROXY_CIDRS entry: " + spec);
        }
        String rawIpPart = slash >= 0 ? trimHttpOws(spec.substring(0, slash)) : spec;
        String ipPart = unwrapBrackets(rawIpPart);
        if (!isPrintableAsciiNoSpace(ipPart) || ipPart.length() > 45) {
            throw new IllegalArgumentException("Invalid IP literal in TRUSTED_PROXY_CIDRS: " + spec);
        }
        IPAddress parsed;
        try {
            parsed = new IPAddressString(ipPart, LITERAL_NO_ZONE_PARAMS).toAddress().withoutPrefixLength();
        } catch (AddressStringException | IncompatibleAddressException ex) {
            throw new IllegalArgumentException("Invalid IP literal in TRUSTED_PROXY_CIDRS: " + spec, ex);
        }
        int maxBits = parsed.getBitCount();
        int effectivePrefix;
        if (slash < 0) {
            effectivePrefix = maxBits;
        } else {
            String prefixPart = trimHttpOws(spec.substring(slash + 1));
            if (prefixPart.isEmpty()
                    || prefixPart.length() > 3
                    || !allAsciiDigits(prefixPart)
                    || (prefixPart.length() > 1 && prefixPart.charAt(0) == '0')) {
                throw new IllegalArgumentException("Invalid CIDR prefix in TRUSTED_PROXY_CIDRS: " + spec);
            }
            effectivePrefix = Integer.parseInt(prefixPart);
            if (effectivePrefix < 0 || effectivePrefix > maxBits) {
                throw new IllegalArgumentException("CIDR prefix out of range in TRUSTED_PROXY_CIDRS: " + spec);
            }
        }
        if (parsed.isIPv6()) {
            IPv6Address hostIpv6 = parsed.toIPv6().getLower().withoutPrefixLength();
            if (hostIpv6.isIPv4Mapped() && effectivePrefix >= 96) {
                return hostIpv6.getEmbeddedIPv4Address()
                        .withoutPrefixLength()
                        .setPrefixLength(effectivePrefix - 96)
                        .toPrefixBlock();
            }
        }
        return parsed.setPrefixLength(effectivePrefix).toPrefixBlock();
    }

    private static IPAddress parseIpAddress(String raw, boolean allowZoneId) {
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        int start = 0;
        int end = raw.length();
        while (start < end && isHttpOws(raw.charAt(start))) {
            start++;
        }
        while (end > start && isHttpOws(raw.charAt(end - 1))) {
            end--;
        }
        if (start == end || end - start > MAX_IP_TOKEN_LENGTH) {
            return null;
        }
        String stripped = raw.substring(start, end);
        if (containsNonAscii(stripped)) {
            return null;
        }
        String input = unwrapBrackets(stripped);
        if (!isPrintableAsciiNoSpace(input)) {
            return null;
        }
        if (input.indexOf('%') >= 0) {
            if (!allowZoneId || input.indexOf(':') < 0) {
                return null;
            }
            int pct = input.indexOf('%');
            if (pct <= 0 || input.indexOf('%', pct + 1) >= 0) {
                return null;
            }
            if (!isValidZoneId(input.substring(pct + 1))) {
                return null;
            }
        }
        IPAddress parsed;
        try {
            parsed = new IPAddressString(input, allowZoneId ? LITERAL_WITH_ZONE_PARAMS : LITERAL_NO_ZONE_PARAMS)
                    .toAddress();
        } catch (AddressStringException | IncompatibleAddressException ex) {
            return null;
        }
        if (parsed.isIPv6()) {
            IPv6Address ipv6 = parsed.toIPv6();
            if (ipv6.hasZone()) {
                if (!allowZoneId || input.indexOf('%') <= 0 || !isValidZoneId(ipv6.getZone())) {
                    return null;
                }
                ipv6 = ipv6.removeZone();
            }
            if (ipv6.isIPv4Mapped()) {
                return ipv6.getEmbeddedIPv4Address().withoutPrefixLength();
            }
            return ipv6.withoutPrefixLength();
        }
        return parsed.withoutPrefixLength();
    }

    private static String unwrapBrackets(String addressLiteral) {
        if (addressLiteral == null || addressLiteral.isEmpty()) {
            return null;
        }
        if (addressLiteral.startsWith("[")) {
            if (!addressLiteral.endsWith("]") || addressLiteral.length() < 4) {
                return null;
            }
            String inner = addressLiteral.substring(1, addressLiteral.length() - 1);
            if (inner.indexOf('[') >= 0 || inner.indexOf(']') >= 0 || inner.indexOf(':') < 0) {
                return null;
            }
            return inner;
        }
        if (addressLiteral.indexOf('[') >= 0 || addressLiteral.indexOf(']') >= 0) {
            return null;
        }
        return addressLiteral;
    }

    private static boolean isValidZoneId(String zone) {
        if (zone == null || zone.isEmpty() || zone.length() > 32) {
            return false;
        }
        for (int i = 0; i < zone.length(); i++) {
            char c = zone.charAt(i);
            boolean ok = (c >= '0' && c <= '9')
                    || (c >= 'a' && c <= 'z')
                    || (c >= 'A' && c <= 'Z')
                    || c == '.'
                    || c == '_'
                    || c == '-';
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    private static String trimHttpOws(String value) {
        int start = 0;
        int end = value.length();
        while (start < end && isHttpOws(value.charAt(start))) {
            start++;
        }
        while (end > start && isHttpOws(value.charAt(end - 1))) {
            end--;
        }
        return value.substring(start, end);
    }

    private static boolean isHttpOws(char ch) {
        return ch == ' ' || ch == '\t';
    }

    private static boolean containsNonAscii(String value) {
        for (int i = 0; i < value.length(); i++) {
            if (value.charAt(i) > 0x7F) {
                return true;
            }
        }
        return false;
    }

    private static boolean isPrintableAsciiNoSpace(String value) {
        if (value == null || value.isEmpty()) {
            return false;
        }
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch <= 0x20 || ch >= 0x7F) {
                return false;
            }
        }
        return true;
    }

    private static boolean allAsciiDigits(String value) {
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch < '0' || ch > '9') {
                return false;
            }
        }
        return true;
    }

    private static String formatIp(IPAddress address) {
        return address.toCanonicalString();
    }

    private static IPAddressStringParameters buildParams(boolean allowZone) {
        IPAddressStringParameters.Builder builder = new IPAddressStringParameters.Builder()
                .allowEmpty(false)
                .setEmptyAsLoopback(false)
                .allowSingleSegment(false)
                .allowAll(false)
                .allowPrefix(false)
                .allowMask(false)
                .allowPrefixOnly(false)
                .allowWildcardedSeparator(false)
                .setRangeOptions(AddressStringParameters.RangeParameters.NO_RANGE)
                .allow_inet_aton(false);
        configureStrictIpv4(builder.getIPv4AddressParametersBuilder());
        IPv6AddressStringParameters.Builder ipv6Builder = builder.getIPv6AddressParametersBuilder()
                .allowBase85(false)
                .allowBinary(false)
                .allowZone(allowZone)
                .allowEmptyZone(false)
                .allow_mixed_inet_aton(false)
                .allowMixed(true)
                .allowLeadingZeros(true)
                .allowUnlimitedLeadingZeros(false)
                .allowPrefixLengthLeadingZeros(false)
                .allowPrefixesBeyondAddressSize(false)
                .allowWildcardedSeparator(false)
                .setRangeOptions(AddressStringParameters.RangeParameters.NO_RANGE);
        configureStrictIpv4(ipv6Builder.getEmbeddedIPv4AddressParametersBuilder());
        return builder.toParams();
    }

    private static void configureStrictIpv4(IPv4AddressStringParameters.Builder ipv4Builder) {
        ipv4Builder
                .allow_inet_aton(false)
                .allow_inet_aton_hex(false)
                .allow_inet_aton_octal(false)
                .allow_inet_aton_leading_zeros(false)
                .allow_inet_aton_joined_segments(false)
                .allow_inet_aton_single_segment_mask(false)
                .allow_inet_aton_extraneous_digits(false)
                .allowBinary(false)
                .allowLeadingZeros(false)
                .allowUnlimitedLeadingZeros(false)
                .allowPrefixLengthLeadingZeros(false)
                .allowPrefixesBeyondAddressSize(false)
                .allowWildcardedSeparator(false)
                .setRangeOptions(AddressStringParameters.RangeParameters.NO_RANGE);
    }
}
