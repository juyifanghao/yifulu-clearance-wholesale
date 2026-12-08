package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.CaseErrorCodeBootstrap;
import com.yifulu.market.cases.CommandExecutionOutcome;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.types.ErrorCode;
import java.util.Optional;

/**
 * 服务端事务结论分类拦截器：严格继承 {@code CaseSupport.CommandOutcomeScope} 与
 * {@code isDefiniteActionRejection} 语义，区分确定性业务拒绝（REJECTED）与未提交/未知结果异常（UNKNOWN），
 * 绝不将未分类瞬态异常伪装为成功或确定性拒绝。
 */
public final class OutcomeClassificationInterceptor implements CommandInterceptor {
    private static final String WECHAT_HTTP_PREFIX = "WECHAT_HTTP_";
    private static final String WECHAT_SHIPPING_HTTP_PREFIX = "WECHAT_SHIPPING_HTTP_";
    private static final String WECHAT_TOKEN_HTTP_PREFIX = "WECHAT_TOKEN_HTTP_";

    static {
        CaseErrorCodeBootstrap.ensureRegistered();
    }

    /** 传输层未完成类加载前的兜底非确定性错误码，防止超时或内部异常被误判为确定性业务拒绝。 */
    private enum UnregisteredTransientCode {
        REQUEST_TIMEOUT, INTERNAL_ERROR;

        private static boolean matches(String code) {
            for (UnregisteredTransientCode candidate : values()) {
                if (candidate.name().equals(code)) {
                    return true;
                }
            }
            return false;
        }
    }

    /** 判断业务异常是否属于可在进入动作阶段后明确判定为 {@code TxOutcome.REJECTED} 的确定性拒绝。 */
    public static boolean isDefiniteActionRejection(BusinessException businessException) {
        if (businessException == null || businessException instanceof DatabaseRetryableConflict) {
            return false;
        }
        String code = businessException.code();
        if (code == null || code.isBlank()) {
            return false;
        }
        Optional<ErrorCode> registered = businessException.errorCode();
        if (registered.isPresent()) {
            return registered.get().definiteRejection();
        }
        if (UnregisteredTransientCode.matches(code)) {
            return false;
        }
        return !code.startsWith(WECHAT_HTTP_PREFIX)
                && !code.startsWith(WECHAT_SHIPPING_HTTP_PREFIX)
                && !code.startsWith(WECHAT_TOKEN_HTTP_PREFIX);
    }

    @Override
    public <C, R> CommandResult<R> intercept(CommandContext<C> context, CommandInterceptorChain<C, R> chain) {
        try {
            CommandResult<R> result = chain.proceed(context);
            CommandExecutionOutcome committed = CommandExecutionOutcome.committed(result.replayed());
            context.setExecutionOutcome(committed);
            KernelOutcomeScope.recordCurrent(committed);
            return result;
        } catch (BusinessException businessFailure) {
            CommandExecutionOutcome classified = classifyBusinessFailure(context, businessFailure);
            context.setExecutionOutcome(classified);
            KernelOutcomeScope.recordCurrent(classified);
            throw businessFailure;
        } catch (RuntimeException | Error unexpectedFailure) {
            context.setExecutionOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
            KernelOutcomeScope.recordCurrent(CommandExecutionOutcome.UNKNOWN_OUTCOME);
            throw unexpectedFailure;
        }
    }

    private static CommandExecutionOutcome classifyBusinessFailure(
            CommandContext<?> context,
            BusinessException businessFailure) {
        if (context.executionOutcome().isPresent()) {
            return context.executionOutcome().get();
        }
        if (context.enteredAction() && isDefiniteActionRejection(businessFailure)) {
            return CommandExecutionOutcome.REJECTED_OUTCOME;
        }
        return CommandExecutionOutcome.UNKNOWN_OUTCOME;
    }
}
