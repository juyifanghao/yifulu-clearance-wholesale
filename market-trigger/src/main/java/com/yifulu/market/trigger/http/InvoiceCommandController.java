package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.payment.InvoiceIssueRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceMarkRedFlushedRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileDeleteRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileResponseDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRejectRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestResponseDTO;
import jakarta.validation.Valid;
import com.yifulu.market.cases.invoice.InvoiceCases;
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
    public InvoiceProfileResponseDTO saveInvoiceProfile(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody InvoiceProfileSaveRequestDTO request) {
        return CommandResponseMapper.from(invoices.saveProfile(actor, idempotencyKey, request));
    }

    @CommandEndpoint("invoice.profileDelete")
    @PostMapping("/invoice.profileDelete")
    public InvoiceProfileResponseDTO deleteInvoiceProfile(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody InvoiceProfileDeleteRequestDTO request) {
        return CommandResponseMapper.from(invoices.deleteProfile(actor, idempotencyKey, request));
    }

    @CommandEndpoint("invoice.request")
    @PostMapping("/invoice.request")
    public InvoiceRequestResponseDTO requestInvoice(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody InvoiceRequestCreateRequestDTO request) {
        return CommandResponseMapper.from(invoices.request(actor, idempotencyKey, request));
    }

    @CommandEndpoint("invoice.issue")
    @PostMapping("/invoice.issue")
    public InvoiceRequestResponseDTO issueInvoice(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody InvoiceIssueRequestDTO request) {
        return CommandResponseMapper.from(invoices.issue(actor, idempotencyKey, request));
    }

    @CommandEndpoint("invoice.reject")
    @PostMapping("/invoice.reject")
    public InvoiceRequestResponseDTO rejectInvoice(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody InvoiceRejectRequestDTO request) {
        return CommandResponseMapper.from(invoices.reject(actor, idempotencyKey, request));
    }

    @CommandEndpoint("invoice.markRedFlushed")
    @PostMapping("/invoice.markRedFlushed")
    public InvoiceRequestResponseDTO markRedFlushed(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody InvoiceMarkRedFlushedRequestDTO request) {
        return CommandResponseMapper.from(invoices.markRedFlushed(actor, idempotencyKey, request));
    }
}
