package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.operations.model.aggregate.Records.CommandReceipt;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class JdbcSnapshotMapperTest {
    @Test
    void rotationValidatesTheReceiptIdAndPreservesTheOriginalJson() {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.defaultDevCipher(codec);
        var snapshots = new JdbcSnapshotMapper(codec, cipher);
        String original = """
                { "resultType": "Shipment", "ownerId": "owner", "command": "ship",
                  "fingerprint": "fp", "resultJson": "{}", "id": "receipt-1",
                  "version": 0, "createdAt": "2026-11-01T00:00:00Z" }
                """;
        String rotated = snapshots.reencrypt(CommandReceipt.class, "CommandReceipt", "receipt-1", original);

        assertTrue(rotated.contains("\"_enc\""));
        assertEquals(original, cipher.decrypt("CommandReceipt", "receipt-1", rotated));
        var error = assertThrows(IllegalStateException.class,
                () -> snapshots.reencrypt(CommandReceipt.class, "CommandReceipt", "receipt-2", original));
        assertEquals(AggregateEnvelopeCipher.FAILURE_CODE, error.getMessage());
    }
}
