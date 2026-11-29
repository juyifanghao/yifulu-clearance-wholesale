package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.InvoiceCases;
import java.util.List;

/** 自营开票命令注册表 */
public final class InvoiceCommandRegistry {
    private InvoiceCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(InvoiceCases invoices) {
        return List.of(
                CommandSpec.of("invoice.profileSave", ScalarRequests.InvoiceProfileSave.class, "InvoiceProfileSave",
                        invoices::saveProfile,
                        "authenticated; own resource", CommandResponses.InvoiceProfile.class,
                        CommandResponseMapper::from),
                CommandSpec.of("invoice.profileDelete", ScalarRequests.InvoiceProfileDelete.class,
                        "InvoiceProfileDelete", invoices::deleteProfile,
                        "authenticated; own resource", CommandResponses.InvoiceProfile.class,
                        CommandResponseMapper::from),
                CommandSpec.of("invoice.request", ScalarRequests.InvoiceRequestCreate.class, "InvoiceRequestCreate",
                        invoices::request,
                        "authenticated; own resource", CommandResponses.InvoiceRequest.class,
                        CommandResponseMapper::from),
                CommandSpec.of("invoice.issue", ScalarRequests.InvoiceIssue.class, "InvoiceIssue", invoices::issue,
                        "platform.payment.verify", CommandResponses.InvoiceRequest.class, CommandResponseMapper::from),
                CommandSpec.of("invoice.reject", ScalarRequests.InvoiceReject.class, "InvoiceReject", invoices::reject,
                        "platform.payment.verify", CommandResponses.InvoiceRequest.class, CommandResponseMapper::from),
                CommandSpec.of("invoice.markRedFlushed", ScalarRequests.InvoiceMarkRedFlushed.class,
                        "InvoiceMarkRedFlushed", invoices::markRedFlushed,
                        "platform.payment.verify", CommandResponses.InvoiceRequest.class, CommandResponseMapper::from));
    }
}
