package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.InvoiceCases;
import java.util.List;

/** 自营开票命令注册表 */
public final class InvoiceCommandRegistry {
    private InvoiceCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(InvoiceCases invoices) {
        return List.of(
                CommandSpec.of("invoice.profileSave", Commands.InvoiceProfileSave.class, invoices::saveProfile,
                        "authenticated; own resource", CommandResponses.InvoiceProfile.class,
                        CommandResponseMapper::from),
                CommandSpec.of("invoice.profileDelete", Commands.InvoiceProfileDelete.class, invoices::deleteProfile,
                        "authenticated; own resource", CommandResponses.InvoiceProfile.class,
                        CommandResponseMapper::from),
                CommandSpec.of("invoice.request", Commands.InvoiceRequestCreate.class, invoices::request,
                        "authenticated; own resource", CommandResponses.InvoiceRequest.class,
                        CommandResponseMapper::from),
                CommandSpec.of("invoice.issue", Commands.InvoiceIssue.class, invoices::issue,
                        "platform.payment.verify", CommandResponses.InvoiceRequest.class, CommandResponseMapper::from),
                CommandSpec.of("invoice.reject", Commands.InvoiceReject.class, invoices::reject,
                        "platform.payment.verify", CommandResponses.InvoiceRequest.class, CommandResponseMapper::from),
                CommandSpec.of("invoice.markRedFlushed", Commands.InvoiceMarkRedFlushed.class, invoices::markRedFlushed,
                        "platform.payment.verify", CommandResponses.InvoiceRequest.class, CommandResponseMapper::from));
    }
}
