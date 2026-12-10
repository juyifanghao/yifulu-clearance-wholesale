package com.yifulu.market.verification;

import com.yifulu.market.cases.shared.CaseErrorCodeBootstrap;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.infrastructure.json.CodecErrorCode;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.trigger.HttpStatusMapper;
import com.yifulu.market.trigger.TransportErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Phase 3 FINAL-01 守护测试：验证受控 ErrorCode 唯一定义、HTTP 分类无子串猜测等价映射、
 * 事务确定性拒绝分类（含 WECHAT_RESULT_UNKNOWN 非确定性保护）及业务层零静态裸字符串错误码。
 */
class ErrorCodeGovernanceTest {
    private static final Pattern CALL_HEAD = Pattern
            .compile("\\b(?:new\\s+(?:[A-Za-z0-9_.]+\\.)?BusinessException|(?:[A-Za-z0-9_.]+\\.)?require)\\s*\\(");
    private static final Pattern STRING_CODE_LITERAL = Pattern.compile("\"([A-Z][A-Z0-9_]+)\"");

    private static void registerAllProductionEnums() {
        CaseErrorCodeBootstrap.ensureRegistered();
        ErrorCodeRegistry.register(TransportErrorCode.values());
        ErrorCodeRegistry.register(CodecErrorCode.values());
        ErrorCodeRegistry.register(PersistenceErrorCode.values());
        ErrorCodeRegistry.register(GatewayErrorCode.values());
    }

    @Test
    void allErrorCodeEnumsRegisterUniquelyAndRejectDuplicateDefinitions() {
        registerAllProductionEnums();
        Map<String, ErrorCode> snapshot = ErrorCodeRegistry.snapshot();
        assertTrue(snapshot.size() >= 395, "Expected >= 395 registered ErrorCodes, got " + snapshot.size());

        for (Map.Entry<String, ErrorCode> entry : snapshot.entrySet()) {
            ErrorCode ec = entry.getValue();
            assertNotNull(ec.category(), entry.getKey());
            assertEquals(entry.getKey(), ec.code());
            if (ec instanceof Enum<?> enumConst) {
                assertEquals(enumConst.name(), ec.code(), "Enum constant name must match wire code");
            }
        }

        // Idempotent re-registration of the exact same constant is allowed
        ErrorCodeRegistry.register(TradeErrorCode.ORDER_NOT_PAID);
        assertSame(TradeErrorCode.ORDER_NOT_PAID, ErrorCodeRegistry.find("ORDER_NOT_PAID").orElseThrow());

        // Conflicting duplicate definition of an existing code must fail fast
        ErrorCode conflicting = () -> "ORDER_NOT_PAID";
        assertThrows(IllegalStateException.class, () -> ErrorCodeRegistry.register(conflicting));
    }

    @Test
    void httpStatusFollowsExplicitErrorCategoryWithoutSubstringGuessing() {
        registerAllProductionEnums();

        for (ErrorCode ec : ErrorCodeRegistry.snapshot().values()) {
            int expected = switch (ec.category()) {
                case BAD_REQUEST -> 400;
                case UNAUTHORIZED -> 401;
                case FORBIDDEN -> 403;
                case NOT_FOUND -> 404;
                case CONFLICT -> 409;
                case PAYLOAD_TOO_LARGE -> 413;
                case UNPROCESSABLE -> 422;
                case RATE_LIMITED -> 429;
                case SERVICE_UNAVAILABLE -> 503;
                case INTERNAL -> 500;
            };
            assertEquals(expected, HttpStatusMapper.httpStatus(ec.code()), "Status mismatch for " + ec.code());
        }

        // Verify key 503 / 403 / 409 codes explicitly promoted out of substring heuristics
        assertEquals(503, HttpStatusMapper.httpStatus(IdentityErrorCode.WECHAT_LOGIN_NOT_CONFIGURED.code()));
        assertEquals(503, HttpStatusMapper.httpStatus(PaymentErrorCode.WECHAT_ACCOUNT_NOT_CONFIGURED.code()));
        assertEquals(503, HttpStatusMapper.httpStatus(PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED.code()));
        assertEquals(503, HttpStatusMapper.httpStatus(FulfillmentErrorCode.WAYBILL_NOT_CONFIGURED.code()));
        assertEquals(403, HttpStatusMapper.httpStatus(MerchantErrorCode.SUPPLIER_DISABLED.code()));
        assertEquals(409, HttpStatusMapper.httpStatus(InventoryErrorCode.OUT_OF_STOCK.code()));

        // Negative counterexamples: unregistered codes with FORBIDDEN/CONFLICT/NOT_CONFIGURED substrings stay 422
        assertEquals(422, HttpStatusMapper.httpStatus("UNKNOWN_FIELD_FORBIDDEN"));
        assertEquals(422, HttpStatusMapper.httpStatus("SYNTHETIC_CUSTOM_CONFLICT"));
        assertEquals(422, HttpStatusMapper.httpStatus("SYNTHETIC_CUSTOM_FORBIDDEN"));
        assertEquals(422, HttpStatusMapper.httpStatus("SYNTHETIC_CUSTOM_NOT_CONFIGURED"));
    }

    @Test
    void definiteRejectionPreservesTransactionOutcomeAndProtectsUnknownGatewayStates() {
        registerAllProductionEnums();

        // Unknown external outcomes & retryable/concurrency/auth rejections must NOT be marked definite action REJECTED
        for (ErrorCode nonDefinite : List.of(
                CommonErrorCode.DATABASE_RETRYABLE_CONFLICT,
                CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT,
                CommonErrorCode.VERSION_CONFLICT,
                CommonErrorCode.UNIQUE_CLAIM_CONFLICT,
                CommonErrorCode.IDEMPOTENCY_CONFLICT,
                CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT,
                CommonErrorCode.UNAUTHORIZED,
                CommonErrorCode.FORBIDDEN,
                CommonErrorCode.NOT_FOUND,
                CommonErrorCode.RATE_LIMITED,
                MerchantErrorCode.SUPPLIER_DISABLED,
                PaymentErrorCode.PAYMENT_RESULT_UNKNOWN,
                PaymentErrorCode.WECHAT_REFUND_STATE_UNKNOWN,
                PaymentErrorCode.WECHAT_RESULT_UNKNOWN,
                FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN)) {
            assertFalse(CaseSupport.isDefiniteActionRejection(new BusinessException(nonDefinite)),
                    "Expected non-definite txOutcome classification for " + nonDefinite.code());
        }

        assertFalse(CaseSupport.isDefiniteActionRejection(
                new DatabaseRetryableConflict(new SQLException("deadlock", "40001", 1213))));
        assertFalse(CaseSupport.isDefiniteActionRejection(new BusinessException("WECHAT_HTTP_503")));
        assertFalse(CaseSupport.isDefiniteActionRejection(new BusinessException("WECHAT_SHIPPING_HTTP_502")));
        assertFalse(CaseSupport.isDefiniteActionRejection(new BusinessException("WECHAT_TOKEN_HTTP_500")));

        // Deterministic business rule & stock rejections inside action must remain definite REJECTED
        for (ErrorCode definite : List.of(
                InventoryErrorCode.OUT_OF_STOCK,
                TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW,
                TradeErrorCode.ORDER_NOT_PAID,
                CommonErrorCode.INVALID_QUANTITY)) {
            assertTrue(CaseSupport.isDefiniteActionRejection(new BusinessException(definite)),
                    "Expected definite action rejection for " + definite.code());
        }
        assertTrue(CaseSupport.isDefiniteActionRejection(new BusinessException("INVALID_TITLE")));
        assertTrue(CaseSupport.isDefiniteActionRejection(new BusinessException("MISSING_BUYER")));

        // CodedEnum exposes typed ErrorCode
        assertSame(TradeErrorCode.INVALID_ORDER_STATE, TradeOrderState.ACTIVE.invalidError());
        assertEquals("INVALID_ORDER_STATE", TradeOrderState.ACTIVE.invalidCode());
        assertEquals(ErrorCategory.UNPROCESSABLE, new BusinessException(TradeErrorCode.ORDER_NOT_PAID).category());
    }

    @Test
    void domainCaseTriggerAndApiModulesContainZeroStaticStringBusinessExceptions() throws IOException {
        Path repoRoot = resolveRepoRoot();
        List<String> violations = new ArrayList<>();
        for (String module : List.of("market-api", "market-domain", "market-case", "market-trigger")) {
            Path srcDir = repoRoot.resolve(module).resolve("src/main/java");
            try (Stream<Path> walk = Files.walk(srcDir)) {
                for (Path file : walk.filter(p -> p.toString().endsWith(".java")).toList()) {
                    String content = stripComments(Files.readString(file));
                    for (String literal : extractStaticStringErrorArguments(content)) {
                        violations.add(repoRoot.relativize(file) + " -> \"" + literal + "\"");
                    }
                }
            }
        }
        assertEquals(List.of(), violations, "Static string error codes must use typed ErrorCode enums");
        assertEquals(
                List.of("SELLER_TYPE_NOT_ENABLED", "ROLE_CODE_CONFLICT"),
                extractStaticStringErrorArguments("""
                        throw new com.yifulu.market.types.BusinessException("SELLER_TYPE_NOT_ENABLED");
                        com.yifulu.market.types.BusinessException.require(ok, "ROLE_CODE_CONFLICT");
                        """),
                "Governance extractor must also catch fully-qualified BusinessException string literals");
    }

    private static Path resolveRepoRoot() {
        Path current = Path.of("").toAbsolutePath();
        while (current != null && !Files.exists(current.resolve("market-domain/pom.xml"))) {
            current = current.getParent();
        }
        assertNotNull(current, "Could not locate repository root");
        return current;
    }

    private static List<String> extractStaticStringErrorArguments(String src) {
        List<String> found = new ArrayList<>();
        Matcher m = CALL_HEAD.matcher(src);
        while (m.find()) {
            String head = m.group();
            boolean isRequire = head.contains("require");
            int openParen = m.end() - 1;
            List<String> args = splitTopLevelArgs(src, openParen);
            String codeArg = null;
            if (!isRequire && args.size() == 1) {
                codeArg = args.get(0);
            } else if (isRequire && args.size() == 2) {
                codeArg = args.get(1);
            }
            if (codeArg == null) {
                continue;
            }
            int qMark = codeArg.indexOf('?');
            String target = qMark >= 0 ? codeArg.substring(qMark + 1) : codeArg;
            Matcher lit = STRING_CODE_LITERAL.matcher(target);
            while (lit.find()) {
                found.add(lit.group(1));
            }
        }
        return found;
    }

    private static List<String> splitTopLevelArgs(String src, int openParen) {
        List<String> args = new ArrayList<>();
        int depth = 0;
        int start = openParen + 1;
        boolean inString = false;
        for (int i = openParen; i < src.length(); i++) {
            char ch = src.charAt(i);
            if (ch == '"' && (i == 0 || src.charAt(i - 1) != '\\')) {
                inString = !inString;
                continue;
            }
            if (inString) {
                continue;
            }
            if (ch == '(') {
                depth++;
            } else if (ch == ')') {
                depth--;
                if (depth == 0) {
                    args.add(src.substring(start, i).trim());
                    return args;
                }
            } else if (ch == ',' && depth == 1) {
                args.add(src.substring(start, i).trim());
                start = i + 1;
            }
        }
        return List.of();
    }

    private static String stripComments(String src) {
        return src.replaceAll("(?s)/\\*.*?\\*/", " ").replaceAll("(?m)//.*$", "");
    }
}
