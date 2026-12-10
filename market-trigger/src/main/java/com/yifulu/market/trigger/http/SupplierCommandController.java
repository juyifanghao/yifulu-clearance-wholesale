package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierIdRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierResponseDTO;
import com.yifulu.market.api.dto.merchant.SupplierStateChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierUpdateRequestDTO;
import jakarta.validation.Valid;
import com.yifulu.market.cases.merchant.SupplierCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.CommandResponseMapper;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 供应商档案、状态、成员与回调密钥吊销命令控制器（5 条显式端点）。 */
@RestController
@RequestMapping("/api/commands")
public class SupplierCommandController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final SupplierCases suppliers;

    public SupplierCommandController(SupplierCases suppliers) {
        this.suppliers = Objects.requireNonNull(suppliers, "suppliers");
    }

    @CommandEndpoint("supplier.create")
    @PostMapping("/supplier.create")
    public SupplierResponseDTO create(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody SupplierCreateRequestDTO request) {
        return CommandResponseMapper.from(suppliers.create(actor, idempotencyKey, request));
    }

    @CommandEndpoint("supplier.update")
    @PostMapping("/supplier.update")
    public SupplierResponseDTO update(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody SupplierUpdateRequestDTO request) {
        return CommandResponseMapper.from(suppliers.update(actor, idempotencyKey, request));
    }

    @CommandEndpoint("supplier.setState")
    @PostMapping("/supplier.setState")
    public SupplierResponseDTO setState(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody SupplierStateChangeRequestDTO request) {
        return CommandResponseMapper.from(suppliers.setState(actor, idempotencyKey, request));
    }

    @CommandEndpoint("supplier.setMembers")
    @PostMapping("/supplier.setMembers")
    public SupplierResponseDTO setMembers(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody SupplierMembersSetRequestDTO request) {
        return CommandResponseMapper.from(suppliers.setMembers(actor, idempotencyKey, request));
    }

    @CommandEndpoint("supplier.revokeApiKey")
    @PostMapping("/supplier.revokeApiKey")
    public SupplierResponseDTO revokeApiKey(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody SupplierIdRequestDTO request) {
        return CommandResponseMapper.from(suppliers.revokeApiKey(actor, idempotencyKey, request));
    }
}
