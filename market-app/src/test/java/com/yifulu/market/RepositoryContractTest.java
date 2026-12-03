package com.yifulu.market;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.FileUnitOfWork;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.domain.shared.Repository;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Runs the shared storage contract against the in-memory and file-backed implementations. */
class RepositoryContractTest {

    private final RecordJsonCodec codec = new RecordJsonCodec();

    @Test
    void memoryStoreHonoursContract() {
        try (var db = new MemoryUnitOfWork()) {
            RepositoryContract.verify(db, "mem");
        }
    }

    @Test
    void fileStoreHonoursContract(@TempDir Path dir) {
        try (var db = new FileUnitOfWork(dir.resolve("contract.json"), codec)) {
            RepositoryContract.verify(db, "file");
        }
    }

    @Test
    void fileStoreSurvivesRestart(@TempDir Path dir) throws Exception {
        Path file = dir.resolve("restart.json");
        try (var db = new FileUnitOfWork(file, codec)) {
            db.transact(tx -> {
                tx.save(new InventoryItem("restart-stock", 0, "m", 7, 0, 0, true), -1);
                tx.claim("restart", "key", "owner");
                return null;
            });
        }
        try (var db = new FileUnitOfWork(file, codec)) {
            assertEquals(7, db.readOnly(tx -> tx.get(InventoryItem.class, "restart-stock")).available());
            assertEquals(Optional.of("owner"), db.readOnly(tx -> tx.claimOwner("restart", "key")));
            assertTrue(Files.isRegularFile(file));
        }
    }

    @Test
    void findForUpdateIsRequiredContractMethodAndRejectedInReadOnlyTx() throws Exception {
        Method findForUpdate = Repository.class.getMethod("findForUpdate", Class.class, String.class);
        assertFalse(
                findForUpdate.isDefault(),
                "Repository.findForUpdate must remain abstract so adapters cannot silently fall back to unlocked find()");

        try (var db = new MemoryUnitOfWork()) {
            db.transact(tx -> {
                tx.save(new InventoryItem("ro-lock-stock", 0, "m", 5, 0, 0, true), -1);
                return null;
            });
            UnsupportedOperationException ex = assertThrows(
                    UnsupportedOperationException.class,
                    () -> db.readCatalog(tx -> ((Repository) tx).findForUpdate(InventoryItem.class, "ro-lock-stock")));
            assertEquals("READ_ONLY_TRANSACTION", ex.getMessage());
        }
    }
}
