package com.yifulu.market.infrastructure.security;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
public final class SecurityAdapter implements SecurityPort {
    private final String pickupSecret;
    public SecurityAdapter(String pickupSecret) {
        if (pickupSecret == null || pickupSecret.length() < 32)
            throw new IllegalArgumentException("PICKUP_SECRET must have at least 32 characters");
        this.pickupSecret = pickupSecret;
    }
    public String hashBytes(byte[] bytes) {
        return Crypto.sha256Bytes(bytes);
    }
    public String token() {
        return Crypto.token();
    }
    public String hash(String s) {
        return Crypto.sha256(s);
    }
    public String hashPassword(String s) {
        return Crypto.password(s);
    }
    public boolean matches(String s, String h) {
        return Crypto.matches(s, h);
    }
    public String pickupCode(String id) {
        return String.format("%08d", Long.parseLong(Crypto.pickupCode(pickupSecret, id)));
    }
}
