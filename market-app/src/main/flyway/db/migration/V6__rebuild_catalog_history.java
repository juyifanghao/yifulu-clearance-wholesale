package db.migration;

import com.yifulu.market.infrastructure.persistence.CatalogProjectionRebuild;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.util.function.Supplier;
import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

/** Runs after V5, including databases which adopted a populated legacy V1 through V4. */
public final class V6__rebuild_catalog_history extends BaseJavaMigration {
    // Flyway constructs classpath migrations itself. Scope the Spring-resolved keyring to this synchronous migrate().
    private static final ThreadLocal<AggregateEnvelopeCipher> CONFIGURED_CIPHER = new ThreadLocal<>();

    public static <T> T withCipher(AggregateEnvelopeCipher cipher, Supplier<T> migration) {
        var previous = CONFIGURED_CIPHER.get();
        CONFIGURED_CIPHER.set(cipher);
        try {
            return migration.get();
        } finally {
            if (previous == null)
                CONFIGURED_CIPHER.remove();
            else
                CONFIGURED_CIPHER.set(previous);
        }
    }

    @Override
    public boolean canExecuteInTransaction() {
        return false;
    }

    @Override
    public void migrate(Context context) throws Exception {
        var cipher = CONFIGURED_CIPHER.get();
        if (cipher == null)
            CatalogProjectionRebuild.run(context.getConnection(), true);
        else
            CatalogProjectionRebuild.run(context.getConnection(), true, cipher);
    }
}
