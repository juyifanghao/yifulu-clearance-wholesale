import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;

/** Runs the current JDBC startup checks on the empty disposable schema before inserting SQL fixtures. */
class PrepareWorkload {
    public static void main(String[] args) {
        String url = "jdbc:mysql://127.0.0.1:" + Integer.parseInt(args[0])
                + "/workload_test?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC";
        try (var db = new JdbcUnitOfWork(url, "root", System.getenv("BENCH_PASSWORD"), new RecordJsonCodec())) {
            db.readCatalog(tx -> true);
        }
    }
}
