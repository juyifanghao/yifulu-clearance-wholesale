package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.InvoiceCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.CommandResponseMapper;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 自营发票抬头与开票/冲红全流程命令控制器（6 条显式端点）。 */
@RestController
@RequestMapping("/api/commands")
public class InvoiceCommandController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final InvoiceCases invoices;

    public InvoiceCommandController(InvoiceCases invoices) {
        this.invoices = Objects.requireNonNull(invoices, "invoices");
    }

    @CommandEndpoint("invoice.profileSave")
    @PostMapping("/invoice.profileSave")
    public CommandResponses.InvoiceProfile saveInvoiceProfile(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.InvoiceProfileSave request) {
        return CommandResponseMapper.from(invoices.saveProfile(actor, idempotencyKey, request));
    }

    @CommandEndpoint("invoice.profileDelete")
    @PostMapping("/invoice.profileDelete")
    public CommandResponses.InvoiceProfile deleteInvoiceProfile(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.InvoiceProfileDelete request) {
        return CommandResponseMapper.from(invoices.deleteProfile(actor, idempotencyKey, request));
    }

    @CommandEndpoint("invoice.request")
    @PostMapping("/invoice.request")
    public CommandResponses.InvoiceRequest requestInvoice(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.InvoiceRequestCreate request) {
        return CommandResponseMapper.from(invoices.request(actor, idempotencyKey, request));
    }

    @CommandEndpoint("invoice.issue")
    @PostMapping("/invoice.issue")
    public CommandResponses.InvoiceRequest issueInvoice(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.InvoiceIssue request) {
        return CommandResponseMapper.from(invoices.issue(actor, idempotencyKey, request));
    }

    @CommandEndpoint("invoice.reject")
    @PostMapping("/invoice.reject")
    public CommandResponses.InvoiceRequest rejectInvoice(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.InvoiceReject request) {
        return CommandResponseMapper.from(invoices.reject(actor, idempotencyKey, request));
    }

    @CommandEndpoint("invoice.markRedFlushed")
    @PostMapping("/invoice.markRedFlushed")
    public CommandResponses.InvoiceRequest markRedFlushed(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.InvoiceMarkRedFlushed request) {
        return CommandResponseMapper.from(invoices.markRedFlushed(actor, idempotencyKey, request));
    }
}
