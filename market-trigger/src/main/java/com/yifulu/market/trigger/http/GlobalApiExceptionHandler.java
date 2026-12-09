package com.yifulu.market.trigger.http;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/**
 * {@code /api/**} 全局异常切面：将 Spring MVC 未匹配路由、非法方法或未捕获异常统一翻译为标准
 * {@code HttpEnvelope} JSON 响应；非 {@code /api/**} 路径（控制台静态资源、Actuator 等）原样透传。
 */
@RestControllerAdvice
public class GlobalApiExceptionHandler {
    private final SpringHttpAdapter adapter;

    public GlobalApiExceptionHandler(SpringHttpAdapter adapter) {
        this.adapter = adapter;
    }

    @ExceptionHandler({
            NoResourceFoundException.class,
            NoHandlerFoundException.class,
            HttpRequestMethodNotSupportedException.class
    })
    public ResponseEntity<byte[]> handleNotFound(Exception ex, HttpServletRequest request) throws Exception {
        if (!SpringHttpAdapter.isApiPath(request.getRequestURI())) {
            throw ex;
        }
        return adapter.notFound(request);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<byte[]> handleUnexpected(Exception ex, HttpServletRequest request) throws Exception {
        if (!SpringHttpAdapter.isApiPath(request.getRequestURI())) {
            throw ex;
        }
        return adapter.internalError(request, ex);
    }
}
