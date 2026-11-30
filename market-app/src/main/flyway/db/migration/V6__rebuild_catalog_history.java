package db.migration;

import com.yifulu.market.infrastructure.persistence.CatalogProjectionRebuild;
import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

/** Runs after V5, including databases which adopted a populated legacy V1 through V4. */
public final class V6__rebuild_catalog_history extends BaseJavaMigration {
    @Override
    public boolean canExecuteInTransaction() {
        return false;
    }

    @Override
    public void migrate(Context context) throws Exception {
        CatalogProjectionRebuild.run(context.getConnection(), true);
    }
}
