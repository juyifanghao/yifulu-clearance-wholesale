package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.catalog.CategoryResponseDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.api.dto.common.ApiCommandErrorResponseDTO;
import com.yifulu.market.api.dto.common.ApiErrorResponseDTO;
import com.yifulu.market.api.dto.identity.LogoutResponseDTO;
import com.yifulu.market.api.dto.common.PageResponseDTO;
import com.yifulu.market.api.dto.fulfillment.PickupCodeResponseDTO;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 测试专用强类型控制器夹具（位于 {@code com.yifulu.market.trigger.http}，供切面作用域端到端验证）。 */
@RestController
@Profile("w12a-standalone-test-only")
public class SampleTypedTestController {

    @CommandEndpoint("order.place")
    @PostMapping("/test/cmd")
    public PickupCodeResponseDTO commandWrite(@RequestBody OrderIdRequestDTO req, HttpServletRequest servlet) {
        return new PickupCodeResponseDTO("CODE-" + req.orderId());
    }

    @GetMapping("/test/read")
    public LogoutResponseDTO standardRead() {
        return new LogoutResponseDTO(true);
    }

    @GetMapping("/test/page")
    public PageResponseDTO<PickupCodeResponseDTO> pageRead() {
        return new PageResponseDTO<>(List.of(new PickupCodeResponseDTO("11112222")), null);
    }

    @GetMapping("/test/categories")
    public List<CategoryResponseDTO> categoryList() {
        return List.of();
    }

    @GetMapping("/test/raw-bytes")
    public ResponseEntity<byte[]> legacyBytes() {
        return ResponseEntity.ok("raw".getBytes(StandardCharsets.UTF_8));
    }

    @GetMapping("/test/direct-bytes")
    public byte[] directBytes() {
        return new byte[]{1, 2, 3};
    }

    @GetMapping("/test/void-204")
    public ResponseEntity<Void> noContent() {
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/test/primitive-void")
    public void primitiveVoid() {
    }

    @GetMapping("/test/csv")
    public ResponseEntity<String> csvText() {
        return ResponseEntity.ok("a,b\n1,2");
    }

    @GetMapping("/test/raw-map")
    public Map<String, Object> rawMap() {
        return Map.of("status", "UP");
    }

    @GetMapping("/test/error-envelope")
    public ResponseEntity<ApiErrorResponseDTO> errorEnvelope() {
        return ResponseEntity.status(404).body(ApiErrorResponseDTO.of("req-err-404", "NOT_FOUND"));
    }

    @GetMapping("/test/command-error-envelope")
    public ResponseEntity<ApiCommandErrorResponseDTO> commandErrorEnvelope() {
        return ResponseEntity.status(409)
                .body(ApiCommandErrorResponseDTO.of("req-err-409", "VERSION_CONFLICT", "REJECTED"));
    }
}
