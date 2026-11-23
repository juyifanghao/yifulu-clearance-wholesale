package com.yifulu.market.trigger;

import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.InvoiceCases;
import java.util.List;

/** 自营开票命令注册表 */
public final class InvoiceCommandRegistry {
    private InvoiceCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(InvoiceCases invoices) {
        return List.of(
                new CommandSpec<>("invoice.profileSave", Commands.InvoiceProfileSave.class, invoices::saveProfile),
                new CommandSpec<>("invoice.profileDelete", Commands.InvoiceProfileDelete.class,
                        invoices::deleteProfile),
                new CommandSpec<>("invoice.request", Commands.InvoiceRequestCreate.class, invoices::request),
                new CommandSpec<>("invoice.issue", Commands.InvoiceIssue.class, invoices::issue),
                new CommandSpec<>("invoice.reject", Commands.InvoiceReject.class, invoices::reject),
                new CommandSpec<>("invoice.markRedFlushed", Commands.InvoiceMarkRedFlushed.class,
                        invoices::markRedFlushed));
    }
}
