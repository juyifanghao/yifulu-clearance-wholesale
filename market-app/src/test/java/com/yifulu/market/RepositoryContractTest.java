package com.yifulu.market;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import java.lang.reflect.Method;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

/** Runs the shared storage contract against the in-memory test implementation. */
class RepositoryContractTest {

    @Test
    void memoryStoreHonoursContract() {
        try (var db = new MemoryUnitOfWork()) {
            RepositoryContract.verify(db, "mem");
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
