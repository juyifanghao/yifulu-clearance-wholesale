package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.catalog.CategoryResponseDTO;
import com.yifulu.market.api.dto.catalog.CategorySaveRequestDTO;
import com.yifulu.market.api.dto.catalog.TierResponseDTO;
import com.yifulu.market.api.dto.common.MarketScene;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.operations.AdminJobRunResponseDTO;
import com.yifulu.market.api.dto.common.ApiCommandErrorResponseDTO;
import com.yifulu.market.api.dto.common.ApiCommandResponseDTO;
import com.yifulu.market.api.dto.common.ApiDataResponseDTO;
import com.yifulu.market.api.dto.common.ApiErrorResponseDTO;
import com.yifulu.market.api.dto.cart.CartViewResponseDTO;
import com.yifulu.market.api.dto.catalog.CatalogItemResponseDTO;
import com.yifulu.market.api.dto.trade.ClosedOrderResponseDTO;
import com.yifulu.market.api.dto.operations.CommandReceiptResponseDTO;
import com.yifulu.market.api.dto.operations.DashboardResponseDTO;
import com.yifulu.market.api.dto.trade.DeliveryResponseDTO;
import com.yifulu.market.api.dto.trade.FinanceOrderResponseDTO;
import com.yifulu.market.api.dto.operations.HealthResponseDTO;
import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.api.dto.identity.IdentityMeResponseDTO;
import com.yifulu.market.api.dto.identity.LogoutResponseDTO;
import com.yifulu.market.api.dto.common.PageResponseDTO;
import com.yifulu.market.api.dto.fulfillment.PickupCodeResponseDTO;
import com.yifulu.market.api.dto.fulfillment.PickupPreviewResponseDTO;
import com.yifulu.market.api.dto.operations.PiiEncryptionStatusResponseDTO;
import com.yifulu.market.api.dto.operations.ReencryptPiiResponseDTO;
import com.yifulu.market.api.dto.trade.RefundBudgetResponseDTO;
import com.yifulu.market.api.dto.merchant.ShopResponseDTO;
import com.yifulu.market.api.dto.merchant.SupplierApiKeyResponseDTO;
import com.yifulu.market.api.dto.fulfillment.SupplierReconciliationReportResponseDTO;
import com.yifulu.market.api.dto.trade.TradeOrderResponseDTO;
import com.yifulu.market.infrastructure.json.CodecErrorCode;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.trigger.http.StrictRecordJsonHttpMessageConverter;
import com.yifulu.market.types.BusinessException;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpOutputMessage;
import org.springframework.http.MediaType;

public class StrictRecordJsonHttpMessageConverterTest {

    private final StrictJacksonJsonCodec codec = new StrictJacksonJsonCodec();
    private final StrictRecordJsonHttpMessageConverter converter = new StrictRecordJsonHttpMessageConverter(codec);

    public enum PlainTestEnum {
        ALPHA, BETA
    }

    public record ValidatedProbeDTO(String code, PlainTestEnum mode, List<Integer> items) implements HttpData {
        public ValidatedProbeDTO {
            if ("BOOM".equals(code)) {
                throw new IllegalArgumentException("invalid probe");
            }
        }
    }

    public record FloatProbeDTO(double price) implements HttpData {}

    record NonDtoPojo(String status) {}

    interface GenericSignatureHost {
        List<CategoryResponseDTO> categoryList();

        PageResponseDTO<CatalogItemResponseDTO> catalogPage();

        ApiDataResponseDTO<ShopResponseDTO> shopEnvelope();
    }

    @Test
    void supportsOnlyApiDtosHttpDataAndTypedDtoCollectionsWithoutInterferingWithRawOrActuatorTypes()
            throws Exception {
        assertTrue(converter.canRead(OrderIdRequestDTO.class, null, MediaType.APPLICATION_JSON));
        assertTrue(converter.canRead(CategorySaveRequestDTO.class, null, MediaType.APPLICATION_JSON));
        assertTrue(converter.canWrite(ApiDataResponseDTO.class, ApiDataResponseDTO.class, MediaType.APPLICATION_JSON));
        assertTrue(converter.canWrite(
                ApiCommandResponseDTO.class, ApiCommandResponseDTO.class, MediaType.APPLICATION_JSON));
        assertTrue(converter.canWrite(
                ApiErrorResponseDTO.class, ApiErrorResponseDTO.class, MediaType.APPLICATION_JSON));
        assertTrue(converter.canWrite(
                ApiCommandErrorResponseDTO.class, ApiCommandErrorResponseDTO.class, MediaType.APPLICATION_JSON));
        assertTrue(converter.canWrite(
                ClosedOrderResponseDTO.class, TradeOrderResponseDTO.class, MediaType.APPLICATION_JSON));
        assertTrue(converter.canWrite(
                ClosedOrderResponseDTO.class, FinanceOrderResponseDTO.class, MediaType.APPLICATION_JSON));

        Method categoryList = GenericSignatureHost.class.getMethod("categoryList");
        Method catalogPage = GenericSignatureHost.class.getMethod("catalogPage");
        Method shopEnvelope = GenericSignatureHost.class.getMethod("shopEnvelope");
        assertTrue(converter.canWrite(categoryList.getGenericReturnType(), List.class, MediaType.APPLICATION_JSON));
        assertTrue(converter.canWrite(
                catalogPage.getGenericReturnType(), PageResponseDTO.class, MediaType.APPLICATION_JSON));
        assertTrue(converter.canWrite(
                shopEnvelope.getGenericReturnType(), ApiDataResponseDTO.class, MediaType.APPLICATION_JSON));

        // 绝不干扰二进制流、微信原始回调 String、CSV 或 Spring Actuator 的 Map/非 DTO 对象
        assertFalse(converter.canRead(String.class, null, MediaType.APPLICATION_JSON));
        assertFalse(converter.canWrite(String.class, String.class, MediaType.APPLICATION_JSON));
        assertFalse(converter.canRead(byte[].class, null, MediaType.APPLICATION_JSON));
        assertFalse(converter.canWrite(byte[].class, byte[].class, MediaType.APPLICATION_JSON));
        assertFalse(converter.canRead(Map.class, null, MediaType.APPLICATION_JSON));
        assertFalse(converter.canWrite(Map.class, Map.class, MediaType.APPLICATION_JSON));
        assertFalse(converter.canRead(NonDtoPojo.class, null, MediaType.APPLICATION_JSON));
        assertFalse(converter.canWrite(NonDtoPojo.class, NonDtoPojo.class, MediaType.APPLICATION_JSON));
        assertFalse(converter.canRead(OrderIdRequestDTO.class, null, MediaType.TEXT_PLAIN));
        assertFalse(converter.canWrite(ApiDataResponseDTO.class, ApiDataResponseDTO.class, MediaType.TEXT_PLAIN));
    }

    @Test
    void decodesValidDtosAndPreservesDeterministicStrictErrorCodes() throws Exception {
        var orderId = (OrderIdRequestDTO) converter.read(
                OrderIdRequestDTO.class, null, input("{\"orderId\":\"ord_1001\"}"));
        assertEquals("ord_1001", orderId.orderId());

        var category = (CategorySaveRequestDTO) converter.read(
                CategorySaveRequestDTO.class,
                null,
                input("{\"code\":\"ELEC\",\"name\":\"电子元件\",\"parentCode\":\"\",\"scenes\":[\"WHOLESALE\",\"CLEARANCE\"],\"sortOrder\":10,\"enabled\":true}"));
        assertEquals("ELEC", category.code());
        assertEquals(Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE),
                category.scenes());

        // 1. 重复 JSON 键 -> DUPLICATE_JSON_FIELD
        assertReadError(CodecErrorCode.DUPLICATE_JSON_FIELD.code(), OrderIdRequestDTO.class,
                "{\"orderId\":\"a\",\"orderId\":\"b\"}");

        // 2. 嵌套超深 (>64) -> JSON_TOO_DEEP
        String deeplyNested = "{\"a\":".repeat(70) + "1" + "}".repeat(70);
        assertReadError(CodecErrorCode.JSON_TOO_DEEP.code(), OrderIdRequestDTO.class, deeplyNested);

        // 3. 数组超限 (>10001) -> JSON_ARRAY_LIMIT
        StringBuilder hugeArray = new StringBuilder("{\"code\":\"OK\",\"mode\":\"ALPHA\",\"items\":[");
        for (int i = 0; i < 10_005; i++) {
            if (i > 0) {
                hugeArray.append(',');
            }
            hugeArray.append(i);
        }
        hugeArray.append("]}");
        assertReadError(CodecErrorCode.JSON_ARRAY_LIMIT.code(), ValidatedProbeDTO.class, hugeArray.toString());

        // 4. 原始类型缺失或 null -> JSON_REQUIRED_PRIMITIVE
        assertReadError(CodecErrorCode.JSON_REQUIRED_PRIMITIVE.code(), StockAdjustRequestDTO.class,
                "{\"stockId\":\"st_1\",\"expectedVersion\":1,\"reason\":\"盘点\"}");
        assertReadError(CodecErrorCode.JSON_REQUIRED_PRIMITIVE.code(), StockAdjustRequestDTO.class,
                "{\"stockId\":\"st_1\",\"expectedVersion\":null,\"delta\":2,\"reason\":\"盘点\"}");

        // 5. 非法整数（小数/字符串冒充整数） -> JSON_INTEGER_REQUIRED
        assertReadError(CodecErrorCode.JSON_INTEGER_REQUIRED.code(), StockAdjustRequestDTO.class,
                "{\"stockId\":\"st_1\",\"expectedVersion\":1,\"delta\":1.5,\"reason\":\"盘点\"}");
        assertReadError(CodecErrorCode.JSON_INTEGER_REQUIRED.code(), StockAdjustRequestDTO.class,
                "{\"stockId\":\"st_1\",\"expectedVersion\":1,\"delta\":\"5\",\"reason\":\"盘点\"}");

        // 6. Set 重复元素 -> DUPLICATE_SET_VALUE
        assertReadError(CodecErrorCode.DUPLICATE_SET_VALUE.code(), CategorySaveRequestDTO.class,
                "{\"code\":\"ELEC\",\"name\":\"电子\",\"parentCode\":\"\",\"scenes\":[\"WHOLESALE\",\"WHOLESALE\"],\"sortOrder\":1,\"enabled\":true}");

        // 7. 未知字段 -> UNKNOWN_FIELD_<name>
        assertReadError("UNKNOWN_FIELD_extraFlag", OrderIdRequestDTO.class,
                "{\"orderId\":\"ord_1\",\"extraFlag\":true}");

        // 8. Record 紧凑构造抛 RuntimeException -> INVALID_RECORD_<SimpleName>
        assertReadError("INVALID_RECORD_ValidatedProbeDTO", ValidatedProbeDTO.class,
                "{\"code\":\"BOOM\",\"mode\":\"ALPHA\",\"items\":[]}");

        // 9. 非法枚举 -> CodedEnum 精确码 / INVALID_ENUM_<TYPE>
        assertReadError("INVALID_SCENE", CategorySaveRequestDTO.class,
                "{\"code\":\"ELEC\",\"name\":\"电子\",\"parentCode\":\"\",\"scenes\":[\"UNKNOWN_SCENE\"],\"sortOrder\":1,\"enabled\":true}");
        assertReadError("INVALID_ENUM_PLAINTESTENUM", ValidatedProbeDTO.class,
                "{\"code\":\"OK\",\"mode\":\"NO_SUCH\",\"items\":[]}");

        // 10. 空 Body / 仅空白 Body / 截断 JSON -> INVALID_JSON（对齐 ApiInputBoundaryMatrixTest）
        assertReadError(CodecErrorCode.INVALID_JSON.code(), OrderIdRequestDTO.class, "");
        assertReadError(CodecErrorCode.INVALID_JSON.code(), OrderIdRequestDTO.class, "   \r\n\t ");
        assertReadError(CodecErrorCode.INVALID_JSON.code(), OrderIdRequestDTO.class, "{ ");

        // 11. 顶层 null / 数组 / 标量 -> JSON_EXPECTED_OBJECT
        assertReadError(CodecErrorCode.JSON_EXPECTED_OBJECT.code(), OrderIdRequestDTO.class, "null");
        assertReadError(CodecErrorCode.JSON_EXPECTED_OBJECT.code(), OrderIdRequestDTO.class, "[]");
        assertReadError(CodecErrorCode.JSON_EXPECTED_OBJECT.code(), OrderIdRequestDTO.class, "123");
    }

    @Test
    void serializesAlphabeticalKeysSortedSetsUtcInstantAndRejectsFloatingPoint() throws Exception {
        Instant ts = Instant.parse("2026-04-01T08:30:45Z");
        Set<String> unsortedCategories = new LinkedHashSet<>(List.of("Z_CAT", "A_CAT", "M_CAT"));
        var shop = new ShopResponseDTO(
                "mer_1",
                "MERCHANT",
                "易富路测试商行",
                "易富路严选店",
                "ev_logo",
                "现货批发",
                "13800001111",
                "杭州萧山",
                unsortedCategories,
                List.of(new ShopResponseDTO.PickupPointDTO("pp_1", "mer_1", "1号仓", "萧山路1号", "13800001111", "09-18")));
        var envelope = new ApiDataResponseDTO<>("req-sort-001", shop);

        var output = new InMemoryOutputMessage();
        converter.write(envelope, ApiDataResponseDTO.class, MediaType.APPLICATION_JSON, output);
        String json = output.bodyUtf8();

        assertEquals(new MediaType(MediaType.APPLICATION_JSON, StandardCharsets.UTF_8),
                output.getHeaders().getContentType());
        // 顶层键字母序：data 在 requestId 之前
        assertTrue(json.indexOf("\"data\":") < json.indexOf("\"requestId\":"));
        // Set 元素有序：A_CAT < M_CAT < Z_CAT
        assertTrue(json.contains("\"categories\":[\"A_CAT\",\"M_CAT\",\"Z_CAT\"]"));

        // Instant 以 UTC ISO-8601 格式序列化
        var receipt = new CommandReceiptResponseDTO(
                "COMMITTED", "order.place", "idem_1", "ord_1", "TradeOrder", "ACTIVE", null, ts, ts);
        var receiptOut = new InMemoryOutputMessage();
        converter.write(
                new ApiCommandResponseDTO<>("req-cmd-001", "COMMITTED", false, receipt),
                ApiCommandResponseDTO.class,
                MediaType.APPLICATION_JSON,
                receiptOut);
        String receiptJson = receiptOut.bodyUtf8();
        assertTrue(receiptJson.contains("\"committedAt\":\"2026-04-01T08:30:45Z\""));
        assertTrue(receiptJson.contains("\"replayed\":false"));
        assertTrue(receiptJson.contains("\"txOutcome\":\"COMMITTED\""));

        // 严禁浮点字段进入 JSON 编码
        BusinessException floatEx = assertThrows(BusinessException.class, () -> converter.write(
                new FloatProbeDTO(12.34d), FloatProbeDTO.class, MediaType.APPLICATION_JSON,
                new InMemoryOutputMessage()));
        assertEquals(CodecErrorCode.FLOATING_POINT_NOT_ALLOWED.code(), floatEx.code());

        BusinessException boxedFloatEx = assertThrows(BusinessException.class, () -> converter.write(
                new ApiDataResponseDTO<>("req-float", 1.5f),
                ApiDataResponseDTO.class,
                MediaType.APPLICATION_JSON,
                new InMemoryOutputMessage()));
        assertEquals(CodecErrorCode.FLOATING_POINT_NOT_ALLOWED.code(), boxedFloatEx.code());
    }

    @Test
    void serializesAllNewSpecialModelsResponseDtosAndPolymorphicClosedOrderCleanly() throws Exception {
        Instant now = Instant.parse("2026-04-02T10:00:00Z");
        var delivery = new DeliveryResponseDTO("SHIP", "张三", "13800001111", "杭州", null, null, null, null);
        var budget = new RefundBudgetResponseDTO(
                Map.of(), Map.of(), Map.of(), Map.of(), 0L, 0L, Map.of(), Map.of(), Map.of(), Map.of());
        ClosedOrderResponseDTO tradeClosed = new TradeOrderResponseDTO(
                "ord_1", 1L, "u_1", "mer_1", "WHOLESALE", List.of(), 1000L, 0L, 1000L,
                delivery, "payee_1", "CLOSED", "UNPAID", Map.of(), Map.of(), budget, now, now, "MERCHANT");
        ClosedOrderResponseDTO financeClosed = new FinanceOrderResponseDTO(
                "ord_2", 1L, "u_1", "mer_1", "CLEARANCE", List.of(), 2000L, 0L, 2000L,
                delivery, "payee_1", "CLOSED", "UNPAID", Map.of(), Map.of(), budget, now, now, "FACTORY");
        assertInstanceOf(HttpData.class, tradeClosed);
        assertInstanceOf(HttpData.class, financeClosed);

        List<Object> samples = List.of(
                ApiErrorResponseDTO.of("req-err-1", "NOT_FOUND"),
                ApiCommandErrorResponseDTO.of("req-err-2", "VERSION_CONFLICT", "REJECTED"),
                new PageResponseDTO<>(List.of(new PickupCodeResponseDTO("12345678")), "cur_1"),
                tradeClosed,
                financeClosed,
                new HealthResponseDTO(
                        "UP", "UP", "UP", "UP", false, true, true,
                        new HealthResponseDTO.BankPayeeDTO("户名", "支行", "账号", true),
                        false, false, false, "DISABLED", false, false, "DISABLED",
                        "NONE", false, "NONE", false, List.of("WHOLESALE"), List.of("MERCHANT"), true),
                new CatalogItemResponseDTO(
                        "lst_1", "WHOLESALE", "mer_1", "店铺", "MERCHANT", 1L, 10, "AVAILABLE",
                        "商品", "CAT", null, 500L, 500L, 500L, 500L, false, null, null, null, List.of("SHIP"), 0L,
                        "COMPANY_WAREHOUSE",
                        1L, null, "spu_1", "sku_1", Map.of("颜色", "黑"), "件",
                        "件", 1, null, null, true, false, null, null, false, false,
                        1, 1,
                        List.of(new TierResponseDTO(1, 500L)), "", null, "描述", List.of(), List.of(), List.of()),
                new CartViewResponseDTO("cart_1", 1L, "u_1", List.of(), List.of()),
                new IdentityMeResponseDTO("u_1", "buyer1", List.of("BUYER"), Set.of(), Set.of(), 0L,
                        List.of(), List.of()),
                new SupplierReconciliationReportResponseDTO(
                        "mer_1", "sup_1", now,
                        new SupplierReconciliationReportResponseDTO.ReportSummaryDTO(
                                0, 0, 0, 0, 0, 0, 0, 0, 0, 0, null, null, 0),
                        List.of()),
                new SupplierApiKeyResponseDTO("sup_1", "sk_live", "sk_live_secret"),
                new PickupPreviewResponseDTO(
                        "sh_1", "ord_1", "mer_1", "张三", "13800001111", "1号仓", now,
                        List.of(new PickupPreviewResponseDTO.PickupLineDTO("l_1", "商品", 2, 2, 0)), true),
                new LogoutResponseDTO(true),
                new AdminJobRunResponseDTO(
                        1, 2,
                        new AdminJobRunResponseDTO.WechatSweepDTO(3, 0, 0),
                        new AdminJobRunResponseDTO.WechatShippingSweepDTO(4, 0, 1)),
                new PiiEncryptionStatusResponseDTO(5, 0L, 0L, "k1", false, true),
                new ReencryptPiiResponseDTO(10, 100, 0L, 0L, "k2"),
                new DashboardResponseDTO(
                        "platform", "", "7d", now, now,
                        new DashboardResponseDTO.MetricDefinitionsDTO("desc", null, null, null, null, null),
                        Map.of("2026-04-02", new DashboardResponseDTO.DailyPaidSummaryDTO(2L, 5000L)),
                        Map.of("ACTIVE", 2L),
                        2L, 2L, 5000L, 0L, 5000L, 5000L, 0L, 0L, 0L, 0L, 0L, 1L, 0L, 0L, 0L, 0L, 1L, 1L,
                        Map.of("OFFICE", 2L), 0L,
                        0L, 0L, 0L, 0L, 0L, 0L, null, null, null, null, null, null, null, null, null, null, null));

        for (Object dto : samples) {
            var out = new InMemoryOutputMessage();
            converter.write(dto, dto.getClass(), MediaType.APPLICATION_JSON, out);
            assertNotNull(out.bodyUtf8());
            assertTrue(out.bodyUtf8().startsWith("{"), dto.getClass().getSimpleName());
        }
    }

    private void assertReadError(String expectedCode, Class<?> targetType, String body) {
        BusinessException ex = assertThrows(
                BusinessException.class,
                () -> converter.read(targetType, null, input(body)),
                () -> "Expected BusinessException(" + expectedCode + ") for body: " + body);
        assertEquals(expectedCode, ex.code());
    }

    private static HttpInputMessage input(String rawUtf8) {
        byte[] bytes = rawUtf8.getBytes(StandardCharsets.UTF_8);
        return new HttpInputMessage() {
            @Override
            public InputStream getBody() {
                return new ByteArrayInputStream(bytes);
            }

            @Override
            public HttpHeaders getHeaders() {
                HttpHeaders headers = new HttpHeaders();
                headers.setContentType(MediaType.APPLICATION_JSON);
                return headers;
            }
        };
    }

    private static final class InMemoryOutputMessage implements HttpOutputMessage {
        private final HttpHeaders headers = new HttpHeaders();
        private final ByteArrayOutputStream out = new ByteArrayOutputStream();

        @Override
        public OutputStream getBody() {
            return out;
        }

        @Override
        public HttpHeaders getHeaders() {
            return headers;
        }

        String bodyUtf8() {
            return out.toString(StandardCharsets.UTF_8);
        }
    }
}
