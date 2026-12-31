package com.yifulu.market.trigger;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * 纯 JDK 可信反向代理客户端 IP 解析器。
 * 仅当直连对端地址命中 TRUSTED_PROXY_CIDRS 白名单时才从右向左解析 X-Forwarded-For / X-Real-IP；
 * 严格使用字节级数值字面量解析，绝不对任何主机名触发 DNS 查询。
 */
public final class TrustedProxyResolver {
    public static final String ENV_KEY = "TRUSTED_PROXY_CIDRS";
    public static final String DEFAULT_TRUSTED_CIDRS = "127.0.0.1/32,::1/128";

    private final List<CidrRule> trustedCidrs;

    public TrustedProxyResolver(String cidrCsv) {
        if (cidrCsv == null || cidrCsv.isBlank()) {
            this.trustedCidrs = List.of();
            return;
        }
        var rules = new ArrayList<CidrRule>();
        for (String entry : cidrCsv.split(",")) {
            String trimmed = entry.strip();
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
        return resolveClientIp(remoteAddr, lowerCaseHeaders.get("x-forwarded-for"), lowerCaseHeaders.get("x-real-ip"));
    }

    public String resolveClientIp(String remoteAddr, String xForwardedFor, String xRealIp) {
        if (remoteAddr == null || remoteAddr.isBlank()) {
            return "unknown";
        }
        String trimmedRemote = remoteAddr.strip();
        byte[] remoteBytes = parseIpBytes(trimmedRemote, true);
        String fallback = remoteBytes != null ? formatIp(remoteBytes) : trimmedRemote;
        if (remoteBytes == null || !isTrusted(remoteBytes)) {
            return fallback;
        }
        if (xForwardedFor != null && !xForwardedFor.isBlank()) {
            byte[] leftMostValid = null;
            int end = xForwardedFor.length();
            while (true) {
                int comma = xForwardedFor.lastIndexOf(',', end - 1);
                String token = xForwardedFor.substring(comma + 1, end).strip();
                byte[] candidate = parseIpBytes(token, false);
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
            byte[] candidate = parseIpBytes(xRealIp.strip(), false);
            return candidate != null ? formatIp(candidate) : fallback;
        }
        return fallback;
    }

    public boolean isTrustedIpLiteral(String ipLiteral) {
        if (ipLiteral == null || ipLiteral.isBlank()) {
            return false;
        }
        byte[] parsed = parseIpBytes(ipLiteral.strip(), false);
        return parsed != null && isTrusted(parsed);
    }

    public static Optional<String> normalizeIpLiteral(String raw, boolean allowZoneId) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        byte[] parsed = parseIpBytes(raw.strip(), allowZoneId);
        return parsed == null ? Optional.empty() : Optional.of(formatIp(parsed));
    }

    private boolean isTrusted(byte[] ipBytes) {
        for (CidrRule rule : trustedCidrs) {
            if (rule.matches(ipBytes)) {
                return true;
            }
        }
        return false;
    }

    private static CidrRule parseCidr(String spec) {
        int slash = spec.indexOf('/');
        String rawIpPart = slash >= 0 ? spec.substring(0, slash).strip() : spec;
        if (slash >= 0 && spec.indexOf('/', slash + 1) >= 0) {
            throw new IllegalArgumentException("Invalid TRUSTED_PROXY_CIDRS entry: " + spec);
        }
        String ipPart = unwrapBrackets(rawIpPart);
        if (ipPart == null) {
            throw new IllegalArgumentException("Invalid IP literal in TRUSTED_PROXY_CIDRS: " + spec);
        }
        boolean ipv6Syntax = ipPart.indexOf(':') >= 0;
        byte[] raw = ipv6Syntax ? parseIpv6Raw(ipPart) : parseIpv4(ipPart);
        if (raw == null) {
            throw new IllegalArgumentException("Invalid IP literal in TRUSTED_PROXY_CIDRS: " + spec);
        }
        int maxBits = raw.length * 8;
        int prefix;
        if (slash < 0) {
            prefix = maxBits;
        } else {
            String prefixPart = spec.substring(slash + 1).strip();
            if (prefixPart.isEmpty() || !allDigits(prefixPart)) {
                throw new IllegalArgumentException("Invalid CIDR prefix in TRUSTED_PROXY_CIDRS: " + spec);
            }
            try {
                prefix = Integer.parseInt(prefixPart);
            } catch (NumberFormatException ex) {
                throw new IllegalArgumentException("Invalid CIDR prefix in TRUSTED_PROXY_CIDRS: " + spec, ex);
            }
            if (prefix < 0 || prefix > maxBits) {
                throw new IllegalArgumentException("CIDR prefix out of range in TRUSTED_PROXY_CIDRS: " + spec);
            }
        }
        if (raw.length == 16 && isIpv4Mapped(raw) && prefix >= 96) {
            return new CidrRule(Arrays.copyOfRange(raw, 12, 16), prefix - 96);
        }
        return new CidrRule(raw, prefix);
    }

    static byte[] parseIpBytes(String raw, boolean allowZoneId) {
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        String input = unwrapBrackets(raw);
        if (input == null || input.isEmpty()) {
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
            String zone = input.substring(pct + 1);
            if (!isValidZoneId(zone)) {
                return null;
            }
            input = input.substring(0, pct);
        }
        if (input.isEmpty() || input.length() > 45) {
            return null;
        }
        if (input.indexOf(':') >= 0) {
            byte[] ipv6 = parseIpv6Raw(input);
            if (ipv6 == null) {
                return null;
            }
            if (isIpv4Mapped(ipv6)) {
                return Arrays.copyOfRange(ipv6, 12, 16);
            }
            return ipv6;
        }
        return parseIpv4(input);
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
        if (zone.isEmpty() || zone.length() > 32) {
            return false;
        }
        for (int i = 0; i < zone.length(); i++) {
            char c = zone.charAt(i);
            boolean ok = (c >= '0' && c <= '9')
                    || (c >= 'a' && c <= 'z')
                    || (c >= 'A' && c <= 'Z')
                    || c == '.' || c == '_' || c == '-';
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    private static byte[] parseIpv4(String s) {
        int len = s.length();
        if (len < 7 || len > 15) {
            return null;
        }
        byte[] out = new byte[4];
        int start = 0;
        for (int octetIndex = 0; octetIndex < 4; octetIndex++) {
            int dot = octetIndex < 3 ? s.indexOf('.', start) : len;
            if (dot < 0 || (octetIndex == 3 && s.indexOf('.', start) >= 0)) {
                return null;
            }
            int partLen = dot - start;
            if (partLen < 1 || partLen > 3) {
                return null;
            }
            char first = s.charAt(start);
            if (first < '0' || first > '9') {
                return null;
            }
            if (partLen > 1 && first == '0') {
                return null;
            }
            int val = first - '0';
            for (int i = start + 1; i < dot; i++) {
                char ch = s.charAt(i);
                if (ch < '0' || ch > '9') {
                    return null;
                }
                val = val * 10 + (ch - '0');
            }
            if (val > 255) {
                return null;
            }
            out[octetIndex] = (byte) val;
            start = dot + 1;
        }
        return out;
    }

    private static byte[] parseIpv6Raw(String ipv6Literal) {
        if (ipv6Literal.length() < 2 || ipv6Literal.length() > 45) {
            return null;
        }
        if ((ipv6Literal.startsWith(":") && !ipv6Literal.startsWith("::"))
                || (ipv6Literal.endsWith(":") && !ipv6Literal.endsWith("::"))) {
            return null;
        }
        int doubleColon = ipv6Literal.indexOf("::");
        if (doubleColon >= 0 && ipv6Literal.indexOf("::", doubleColon + 2) >= 0) {
            return null;
        }
        String leftStr = doubleColon >= 0 ? ipv6Literal.substring(0, doubleColon) : ipv6Literal;
        String rightStr = doubleColon >= 0 ? ipv6Literal.substring(doubleColon + 2) : null;
        String[] leftTokens = leftStr.isEmpty() ? new String[0] : leftStr.split(":", -1);
        String[] rightTokens = (rightStr == null || rightStr.isEmpty()) ? new String[0] : rightStr.split(":", -1);

        int[] hextets = new int[8];
        int leftCount = parseIpv6Segment(leftTokens, doubleColon < 0, 8, hextets);
        if (leftCount < 0) {
            return null;
        }
        if (doubleColon < 0) {
            return leftCount == 8 ? hextetsToBytes(hextets) : null;
        }
        int[] rightHextets = new int[8];
        int rightCount = parseIpv6Segment(rightTokens, true, 7, rightHextets);
        if (rightCount < 0 || leftCount + rightCount > 7) {
            return null;
        }
        System.arraycopy(rightHextets, 0, hextets, 8 - rightCount, rightCount);
        return hextetsToBytes(hextets);
    }

    private static int parseIpv6Segment(String[] tokens, boolean allowEmbeddedIpv4, int maxHextets, int[] target) {
        int count = 0;
        for (int i = 0; i < tokens.length; i++) {
            String tok = tokens[i];
            if (allowEmbeddedIpv4 && i == tokens.length - 1 && tok.indexOf('.') >= 0) {
                byte[] v4 = parseIpv4(tok);
                if (v4 == null || count + 2 > maxHextets) {
                    return -1;
                }
                target[count++] = ((v4[0] & 0xFF) << 8) | (v4[1] & 0xFF);
                target[count++] = ((v4[2] & 0xFF) << 8) | (v4[3] & 0xFF);
            } else {
                int h = parseHextet(tok);
                if (h < 0 || count >= maxHextets) {
                    return -1;
                }
                target[count++] = h;
            }
        }
        return count;
    }

    private static int parseHextet(String tok) {
        if (tok.isEmpty() || tok.length() > 4) {
            return -1;
        }
        int value = 0;
        for (int i = 0; i < tok.length(); i++) {
            int digit = Character.digit(tok.charAt(i), 16);
            if (digit < 0) {
                return -1;
            }
            value = (value << 4) | digit;
        }
        return value;
    }

    private static byte[] hextetsToBytes(int[] hextets) {
        byte[] out = new byte[16];
        for (int i = 0; i < 8; i++) {
            out[i * 2] = (byte) ((hextets[i] >>> 8) & 0xFF);
            out[i * 2 + 1] = (byte) (hextets[i] & 0xFF);
        }
        return out;
    }

    private static boolean isIpv4Mapped(byte[] ipv6) {
        for (int i = 0; i < 10; i++) {
            if (ipv6[i] != 0) {
                return false;
            }
        }
        return ipv6[10] == (byte) 0xFF && ipv6[11] == (byte) 0xFF;
    }

    private static boolean allDigits(String s) {
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch < '0' || ch > '9') {
                return false;
            }
        }
        return true;
    }

    private static String formatIp(byte[] bytes) {
        try {
            // InetAddress.getByAddress(byte[]) never triggers DNS resolution.
            return InetAddress.getByAddress(bytes).getHostAddress();
        } catch (UnknownHostException ex) {
            throw new IllegalStateException("Unexpected IP byte array length: " + bytes.length, ex);
        }
    }

    private record CidrRule(byte[] network, int prefixBits) {
        boolean matches(byte[] candidate) {
            if (candidate.length != network.length) {
                return false;
            }
            int fullBytes = prefixBits / 8;
            int remBits = prefixBits % 8;
            for (int i = 0; i < fullBytes; i++) {
                if (candidate[i] != network[i]) {
                    return false;
                }
            }
            if (remBits > 0) {
                int mask = (0xFF << (8 - remBits)) & 0xFF;
                if ((candidate[fullBytes] & mask) != (network[fullBytes] & mask)) {
                    return false;
                }
            }
            return true;
        }
    }
}
