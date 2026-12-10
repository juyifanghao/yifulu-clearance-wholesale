package com.yifulu.market.cases;

import com.yifulu.market.cases.shared.CaseErrorCodeBootstrap;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.DefaultCommandKernel;
import com.yifulu.market.cases.shared.KernelOutcomeScope;
import com.yifulu.market.cases.shared.TxOutcome;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * 写命令事务结论分类与作用域单测：验证 {@link DefaultCommandKernel#isDefiniteActionRejection(BusinessException)}、
 * {@link CaseSupport#isDefiniteActionRejection(BusinessException)} 与 {@link KernelOutcomeScope} 语义等价与防误判红线。
 */
class CommandOutcomeClassificationTest {
    @Test
    void outcomeClassificationMatchesRegisteredAndEdgeErrorCodes() {
        CaseErrorCodeBootstrap.ensureRegistered();
        Map<String, ErrorCode> snapshot = ErrorCodeRegistry.snapshot();
        assertTrue(snapshot.size() >= 300, "应加载全部核心与领域受控错误码，当前仅: " + snapshot.size());

        for (ErrorCode errorCode : snapshot.values()) {
            BusinessException sample = new BusinessException(errorCode);
            assertEquals(
                    errorCode.definiteRejection(),
                    DefaultCommandKernel.isDefiniteActionRejection(sample),
                    "错误码分类与注册定义不一致: " + errorCode.code());
            assertEquals(
                    CaseSupport.isDefiniteActionRejection(sample),
                    DefaultCommandKernel.isDefiniteActionRejection(sample),
                    "错误码分类与 CaseSupport 不一致: " + errorCode.code());
        }

        assertFalse(DefaultCommandKernel.isDefiniteActionRejection(null));
        assertFalse(CaseSupport.isDefiniteActionRejection(null));

        DatabaseRetryableConflict retryable = new DatabaseRetryableConflict(
                new SQLException("deadlock", "40001", 1213));
        assertFalse(DefaultCommandKernel.isDefiniteActionRejection(retryable));
        assertFalse(CaseSupport.isDefiniteActionRejection(retryable));

        for (String transientCode : List.of(
                "",
                "   ",
                "REQUEST_TIMEOUT",
                "INTERNAL_ERROR",
                "WECHAT_HTTP_503",
                "WECHAT_SHIPPING_HTTP_502",
                "WECHAT_TOKEN_HTTP_500")) {
            BusinessException edge = new BusinessException(transientCode);
            assertFalse(DefaultCommandKernel.isDefiniteActionRejection(edge),
                    "瞬态/未知边界错误码不得判为确定性拒绝: " + transientCode);
            assertEquals(
                    CaseSupport.isDefiniteActionRejection(edge),
                    DefaultCommandKernel.isDefiniteActionRejection(edge));
        }

        for (String definiteCode : List.of("INVALID_TITLE", "MISSING_BUYER")) {
            BusinessException edge = new BusinessException(definiteCode);
            assertTrue(DefaultCommandKernel.isDefiniteActionRejection(edge),
                    "确定性业务边界错误码应判为确定性拒绝: " + definiteCode);
            assertEquals(
                    CaseSupport.isDefiniteActionRejection(edge),
                    DefaultCommandKernel.isDefiniteActionRejection(edge));
        }
    }

    @Test
    void outcomeScopeDefaultsToUnknownAndRestoresNestedScope() {
        try (KernelOutcomeScope outer = DefaultCommandKernel.openCommandOutcomeScope()) {
            assertEquals(TxOutcome.UNKNOWN, outer.txOutcome());
            KernelOutcomeScope.recordCurrent(CommandExecutionOutcome.REJECTED_OUTCOME);
            assertEquals(TxOutcome.REJECTED, outer.txOutcome());

            try (KernelOutcomeScope inner = KernelOutcomeScope.open()) {
                assertEquals(TxOutcome.UNKNOWN, inner.txOutcome());
                KernelOutcomeScope.recordCurrent(CommandExecutionOutcome.committed(true));
                assertEquals(TxOutcome.COMMITTED, inner.txOutcome());
                assertTrue(inner.outcome().replayed());
            }

            assertEquals(TxOutcome.REJECTED, outer.txOutcome());
        }
    }
}
