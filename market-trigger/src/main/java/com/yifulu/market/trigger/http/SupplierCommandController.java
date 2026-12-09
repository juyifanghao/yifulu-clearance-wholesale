package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.SupplierCases;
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
    public CommandResponses.Supplier create(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.SupplierCreate request) {
        return CommandResponseMapper.from(suppliers.create(actor, idempotencyKey, request));
    }

    @CommandEndpoint("supplier.update")
    @PostMapping("/supplier.update")
    public CommandResponses.Supplier update(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.SupplierUpdate request) {
        return CommandResponseMapper.from(suppliers.update(actor, idempotencyKey, request));
    }

    @CommandEndpoint("supplier.setState")
    @PostMapping("/supplier.setState")
    public CommandResponses.Supplier setState(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.SupplierStateChange request) {
        return CommandResponseMapper.from(suppliers.setState(actor, idempotencyKey, request));
    }

    @CommandEndpoint("supplier.setMembers")
    @PostMapping("/supplier.setMembers")
    public CommandResponses.Supplier setMembers(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.SupplierMembersSet request) {
        return CommandResponseMapper.from(suppliers.setMembers(actor, idempotencyKey, request));
    }

    @CommandEndpoint("supplier.revokeApiKey")
    @PostMapping("/supplier.revokeApiKey")
    public CommandResponses.Supplier revokeApiKey(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.SupplierId request) {
        return CommandResponseMapper.from(suppliers.revokeApiKey(actor, idempotencyKey, request));
    }
}
