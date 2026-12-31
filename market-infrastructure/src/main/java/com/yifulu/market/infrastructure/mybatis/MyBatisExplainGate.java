package com.yifulu.market.infrastructure.mybatis;

import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;
import java.io.IOException;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import javax.sql.DataSource;
import org.apache.ibatis.mapping.BoundSql;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.mapping.SqlCommandType;
import org.apache.ibatis.scripting.defaults.DefaultParameterHandler;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * MyBatis 全量 SQL 补偿门禁（真实 MySQL {@code EXPLAIN FORMAT=JSON}）。
 *
 * <p>补齐 MyBatis 缺少编译期 SQL 校验的短板：遍历 {@link SqlSessionFactory} 注册的全部
 * {@code SELECT} / {@code UPDATE} / {@code DELETE} {@link MappedStatement}，绑定样例参数并在真实 MySQL
 * 上逐条执行 {@code EXPLAIN FORMAT=JSON}：
 * <ol>
 *   <li>任意 SQL 语法错误、表名/列名拼写错误立即失败；</li>
 *   <li>严禁出现无索引全表扫描（{@code access_type == "ALL"}）或全索引扫描（{@code access_type == "index"}），且每个被访问表必须命中预期索引（{@code key != null}）。</li>
 * </ol>
 */
public final class MyBatisExplainGate {
    private static final int MAX_EXPLAIN_JSON_DEPTH = 64;
    private static final int MAX_EXPLAIN_JSON_LENGTH = 4_000_000;
    private static final ObjectMapper EXPLAIN_JSON_MAPPER = createExplainJsonMapper();

    private MyBatisExplainGate() {
    }

    private static ObjectMapper createExplainJsonMapper() {
        var jsonFactory = JsonFactory.builder()
                .streamReadConstraints(StreamReadConstraints.builder()
                        .maxNestingDepth(MAX_EXPLAIN_JSON_DEPTH)
                        .maxDocumentLength(MAX_EXPLAIN_JSON_LENGTH)
                        .build())
                .build();
        return JsonMapper.builder(jsonFactory)
                .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .build();
    }

    /** 对 SqlSessionFactory 中注册的全部 SELECT/UPDATE/DELETE 语句执行真实 MySQL EXPLAIN 校验。 */
    public static ExplainReport verifyAll(
            SqlSessionFactory sessionFactory,
            DataSource dataSource,
            Map<String, Object> sampleParametersByStatementId) {
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        Objects.requireNonNull(dataSource, "dataSource");
        Objects.requireNonNull(sampleParametersByStatementId, "sampleParametersByStatementId");
        List<MappedStatement> targets = collectExplainableStatements(sessionFactory.getConfiguration());
        if (targets.isEmpty()) {
            throw new MyBatisGuardException("SqlSessionFactory 中未注册任何可 EXPLAIN 的 SELECT/UPDATE/DELETE 语句");
        }
        var results = new ArrayList<StatementExplainResult>(targets.size());
        var violations = new ArrayList<String>();
        try (Connection connection = dataSource.getConnection()) {
            for (MappedStatement statement : targets) {
                inspectStatement(connection, statement, sampleParametersByStatementId, results, violations);
            }
        } catch (SQLException ex) {
            throw new MyBatisGuardException("获取 MySQL 连接执行 EXPLAIN 门禁失败: " + ex.getMessage(), ex);
        }
        if (!violations.isEmpty()) {
            throw new MyBatisGuardException(
                    "MyBatis EXPLAIN 门禁检测到 " + violations.size() + " 项违规:\n - "
                            + String.join("\n - ", violations),
                    violations);
        }
        return new ExplainReport(results);
    }

    /** 递归提取 MySQL EXPLAIN FORMAT=JSON 中的全部表访问计划节点（同时供单元测试直接校验）。 */
    public static List<TableAccessPlan> extractTablePlans(String explainJson) {
        JsonNode root = parseExplainJson(explainJson);
        var plans = new ArrayList<TableAccessPlan>();
        collectTableNodes(root, plans);
        return List.copyOf(plans);
    }

    private static JsonNode parseExplainJson(String explainJson) {
        if (explainJson == null || explainJson.isBlank()) {
            throw new MyBatisGuardException("EXPLAIN FORMAT=JSON 返回内容为空");
        }
        try (JsonParser parser = EXPLAIN_JSON_MAPPER.createParser(explainJson)) {
            JsonNode root = EXPLAIN_JSON_MAPPER.readTree(parser);
            if (root == null) {
                throw new MyBatisGuardException("EXPLAIN FORMAT=JSON 返回内容为空");
            }
            if (parser.nextToken() != null) {
                throw new MyBatisGuardException(
                        "EXPLAIN JSON 尾部存在未解析字符，位置=" + parser.currentLocation().getCharOffset());
            }
            return root;
        } catch (IOException ex) {
            throw new MyBatisGuardException("EXPLAIN JSON 解析失败: " + ex.getMessage(), ex);
        }
    }

    private static List<MappedStatement> collectExplainableStatements(Configuration configuration) {
        var uniqueStatements = new LinkedHashMap<String, MappedStatement>();
        Collection<?> rawStatements = configuration.getMappedStatements();
        for (Object rawItem : rawStatements) {
            if (!(rawItem instanceof MappedStatement statement)) {
                continue;
            }
            SqlCommandType commandType = statement.getSqlCommandType();
            if (commandType == SqlCommandType.SELECT
                    || commandType == SqlCommandType.UPDATE
                    || commandType == SqlCommandType.DELETE) {
                uniqueStatements.putIfAbsent(statement.getId(), statement);
            }
        }
        return List.copyOf(uniqueStatements.values());
    }

    private static void inspectStatement(
            Connection connection,
            MappedStatement statement,
            Map<String, Object> sampleParams,
            List<StatementExplainResult> results,
            List<String> violations) {
        String statementId = statement.getId();
        if (!sampleParams.containsKey(statementId)) {
            violations.add(statementId + ": 缺少 EXPLAIN 门禁样例参数，禁止静默跳过");
            return;
        }
        Object paramObject = sampleParams.get(statementId);
        BoundSql boundSql = statement.getBoundSql(paramObject);
        String rawSql = boundSql.getSql().strip();
        String explainSql = "EXPLAIN FORMAT=JSON " + rawSql;
        try (PreparedStatement prepared = connection.prepareStatement(explainSql)) {
            var parameterHandler = new DefaultParameterHandler(statement, paramObject, boundSql);
            parameterHandler.setParameters(prepared);
            String explainJson = readSingleJsonCell(prepared);
            List<TableAccessPlan> plans = extractTablePlans(explainJson);
            validatePlans(statementId, plans, explainJson, violations);
            results.add(
                    new StatementExplainResult(statementId, statement.getSqlCommandType(), rawSql, plans, explainJson));
        } catch (SQLException ex) {
            violations.add(statementId + ": SQL 执行计划解析失败 [" + ex.getSQLState() + "] " + ex.getMessage());
        } catch (MyBatisGuardException ex) {
            violations.add(statementId + ": " + ex.getMessage());
        }
    }

    private static String readSingleJsonCell(PreparedStatement prepared) throws SQLException {
        try (ResultSet resultSet = prepared.executeQuery()) {
            if (!resultSet.next()) {
                throw new MyBatisGuardException("EXPLAIN FORMAT=JSON 未返回结果行");
            }
            return resultSet.getString(1);
        }
    }

    private static void validatePlans(
            String statementId,
            List<TableAccessPlan> plans,
            String rawJson,
            List<String> violations) {
        if (plans.isEmpty()) {
            violations.add(statementId + ": EXPLAIN 未命中任何表访问节点（可能触发 Impossible WHERE 或空表退化）: "
                    + compactSnippet(rawJson));
            return;
        }
        for (TableAccessPlan plan : plans) {
            String accessType = plan.accessType() == null ? "" : plan.accessType().toUpperCase(Locale.ROOT);
            if ("ALL".equals(accessType)) {
                violations.add(statementId + ": 禁止全表扫描 (table=" + plan.tableName()
                        + ", access_type=ALL, rows=" + plan.rowsExaminedPerScan() + ")");
            } else if ("INDEX".equals(accessType)) {
                violations.add(statementId + ": 禁止全索引扫描 (table=" + plan.tableName()
                        + ", access_type=index, key=" + plan.key()
                        + ", rows=" + plan.rowsExaminedPerScan() + ")");
            } else if (plan.key() == null || plan.key().isBlank()) {
                violations.add(statementId + ": 未命中任何主键或二级索引 (table=" + plan.tableName()
                        + ", access_type=" + plan.accessType() + ", key=null)");
            }
        }
    }

    private static void collectTableNodes(JsonNode node, List<TableAccessPlan> sink) {
        if (node == null || node.isNull() || node.isValueNode()) {
            return;
        }
        if (node.isArray()) {
            for (JsonNode item : node) {
                collectTableNodes(item, sink);
            }
            return;
        }
        if (!node.isObject()) {
            return;
        }
        JsonNode tableNode = node.get("table");
        if (tableNode != null && tableNode.isObject()) {
            sink.add(toTableAccessPlan(tableNode));
            // 递归扫描 table 节点内部嵌套的 materialized_from_subquery / attached_subqueries 等子树，
            // 防止外层走索引、内层子查询或派生表全表扫描逃逸门禁。
            for (var nestedEntry : tableNode.properties()) {
                collectTableNodes(nestedEntry.getValue(), sink);
            }
        }
        for (var entry : node.properties()) {
            if (!"table".equals(entry.getKey())) {
                collectTableNodes(entry.getValue(), sink);
            }
        }
    }

    private static TableAccessPlan toTableAccessPlan(JsonNode tableNode) {
        String tableName = asText(tableNode.get("table_name"));
        String accessType = asText(tableNode.get("access_type"));
        String key = asText(tableNode.get("key"));
        long rowsExamined = asLong(tableNode.get("rows_examined_per_scan"));
        JsonNode usingIndexNode = tableNode.get("using_index");
        boolean usingIndex = usingIndexNode != null && usingIndexNode.isBoolean() && usingIndexNode.booleanValue();
        return new TableAccessPlan(tableName, accessType, key, rowsExamined, usingIndex);
    }

    private static String asText(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        return node.isTextual() ? node.textValue() : node.asText();
    }

    private static long asLong(JsonNode node) {
        if (node != null && node.isNumber()) {
            return node.longValue();
        }
        return -1L;
    }

    private static String compactSnippet(String rawJson) {
        String singleLine = rawJson.replace('\n', ' ').replace('\r', ' ').strip();
        return singleLine.length() <= 240 ? singleLine : singleLine.substring(0, 240) + "...";
    }

    /** 单个表访问节点的执行计划摘要。 */
    public record TableAccessPlan(
            String tableName,
            String accessType,
            String key,
            long rowsExaminedPerScan,
            boolean usingIndex) {}

    /** 单条 Mapper 语句的 EXPLAIN 校验结果。 */
    public record StatementExplainResult(
            String statementId,
            SqlCommandType commandType,
            String sql,
            List<TableAccessPlan> tablePlans,
            String rawJson) {}

    /** 全量 EXPLAIN 门禁校验报告。 */
    public record ExplainReport(List<StatementExplainResult> statements) {
        public ExplainReport {
            statements = List.copyOf(statements);
        }

        public StatementExplainResult requireStatement(String statementId) {
            return statements.stream()
                    .filter(item -> item.statementId().equals(statementId))
                    .findFirst()
                    .orElseThrow(() -> new MyBatisGuardException("EXPLAIN 报告中未找到语句: " + statementId));
        }
    }
}
