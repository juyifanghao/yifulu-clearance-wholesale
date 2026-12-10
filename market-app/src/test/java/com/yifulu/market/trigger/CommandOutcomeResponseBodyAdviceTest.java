package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.yifulu.market.api.dto.common.ApiCommandErrorResponseDTO;
import com.yifulu.market.api.dto.common.ApiCommandResponseDTO;
import com.yifulu.market.api.dto.common.ApiDataResponseDTO;
import com.yifulu.market.api.dto.common.ApiErrorResponseDTO;
import com.yifulu.market.api.dto.identity.LogoutResponseDTO;
import com.yifulu.market.api.dto.fulfillment.PickupCodeResponseDTO;
import com.yifulu.market.app.spring.CommandOutcomeResponseBodyAdvice;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.trigger.http.RequestContext;
import com.yifulu.market.trigger.http.SampleTypedTestController;
import com.yifulu.market.trigger.http.StrictRecordJsonHttpMessageConverter;
import jakarta.servlet.http.HttpServletRequest;
import java.lang.reflect.Method;
import org.junit.jupiter.api.Test;
import org.springframework.core.MethodParameter;
import org.springframework.http.MediaType;
import org.springframework.http.converter.ByteArrayHttpMessageConverter;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.http.server.ServletServerHttpResponse;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

class CommandOutcomeResponseBodyAdviceTest {

    private final CommandOutcomeResponseBodyAdvice advice = new CommandOutcomeResponseBodyAdvice();

    @RestController
    static class OutsideTriggerHttpController {
        @GetMapping("/outside/ping")
        LogoutResponseDTO ping() {
            return new LogoutResponseDTO(true);
        }
    }

    @Test
    void supportsOnlyCommandEndpointsAndHttpDataReturnsWhileSkippingLegacyBytesVoidStringAndRawMap()
            throws Exception {
        assertTrue(advice.supports(returnParam("commandWrite", OrderIdRequestDTO.class, HttpServletRequest.class),
                StrictRecordJsonHttpMessageConverter.class));
        assertTrue(advice.supports(returnParam("standardRead"), StrictRecordJsonHttpMessageConverter.class));
        assertTrue(advice.supports(returnParam("pageRead"), StrictRecordJsonHttpMessageConverter.class));
        assertTrue(advice.supports(returnParam("categoryList"), StrictRecordJsonHttpMessageConverter.class));
        assertTrue(advice.supports(returnParam("errorEnvelope"), StrictRecordJsonHttpMessageConverter.class));
        assertTrue(advice.supports(returnParam("commandErrorEnvelope"), StrictRecordJsonHttpMessageConverter.class));

        // 对存量 ResponseEntity<byte[]>、byte[]、Void、void、String 与非 DTO Map 零干扰
        assertFalse(advice.supports(returnParam("legacyBytes"), ByteArrayHttpMessageConverter.class));
        assertFalse(advice.supports(returnParam("directBytes"), ByteArrayHttpMessageConverter.class));
        assertFalse(advice.supports(returnParam("noContent"), StrictRecordJsonHttpMessageConverter.class));
        assertFalse(advice.supports(returnParam("primitiveVoid"), StrictRecordJsonHttpMessageConverter.class));
        assertFalse(advice.supports(returnParam("csvText"), StrictRecordJsonHttpMessageConverter.class));
        assertFalse(advice.supports(returnParam("rawMap"), StrictRecordJsonHttpMessageConverter.class));
    }

    @Test
    void wrapsCommandEndpointWithTxOutcomeAndReplayFlagAndSetsSecurityHeaders() throws Exception {
        MethodParameter cmdParam = returnParam("commandWrite", OrderIdRequestDTO.class, HttpServletRequest.class);

        // 首次提交（无显式 outcome 属性时默认 COMMITTED + replayed=false）
        MockHttpServletRequest req1 = new MockHttpServletRequest("POST", "/test/cmd");
        req1.addHeader("X-Request-Id", "req-cmd-first-001");
        MockHttpServletResponse res1 = new MockHttpServletResponse();
        var serverRes1 = new ServletServerHttpResponse(res1);
        var payload = new PickupCodeResponseDTO("88886666");

        Object wrapped1 = advice.beforeBodyWrite(
                payload,
                cmdParam,
                MediaType.APPLICATION_JSON,
                StrictRecordJsonHttpMessageConverter.class,
                new ServletServerHttpRequest(req1),
                serverRes1);
        serverRes1.flush();

        ApiCommandResponseDTO<?> cmdEnv1 = assertInstanceOf(ApiCommandResponseDTO.class, wrapped1);
        assertEquals("req-cmd-first-001", cmdEnv1.requestId());
        assertEquals("COMMITTED", cmdEnv1.txOutcome());
        assertFalse(cmdEnv1.replayed());
        assertSame(payload, cmdEnv1.data());
        assertEquals("req-cmd-first-001", res1.getHeader("X-Request-Id"));
        assertEquals("no-store", res1.getHeader("Cache-Control"));
        assertEquals("nosniff", res1.getHeader("X-Content-Type-Options"));

        // 幂等重放（RequestContext 记录 replayed=true）
        MockHttpServletRequest req2 = new MockHttpServletRequest("POST", "/test/cmd");
        RequestContext.setRequestId(req2, "req-cmd-replay-002");
        RequestContext.setCommandOutcome(req2, CommandExecutionOutcome.committed(true));
        MockHttpServletResponse res2 = new MockHttpServletResponse();
        var serverRes2 = new ServletServerHttpResponse(res2);

        Object wrapped2 = advice.beforeBodyWrite(
                payload,
                cmdParam,
                MediaType.APPLICATION_JSON,
                StrictRecordJsonHttpMessageConverter.class,
                new ServletServerHttpRequest(req2),
                serverRes2);
        serverRes2.flush();

        ApiCommandResponseDTO<?> cmdEnv2 = assertInstanceOf(ApiCommandResponseDTO.class, wrapped2);
        assertEquals("req-cmd-replay-002", cmdEnv2.requestId());
        assertEquals("COMMITTED", cmdEnv2.txOutcome());
        assertTrue(cmdEnv2.replayed());
        assertEquals("req-cmd-replay-002", res2.getHeader("X-Request-Id"));
    }

    @Test
    void wrapsStandardReadInApiDataEnvelopeAndPassesThroughPreWrappedEnvelopesBytesAndNull() throws Exception {
        MethodParameter readParam = returnParam("standardRead");
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/test/read");
        req.addHeader("X-Request-Id", "req-read-0001");
        MockHttpServletResponse res = new MockHttpServletResponse();
        var serverRes = new ServletServerHttpResponse(res);
        var logout = new LogoutResponseDTO(true);

        Object wrapped = advice.beforeBodyWrite(
                logout,
                readParam,
                MediaType.APPLICATION_JSON,
                StrictRecordJsonHttpMessageConverter.class,
                new ServletServerHttpRequest(req),
                serverRes);
        serverRes.flush();

        ApiDataResponseDTO<?> dataEnv = assertInstanceOf(ApiDataResponseDTO.class, wrapped);
        assertEquals("req-read-0001", dataEnv.requestId());
        assertSame(logout, dataEnv.data());
        assertEquals("req-read-0001", res.getHeader("X-Request-Id"));
        assertEquals("no-store", res.getHeader("Cache-Control"));
        assertEquals("nosniff", res.getHeader("X-Content-Type-Options"));

        // 已包装的错误信封与成功信封绝不二次包装
        var errEnv = ApiErrorResponseDTO.of("req-err-404", "NOT_FOUND");
        MockHttpServletResponse errRes = new MockHttpServletResponse();
        var errServerRes = new ServletServerHttpResponse(errRes);
        Object errOut = advice.beforeBodyWrite(
                errEnv,
                returnParam("errorEnvelope"),
                MediaType.APPLICATION_JSON,
                StrictRecordJsonHttpMessageConverter.class,
                new ServletServerHttpRequest(new MockHttpServletRequest("GET", "/test/error-envelope")),
                errServerRes);
        errServerRes.flush();
        assertSame(errEnv, errOut);
        assertEquals("req-err-404", errRes.getHeader("X-Request-Id"));

        var cmdErrEnv = ApiCommandErrorResponseDTO.of("req-err-409", "VERSION_CONFLICT", "REJECTED");
        MockHttpServletResponse cmdErrRes = new MockHttpServletResponse();
        var cmdErrServerRes = new ServletServerHttpResponse(cmdErrRes);
        Object cmdErrOut = advice.beforeBodyWrite(
                cmdErrEnv,
                returnParam("commandErrorEnvelope"),
                MediaType.APPLICATION_JSON,
                StrictRecordJsonHttpMessageConverter.class,
                new ServletServerHttpRequest(new MockHttpServletRequest("GET", "/test/command-error-envelope")),
                cmdErrServerRes);
        cmdErrServerRes.flush();
        assertSame(cmdErrEnv, cmdErrOut);
        assertEquals("req-err-409", cmdErrRes.getHeader("X-Request-Id"));

        // null 与 byte[] 透传
        assertNull(advice.beforeBodyWrite(
                null,
                readParam,
                MediaType.APPLICATION_JSON,
                StrictRecordJsonHttpMessageConverter.class,
                new ServletServerHttpRequest(req),
                new ServletServerHttpResponse(new MockHttpServletResponse())));
        byte[] raw = {9, 8, 7};
        assertSame(raw, advice.beforeBodyWrite(
                raw,
                readParam,
                MediaType.APPLICATION_OCTET_STREAM,
                ByteArrayHttpMessageConverter.class,
                new ServletServerHttpRequest(req),
                new ServletServerHttpResponse(new MockHttpServletResponse())));
    }

    @Test
    void standaloneMockMvcEndToEndWiresStrictConverterAndResponseBodyAdviceAndScopesToTriggerHttp()
            throws Exception {
        MockMvc mvc = MockMvcBuilders.standaloneSetup(
                new SampleTypedTestController(), new OutsideTriggerHttpController())
                .setMessageConverters(
                        new ByteArrayHttpMessageConverter(),
                        new StrictRecordJsonHttpMessageConverter(new StrictJacksonJsonCodec()))
                .setControllerAdvice(new CommandOutcomeResponseBodyAdvice())
                .build();

        mvc.perform(post("/test/cmd")
                .contentType(MediaType.APPLICATION_JSON)
                .header("X-Request-Id", "req-e2e-cmd-001")
                .content("{\"orderId\":\"ord_777\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Request-Id", "req-e2e-cmd-001"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(jsonPath("$.requestId").value("req-e2e-cmd-001"))
                .andExpect(jsonPath("$.txOutcome").value("COMMITTED"))
                .andExpect(jsonPath("$.replayed").value(false))
                .andExpect(jsonPath("$.data.code").value("CODE-ord_777"));

        mvc.perform(get("/test/read").header("X-Request-Id", "req-e2e-read-001"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Request-Id", "req-e2e-read-001"))
                .andExpect(jsonPath("$.requestId").value("req-e2e-read-001"))
                .andExpect(jsonPath("$.data.loggedOut").value(true));

        mvc.perform(get("/test/error-envelope"))
                .andExpect(status().isNotFound())
                .andExpect(header().string("X-Request-Id", "req-err-404"))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.data").doesNotExist());

        mvc.perform(get("/test/raw-bytes"))
                .andExpect(status().isOk())
                .andExpect(result -> assertEquals("raw", result.getResponse().getContentAsString()));

        mvc.perform(get("/test/void-204"))
                .andExpect(status().isNoContent());

        // 位于 com.yifulu.market.trigger.http 之外的控制器（如 Actuator / Console）不被切面包装
        mvc.perform(get("/outside/ping"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.loggedOut").value(true))
                .andExpect(jsonPath("$.requestId").doesNotExist());
    }

    private static MethodParameter returnParam(String methodName, Class<?>... paramTypes) throws NoSuchMethodException {
        Method method = SampleTypedTestController.class.getDeclaredMethod(methodName, paramTypes);
        return new MethodParameter(method, -1);
    }
}
