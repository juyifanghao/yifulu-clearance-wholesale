package com.yifulu.market.trigger;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.InvoiceCases;
import java.util.List;

/** 自营开票命令注册表 */
public final class InvoiceCommandRegistry {
    private InvoiceCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(InvoiceCases invoices) {
        return List.of(
                CommandSpec.of(CommandId.INVOICE_PROFILE_SAVE, ScalarRequests.InvoiceProfileSave.class,
                        "InvoiceProfileSave",
                        invoices::saveProfile,
                        "authenticated; own resource", CommandResponses.InvoiceProfile.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.INVOICE_PROFILE_DELETE, ScalarRequests.InvoiceProfileDelete.class,
                        "InvoiceProfileDelete", invoices::deleteProfile,
                        "authenticated; own resource", CommandResponses.InvoiceProfile.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.INVOICE_REQUEST, ScalarRequests.InvoiceRequestCreate.class,
                        "InvoiceRequestCreate",
                        invoices::request,
                        "authenticated; own resource", CommandResponses.InvoiceRequest.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.INVOICE_ISSUE, ScalarRequests.InvoiceIssue.class, "InvoiceIssue",
                        invoices::issue,
                        "platform.payment.verify", CommandResponses.InvoiceRequest.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.INVOICE_REJECT, ScalarRequests.InvoiceReject.class, "InvoiceReject",
                        invoices::reject,
                        "platform.payment.verify", CommandResponses.InvoiceRequest.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.INVOICE_MARK_RED_FLUSHED, ScalarRequests.InvoiceMarkRedFlushed.class,
                        "InvoiceMarkRedFlushed", invoices::markRedFlushed,
                        "platform.payment.verify", CommandResponses.InvoiceRequest.class, CommandResponseMapper::from));
    }
}
