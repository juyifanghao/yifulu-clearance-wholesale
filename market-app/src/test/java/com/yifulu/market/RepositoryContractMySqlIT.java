package com.yifulu.market;

import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import java.util.UUID;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

/** Runs the shared storage contract against MySQL when a dedicated *_test database is provided. */
class RepositoryContractMySqlIT {

    @Test
    void mysqlStoreHonoursContract() throws Exception {
        var env = System.getenv();
        String url = env.get("MYSQL_TEST_URL");
        Assumptions.assumeTrue(
                "true".equals(env.get("ALLOW_TEST_DATABASE")) && url != null
                        && url.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?"),
                "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL to a dedicated *_test database");
        Class.forName("com.mysql.cj.jdbc.Driver");
        try (var db = new JdbcUnitOfWork(url, env.get("MYSQL_TEST_USER"), env.get("MYSQL_TEST_PASSWORD"),
                new RecordJsonCodec())) {
            RepositoryContract.verify(db, "rc_" + UUID.randomUUID().toString().replace("-", ""));
        }
    }
}
