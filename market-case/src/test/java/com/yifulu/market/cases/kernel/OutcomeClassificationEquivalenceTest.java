package com.yifulu.market.cases.kernel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.CaseErrorCodeBootstrap;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * 场景 10：新命令内核 {@link OutcomeClassificationInterceptor#isDefiniteActionRejection(BusinessException)}
 * 与存量 {@link CaseSupport#isDefiniteActionRejection(BusinessException)} 全量交叉等价校验。
 */
class OutcomeClassificationEquivalenceTest {
    @Test
    void outcomeClassificationMatchesCaseSupportAcrossAllRegisteredAndEdgeErrorCodes() {
        CaseErrorCodeBootstrap.ensureRegistered();
        Map<String, ErrorCode> snapshot = ErrorCodeRegistry.snapshot();
        assertTrue(snapshot.size() >= 300, "应加载全部核心与领域受控错误码，当前仅: " + snapshot.size());

        for (ErrorCode errorCode : snapshot.values()) {
            BusinessException sample = new BusinessException(errorCode);
            assertEquals(
                    CaseSupport.isDefiniteActionRejection(sample),
                    OutcomeClassificationInterceptor.isDefiniteActionRejection(sample),
                    "错误码分类与 CaseSupport 不一致: " + errorCode.code());
        }

        // 特殊边界与未注册瞬态错误码等价校验
        assertEquals(
                CaseSupport.isDefiniteActionRejection(null),
                OutcomeClassificationInterceptor.isDefiniteActionRejection(null));
        assertFalse(OutcomeClassificationInterceptor.isDefiniteActionRejection(null));

        DatabaseRetryableConflict retryable = new DatabaseRetryableConflict(
                new SQLException("deadlock", "40001", 1213));
        assertEquals(
                CaseSupport.isDefiniteActionRejection(retryable),
                OutcomeClassificationInterceptor.isDefiniteActionRejection(retryable));
        assertFalse(OutcomeClassificationInterceptor.isDefiniteActionRejection(retryable));

        for (String edgeCode : List.of(
                "",
                "   ",
                "REQUEST_TIMEOUT",
                "INTERNAL_ERROR",
                "WECHAT_HTTP_503",
                "WECHAT_SHIPPING_HTTP_502",
                "WECHAT_TOKEN_HTTP_500",
                "INVALID_TITLE",
                "MISSING_BUYER")) {
            BusinessException edge = new BusinessException(edgeCode);
            assertEquals(
                    CaseSupport.isDefiniteActionRejection(edge),
                    OutcomeClassificationInterceptor.isDefiniteActionRejection(edge),
                    "边界错误码分类与 CaseSupport 不一致: " + edgeCode);
        }
    }
}
