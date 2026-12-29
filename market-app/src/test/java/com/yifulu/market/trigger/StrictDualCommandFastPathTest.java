package com.yifulu.market.trigger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.yifulu.market.api.dto.catalog.CategorySaveRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceReviseRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantReviewRequestDTO;
import com.yifulu.market.api.dto.trade.PreviewRequestDTO;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.trigger.http.StrictRecordJsonHttpMessageConverter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.MediaType;

class StrictDualCommandFastPathTest {

    private final CountingCodec countingCodec = new CountingCodec(new StrictJacksonJsonCodec());
    private final StrictRecordJsonHttpMessageConverter converter = new StrictRecordJsonHttpMessageConverter(
            countingCodec);

    @Test
    void validDualContractRequestsUseSingleDecodePassWithoutParseOrConvert() throws IOException {
        assertSinglePassRead(WholesaleCreateRequestDTO.class, """
                {
                  "merchantId": "m-1",
                  "spuId": "spu-1",
                  "skuCode": "SKU-1",
                  "title": "批发测试商品",
                  "category": "CAT-1",
                  "unit": "件",
                  "minOrderQty": 1,
                  "purchaseStep": 1,
                  "tiers": [{"threshold": 1, "unitPriceCents": 100}],
                  "deliveryMethods": ["SHIP"],
                  "deliveryFeeCents": 0,
                  "stock": 10
                }
                """);

        assertSinglePassRead(ClearanceCreateRequestDTO.class, """
                {
                  "merchantId": "m-1",
                  "title": "清仓测试批次",
                  "category": "CAT-1",
                  "saleMode": "TAKE_ALL",
                  "assets": [{"assetRef": "A-1", "name": "部件A", "quantity": 1, "unit": "件"}],
                  "priceCents": 1000,
                  "negotiable": false,
                  "disclosure": {
                    "condition": "OTHER",
                    "defects": "无明显缺陷",
                    "publicLocation": "华东仓",
                    "images": ["img-1"],
                    "handoverTerms": "自提",
                    "afterSalesTerms": "按协议",
                    "policyVersion": "v1"
                  },
                  "deliveryMethods": ["SHIP"],
                  "deliveryFeeCents": 0,
                  "expiresAt": "2026-12-31T00:00:00Z"
                }
                """);

        assertSinglePassRead(PreviewRequestDTO.class, """
                {
                  "selections": [{"listingId": "L-1", "quantity": 1}],
                  "delivery": {
                    "method": "SHIP",
                    "receiver": "张三",
                    "phone": "13800138000",
                    "address": "测试路1号"
                  },
                  "fromCart": false
                }
                """);

        assertSinglePassRead(CategorySaveRequestDTO.class, """
                {
                  "code": "CAT-1",
                  "name": "测试分类",
                  "scenes": ["WHOLESALE"],
                  "sortOrder": 1,
                  "enabled": true
                }
                """);

        assertSinglePassRead(MerchantReviewRequestDTO.class, """
                {
                  "merchantId": "m-1",
                  "approve": true,
                  "reason": "审核通过",
                  "payeeRef": "payee-1",
                  "sellerType": "FACTORY"
                }
                """);
    }

    @Test
    void invalidNestedDomainInputsPreserveExpectedBusinessErrorCodes() {
        countingCodec.reset();
        BusinessException addressError = assertThrows(BusinessException.class, () -> converter.read(
                PreviewRequestDTO.class,
                null,
                jsonInput("""
                        {"delivery":{"method":"SHIP","receiver":"a","phone":"13800138000"}}
                        """)));
        assertEquals("INVALID_ADDRESS", addressError.code());
        assertEquals(1, countingCodec.decodeCalls);
        assertEquals(0, countingCodec.parseCalls);
        assertEquals(0, countingCodec.convertCalls);

        countingCodec.reset();
        BusinessException priceError = assertThrows(BusinessException.class, () -> converter.read(
                WholesaleCreateRequestDTO.class,
                null,
                jsonInput("""
                        {
                          "merchantId": "m-1",
                          "spuId": "spu-1",
                          "skuCode": "SKU-1",
                          "title": "批发测试商品",
                          "category": "CAT-1",
                          "unit": "件",
                          "minOrderQty": 1,
                          "purchaseStep": 1,
                          "tiers": [{"threshold": 1, "unitPriceCents": 0}],
                          "deliveryMethods": ["SHIP"],
                          "deliveryFeeCents": 0,
                          "stock": 10
                        }
                        """)));
        assertEquals("PRICE_MUST_BE_POSITIVE", priceError.code());
        assertEquals(1, countingCodec.decodeCalls);
        assertEquals(0, countingCodec.parseCalls);
        assertEquals(0, countingCodec.convertCalls);

        countingCodec.reset();
        BusinessException sellerTypeError = assertThrows(BusinessException.class, () -> converter.read(
                MerchantReviewRequestDTO.class,
                null,
                jsonInput("""
                        {"approve":true,"sellerType":"factory"}
                        """)));
        assertEquals("INVALID_SELLER_TYPE", sellerTypeError.code());
        assertEquals(2, countingCodec.decodeCalls);
        assertEquals(0, countingCodec.parseCalls);
        assertEquals(0, countingCodec.convertCalls);

        countingCodec.reset();
        BusinessException nullDisclosureError = assertThrows(BusinessException.class, () -> converter.read(
                ClearanceReviseRequestDTO.class,
                null,
                jsonInput("""
                        {"expectedVersion":0,"priceCents":1,"negotiable":true,"deliveryFeeCents":0,"disclosure":{}}
                        """)));
        assertEquals("INVALID_RECORD_Disclosure", nullDisclosureError.code());
        assertEquals(1, countingCodec.decodeCalls);
        assertEquals(0, countingCodec.parseCalls);
        assertEquals(0, countingCodec.convertCalls);
    }

    private void assertSinglePassRead(Class<?> dtoType, String json) throws IOException {
        countingCodec.reset();
        Object decoded = converter.read(dtoType, null, jsonInput(json));
        assertNotNull(decoded);
        assertEquals(dtoType, decoded.getClass());
        assertEquals(1, countingCodec.decodeCalls, dtoType.getSimpleName() + " decodeCalls");
        assertEquals(0, countingCodec.parseCalls, dtoType.getSimpleName() + " parseCalls");
        assertEquals(0, countingCodec.convertCalls, dtoType.getSimpleName() + " convertCalls");
    }

    private static HttpInputMessage jsonInput(String body) {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return new HttpInputMessage() {
            @Override
            public InputStream getBody() {
                return new ByteArrayInputStream(bytes);
            }

            @Override
            public HttpHeaders getHeaders() {
                return headers;
            }
        };
    }

    private static final class CountingCodec implements Codec {
        private final Codec delegate;
        int decodeCalls;
        int parseCalls;
        int convertCalls;

        private CountingCodec(Codec delegate) {
            this.delegate = delegate;
        }

        void reset() {
            decodeCalls = 0;
            parseCalls = 0;
            convertCalls = 0;
        }

        @Override
        public String encode(Object value) {
            return delegate.encode(value);
        }

        @Override
        public <T> T decode(String json, Class<T> type) {
            decodeCalls++;
            return delegate.decode(json, type);
        }

        @Override
        public Object parse(String json) {
            parseCalls++;
            return delegate.parse(json);
        }

        @Override
        public <T> T convert(Object value, Class<T> type) {
            convertCalls++;
            return delegate.convert(value, type);
        }

        @Override
        public <T> T decodeSnapshot(String json, Class<T> type) {
            return delegate.decodeSnapshot(json, type);
        }

        @Override
        public <T> T decodeReceipt(String json, Class<T> type) {
            return delegate.decodeReceipt(json, type);
        }

        @Override
        public <T> T convertSnapshot(Object value, Class<T> type) {
            return delegate.convertSnapshot(value, type);
        }

        @Override
        public Codec omittingNullFieldsFor(Class<?>... types) {
            return delegate.omittingNullFieldsFor(types);
        }
    }
}
