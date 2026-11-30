package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.types.Codec;
import java.util.Objects;

final class JdbcSnapshotMapper {
    private final Codec codec;
    private final AggregateEnvelopeCipher cipher;

    JdbcSnapshotMapper(Codec codec, AggregateEnvelopeCipher cipher) {
        this.codec = Objects.requireNonNull(codec, "codec");
        this.cipher = Objects.requireNonNull(cipher, "cipher");
    }
    <T extends Aggregate> T decode(Class<T> type, String typeName, String aggregateId,
            String rawPayload) {
        String plainJson = cipher.decryptIfNeeded(typeName, aggregateId, rawPayload);
        return decodeAndCheckId(type, aggregateId, plainJson);
    }

    String reencrypt(Class<? extends Aggregate> type, String typeName, String aggregateId, String rawPayload) {
        String plainJson = cipher.decryptIfNeeded(typeName, aggregateId, rawPayload);
        decodeAndCheckId(type, aggregateId, plainJson);
        return cipher.encrypt(typeName, aggregateId, plainJson);
    }

    private <T extends Aggregate> T decodeAndCheckId(Class<T> type, String aggregateId, String plainJson) {
        T decoded = codec.decodeSnapshot(plainJson, type);
        if (!decoded.id().equals(aggregateId))
            throw new IllegalStateException(AggregateEnvelopeCipher.FAILURE_CODE);
        return decoded;
    }
    static void verifySchemaVersion(int version) {
        if (version < 1 || version > AggregateTypes.PAYLOAD_SCHEMA_VERSION)
            throw new IllegalStateException("Unsupported aggregate payload schema version: " + version);
    }
    String encode(Aggregate a) {
        String typeName = AggregateTypes.name(a.getClass());
        String plainJson = codec.encode(a);
        return cipher.isSensitiveType(typeName) ? cipher.encrypt(typeName, a.id(), plainJson) : plainJson;
    }
}
