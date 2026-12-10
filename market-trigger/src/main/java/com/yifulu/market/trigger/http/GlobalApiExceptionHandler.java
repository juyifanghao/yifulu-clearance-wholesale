package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.common.ApiCommandErrorResponseDTO;
import com.yifulu.market.api.dto.common.ApiErrorResponseDTO;
import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.shared.TxOutcome;
import com.yifulu.market.trigger.HttpStatusMapper;
import com.yifulu.market.trigger.TransportErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.util.Comparator;
import java.util.Objects;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.FieldError;
import org.springframework.validation.ObjectError;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.multipart.support.MissingServletRequestPartException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/**
 * {@code /api/**} 原生全局异常切面：
 * 将业务异常（含 {@code DatabaseRetryableConflict} suppressed 诊断日志）、JSON/参数校验异常、
 * 404/405 路由不匹配及未预期异常统一输出为 {@link ApiErrorResponseDTO} 或带 {@code txOutcome} 的
 * {@link ApiCommandErrorResponseDTO}；非 {@code /api/**} 路径（控制台静态资源、Actuator 等）原样透传。
 */
@RestControllerAdvice
public class GlobalApiExceptionHandler {
    private static final MediaType UTF8_APPLICATION_JSON = new MediaType(
            MediaType.APPLICATION_JSON, StandardCharsets.UTF_8);

    private final ReadOnlyCaseRuntime runtime;

    public GlobalApiExceptionHandler(ReadOnlyCaseRuntime runtime) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    @ExceptionHandler(BusinessException.class)
    public ResponseEntity<HttpData> handleBusinessException(BusinessException ex, HttpServletRequest request)
            throws Exception {
        if (!RequestContext.isApiPath(request.getRequestURI())) {
            throw ex;
        }
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        int status = HttpStatusMapper.httpStatus(ex);
        var fields = ApiRequestPreflightFilter.requestFields(
                requestId,
                request.getMethod(),
                request.getRequestURI(),
                RequestContext.resolveActorId(request),
                status,
                ex.code(),
                RequestContext.getStartNanos(request));
        var conflict = ApiRequestPreflightFilter.extractRetryableConflict(ex);
        if (conflict != null) {
            fields.put("dbSqlState", conflict.sqlState());
            fields.put("dbVendorCode", conflict.vendorCode());
            fields.put("dbAttempts", conflict.attempts());
            fields.put("dbCleanupFailures", conflict.cleanupFailures());
            runtime.log().warn("http.business_rejected", fields);
        } else if (status >= 500 || status == 429) {
            runtime.log().warn("http.business_rejected", fields);
        } else {
            runtime.log().info("http.request", fields);
        }
        RequestContext.markAccessLogHandled(request);
        return buildErrorResponse(request, requestId, status, ex.code(), resolveTxOutcome(request));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<HttpData> handleMessageNotReadable(
            HttpMessageNotReadableException ex, HttpServletRequest request) throws Exception {
        if (!RequestContext.isApiPath(request.getRequestURI())) {
            throw ex;
        }
        BusinessException bizCause = findBusinessExceptionCause(ex);
        if (bizCause != null) {
            return handleBusinessException(bizCause, request);
        }
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        String code = "INVALID_JSON";
        int status = HttpStatusMapper.httpStatus(code);
        runtime.log().info("http.request", ApiRequestPreflightFilter.requestFields(
                requestId,
                request.getMethod(),
                request.getRequestURI(),
                RequestContext.resolveActorId(request),
                status,
                code,
                RequestContext.getStartNanos(request)));
        RequestContext.markAccessLogHandled(request);
        return buildErrorResponse(request, requestId, status, code, TxOutcome.UNKNOWN);
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<HttpData> handleMaxUploadSizeExceeded(
            MaxUploadSizeExceededException ex, HttpServletRequest request) throws Exception {
        if (!RequestContext.isApiPath(request.getRequestURI())) {
            throw ex;
        }
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        String code = TransportErrorCode.REQUEST_TOO_LARGE.code();
        runtime.log().warn("http.payload_too_large", ApiRequestPreflightFilter.requestFields(
                requestId,
                request.getMethod(),
                request.getRequestURI(),
                RequestContext.resolveActorId(request),
                413,
                code,
                RequestContext.getStartNanos(request)));
        RequestContext.markAccessLogHandled(request);
        return buildErrorResponse(request, requestId, 413, code, TxOutcome.UNKNOWN);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<HttpData> handleMethodArgumentNotValid(
            MethodArgumentNotValidException ex, HttpServletRequest request) throws Exception {
        if (!RequestContext.isApiPath(request.getRequestURI())) {
            throw ex;
        }
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        String code = resolveValidationErrorCode(ex);
        int status = HttpStatusMapper.httpStatus(code);
        runtime.log().info("http.request", ApiRequestPreflightFilter.requestFields(
                requestId,
                request.getMethod(),
                request.getRequestURI(),
                RequestContext.resolveActorId(request),
                status,
                code,
                RequestContext.getStartNanos(request)));
        RequestContext.markAccessLogHandled(request);
        return buildErrorResponse(request, requestId, status, code, TxOutcome.REJECTED);
    }

    @ExceptionHandler(HandlerMethodValidationException.class)
    public ResponseEntity<HttpData> handleMethodValidation(
            HandlerMethodValidationException ex, HttpServletRequest request) throws Exception {
        if (!RequestContext.isApiPath(request.getRequestURI())) {
            throw ex;
        }
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        String code = CommonErrorCode.INVALID_ARGUMENT.code();
        int status = HttpStatusMapper.httpStatus(code);
        runtime.log().info("http.request", ApiRequestPreflightFilter.requestFields(
                requestId,
                request.getMethod(),
                request.getRequestURI(),
                RequestContext.resolveActorId(request),
                status,
                code,
                RequestContext.getStartNanos(request)));
        RequestContext.markAccessLogHandled(request);
        return buildErrorResponse(request, requestId, status, code, TxOutcome.REJECTED);
    }

    @ExceptionHandler({
            IllegalArgumentException.class,
            MissingServletRequestParameterException.class,
            MissingServletRequestPartException.class,
            MultipartException.class,
            MethodArgumentTypeMismatchException.class,
            ServletRequestBindingException.class,
            HttpMediaTypeNotSupportedException.class
    })
    public ResponseEntity<HttpData> handleBadRequest(Exception ex, HttpServletRequest request) throws Exception {
        if (!RequestContext.isApiPath(request.getRequestURI())) {
            throw ex;
        }
        BusinessException bizCause = findBusinessExceptionCause(ex);
        if (bizCause != null) {
            return handleBusinessException(bizCause, request);
        }
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        String code = TransportErrorCode.INVALID_REQUEST.code();
        runtime.log().warn("http.invalid_request", ApiRequestPreflightFilter.requestFields(
                requestId,
                request.getMethod(),
                request.getRequestURI(),
                RequestContext.resolveActorId(request),
                400,
                code,
                RequestContext.getStartNanos(request)));
        RequestContext.markAccessLogHandled(request);
        return buildErrorResponse(request, requestId, 400, code, TxOutcome.UNKNOWN);
    }

    @ExceptionHandler({
            NoResourceFoundException.class,
            NoHandlerFoundException.class,
            HttpRequestMethodNotSupportedException.class
    })
    public ResponseEntity<HttpData> handleNotFound(Exception ex, HttpServletRequest request) throws Exception {
        if (!RequestContext.isApiPath(request.getRequestURI())) {
            throw ex;
        }
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        String code = CommonErrorCode.NOT_FOUND.code();
        runtime.log().info("http.request", ApiRequestPreflightFilter.requestFields(
                requestId,
                request.getMethod(),
                request.getRequestURI(),
                RequestContext.resolveActorId(request),
                404,
                code,
                RequestContext.getStartNanos(request)));
        RequestContext.markAccessLogHandled(request);
        return buildErrorResponse(request, requestId, 404, code, TxOutcome.UNKNOWN);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<HttpData> handleUnexpected(Exception ex, HttpServletRequest request) throws Exception {
        if (!RequestContext.isApiPath(request.getRequestURI())) {
            throw ex;
        }
        BusinessException bizCause = findBusinessExceptionCause(ex);
        if (bizCause != null) {
            return handleBusinessException(bizCause, request);
        }
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        String code = TransportErrorCode.INTERNAL_ERROR.code();
        runtime.log().error("http.internal_error", ApiRequestPreflightFilter.requestFields(
                requestId,
                request.getMethod(),
                request.getRequestURI(),
                RequestContext.resolveActorId(request),
                500,
                code,
                RequestContext.getStartNanos(request)), ex);
        RequestContext.markAccessLogHandled(request);
        return buildErrorResponse(request, requestId, 500, code, TxOutcome.UNKNOWN);
    }

    private static ResponseEntity<HttpData> buildErrorResponse(
            HttpServletRequest request, String requestId, int status, String code, TxOutcome txOutcome) {
        boolean commandWrite = RequestContext.isCommandEndpoint(request)
                || HttpStatusMapper.isCommandWriteRoute(request.getMethod(), request.getRequestURI());
        HttpData body = commandWrite
                ? ApiCommandErrorResponseDTO.of(requestId, code, txOutcome.name())
                : ApiErrorResponseDTO.of(requestId, code);
        return ResponseEntity.status(status)
                .contentType(UTF8_APPLICATION_JSON)
                .header("X-Request-Id", requestId)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .body(body);
    }

    private static TxOutcome resolveTxOutcome(HttpServletRequest request) {
        CommandExecutionOutcome outcome = RequestContext.getCommandOutcome(request);
        return outcome != null ? outcome.txOutcome() : TxOutcome.UNKNOWN;
    }

    private static String resolveValidationErrorCode(MethodArgumentNotValidException ex) {
        var bindingResult = ex.getBindingResult();
        if (bindingResult != null) {
            var fieldErrors = bindingResult.getFieldErrors().stream()
                    .sorted(Comparator.comparing(FieldError::getField))
                    .toList();
            for (FieldError error : fieldErrors) {
                String msg = error.getDefaultMessage();
                if (msg != null && !msg.isBlank() && ErrorCodeRegistry.find(msg).isPresent()) {
                    return msg;
                }
            }
            for (ObjectError error : bindingResult.getGlobalErrors()) {
                String msg = error.getDefaultMessage();
                if (msg != null && !msg.isBlank() && ErrorCodeRegistry.find(msg).isPresent()) {
                    return msg;
                }
            }
        }
        return CommonErrorCode.INVALID_ARGUMENT.code();
    }

    private static BusinessException findBusinessExceptionCause(Throwable ex) {
        for (Throwable cur = ex; cur != null; cur = cur.getCause()) {
            if (cur instanceof BusinessException biz) {
                return biz;
            }
        }
        return null;
    }
}
