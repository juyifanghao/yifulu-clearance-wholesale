package com.yifulu.market.cases;

import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import com.yifulu.market.types.Codec;
import java.util.function.Consumer;
import static com.yifulu.market.types.BusinessException.require;

/** Index legacy invoice deliveries using only committed documents and their issuing identity. */
final class InvoiceDocumentBindings {
    private static final String FILE = "taxInvoiceFile";
    private static final String CONTENT = "taxInvoiceContent";
    private static final String INDEX = "taxInvoiceArchive";
    private static final String INDEX_VERSION = "documents-v1";
    private static final String CONFLICT = "!ambiguous";

    static void claimNumber(Repository tx, String number, InvoiceRequest invoice) {
        require(tx.claimOwner("invoiceNo", number).isEmpty() && tx.claimOwner("redFlushInvoiceNo", number).isEmpty()
                && tx.claimOwner("taxInvoiceNo", number).isEmpty(), CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        tx.claim("taxInvoiceNo", number, invoice.id() + ":" + invoice.version());
    }

    static void bind(Repository tx, Codec codec, Evidence document, InvoiceRequest invoice) {
        require(document.purposeEnum() == EvidencePurpose.INVOICE, OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
        require(document.mediaType().equals("application/pdf"), OperationsErrorCode.UNSUPPORTED_FILE_TYPE);
        if (tx.claimOwner(INDEX, INDEX_VERSION).isEmpty()) {
            visitLegacyDocuments(tx, codec, binding -> {
                indexHistorical(tx, FILE, binding.file().id(), binding.invoiceId());
                indexHistorical(tx, CONTENT, binding.file().sha256(), binding.invoiceId());
            });
            tx.claim(INDEX, INDEX_VERSION, INDEX_VERSION);
        }
        tx.claim(FILE, document.id(), invoice.id());
        tx.claim(CONTENT, document.sha256(), invoice.id());
    }

    private static void indexHistorical(Repository tx, String namespace, String identity, String invoiceId) {
        var previous = tx.claimOwner(namespace, identity);
        if (previous.isEmpty()) {
            tx.claim(namespace, identity, invoiceId);
        } else if (!previous.get().equals(invoiceId) && !previous.get().equals(CONFLICT)) {
            tx.releaseClaim(namespace, identity, previous.get());
            tx.claim(namespace, identity, CONFLICT);
        }
    }

    static Optional<InvoiceRequest> deliveredInvoice(ReadRepository tx, Codec codec, Evidence file) {
        return Optional.ofNullable(deliveredOwners(tx, codec, List.of(file)).get(file.id()))
                .flatMap(id -> tx.find(InvoiceRequest.class, id));
    }

    private static Map<String, String> deliveredOwners(ReadRepository tx, Codec codec, Collection<Evidence> files) {
        var owners = new HashMap<String, String>();
        if (files.isEmpty())
            return owners;
        if (tx.claimOwner(INDEX, INDEX_VERSION).isPresent()) {
            for (var file : files)
                tx.claimOwner(FILE, file.id()).filter(id -> !CONFLICT.equals(id))
                        .filter(id -> tx.claimOwner(CONTENT, file.sha256()).filter(id::equals).isPresent())
                        .ifPresent(id -> owners.put(file.id(), id));
            return owners;
        }
        // Before the first post-upgrade delivery, check both the original attachment and its bytes.
        var ids = new HashMap<String, String>();
        var hashes = new HashMap<String, String>();
        files.forEach(file -> {
            ids.put(file.id(), null);
            hashes.put(file.sha256(), null);
        });
        visitLegacyDocuments(tx, codec, binding -> {
            recordOwner(ids, binding.file().id(), binding.invoiceId());
            recordOwner(hashes, binding.file().sha256(), binding.invoiceId());
        });
        for (var file : files) {
            var id = ids.get(file.id());
            if (id != null && !CONFLICT.equals(id) && id.equals(hashes.get(file.sha256())))
                owners.put(file.id(), id);
        }
        return owners;
    }

    private static void recordOwner(Map<String, String> owners, String key, String invoiceId) {
        if (owners.containsKey(key))
            owners.merge(key, invoiceId, (previous, next) -> previous.equals(next) ? previous : CONFLICT);
    }

    private record Binding(String invoiceId, Evidence file) {}

    static InvoiceRequest withArchivedDocuments(ReadRepository tx, Codec codec, InvoiceRequest current) {
        if (current.tracksDocumentsFromCreation())
            return current;
        // Preserve ordering when distinct operations share a clock tick. Only original successful
        // issue/registration results evidence the document and its contemporaneous face value.
        var receiptsByVersion = new TreeMap<Long, InvoiceRequest>();
        scan(tx, CommandReceipt.class, receipt -> {
            if (!isDocumentReceipt(receipt))
                return;
            var result = codec.decodeSnapshot(receipt.resultJson(), InvoiceRequest.class);
            if (result.id().equals(current.id()) && result.ownerId().equals(current.ownerId())
                    && result.merchantId().equals(current.merchantId()) && result.orderId().equals(current.orderId()))
                receiptsByVersion.put(result.version(), result);
        });
        var documents = new ArrayList<TaxInvoiceDocument>();
        for (var result : receiptsByVersion.values()) {
            if (result.stateEnum().isIssued()) {
                // Each successful issue receipt is a separate legal issuance, even if an old writer
                // reused the same number, PDF, registration time and face value on a later round.
                documents.add(blueDocument(result));
            } else if (result.redFlushedAt() != null) {
                if (documents.isEmpty())
                    documents.add(blueDocument(result));
                var registered = redDocument(result);
                var last = documents.get(documents.size() - 1);
                if (last.isRed() && sameRegistration(last, registered))
                    documents.set(documents.size() - 1, registered);
                else
                    documents.add(registered);
            }
        }
        if (current.issuedAt() != null && !current.invoiceNo().isEmpty())
            appendMissing(documents, blueDocument(current));
        if ((current.stateEnum().isRedFlushed() || current.stateEnum().isRedFlushPendingVerification())
                && current.redFlushedAt() != null)
            appendMissing(documents, redDocument(current));
        current.history().forEach(document -> appendMissing(documents, document));
        var files = documents.stream().map(TaxInvoiceDocument::evidenceId).filter(id -> !id.isBlank())
                .distinct().map(id -> tx.find(Evidence.class, id)).flatMap(Optional::stream).toList();
        var owners = deliveredOwners(tx, codec, files);
        var visible = documents.stream().map(doc -> doc.evidenceId().isBlank()
                || current.id().equals(owners.get(doc.evidenceId()))
                        ? doc
                        : new TaxInvoiceDocument(doc.number(), doc.blueInvoiceNo(), "", doc.amountCents(),
                                doc.registeredBy(), doc.registeredAt(), doc.verifiedBy(), doc.verifiedAt()))
                .toList();
        return current.withHistoricalDocuments(visible);
    }

    private static TaxInvoiceDocument blueDocument(InvoiceRequest invoice) {
        return new TaxInvoiceDocument(invoice.invoiceNo(), invoice.invoiceNo(), invoice.evidenceId(),
                invoice.amountCents(), invoice.issuedBy(), invoice.issuedAt(), null, null);
    }

    private static TaxInvoiceDocument redDocument(InvoiceRequest invoice) {
        return invoice.history().stream().filter(doc -> doc.isRed() && doc.number().equals(invoice.redFlushInvoiceNo())
                && doc.blueInvoiceNo().equals(invoice.invoiceNo()) && doc.registeredAt().equals(invoice.redFlushedAt()))
                .findFirst().orElseGet(() -> new TaxInvoiceDocument(invoice.redFlushInvoiceNo(), invoice.invoiceNo(),
                        invoice.redFlushEvidenceId(), null, invoice.redFlushedBy(), invoice.redFlushedAt(), null,
                        null));
    }

    private static boolean sameRegistration(TaxInvoiceDocument left, TaxInvoiceDocument right) {
        return left.number().equals(right.number()) && left.blueInvoiceNo().equals(right.blueInvoiceNo())
                && left.evidenceId().equals(right.evidenceId()) && left.registeredAt().equals(right.registeredAt());
    }

    private static void appendMissing(List<TaxInvoiceDocument> documents, TaxInvoiceDocument document) {
        if (documents.stream().noneMatch(existing -> sameRegistration(existing, document)))
            documents.add(document);
    }

    private static boolean isDocumentReceipt(CommandReceipt receipt) {
        return "InvoiceRequest".equals(receipt.resultType())
                && (CommandId.INVOICE_ISSUE.receiptAction().equals(receipt.command())
                        || CommandId.INVOICE_MARK_RED_FLUSHED.receiptAction().equals(receipt.command()));
    }

    private static void visitLegacyDocuments(ReadRepository tx, Codec codec, Consumer<Binding> visitor) {
        scan(tx, InvoiceRequest.class, invoice -> visitSlots(tx, invoice, visitor));
        scan(tx, CommandReceipt.class, receipt -> {
            if (!isDocumentReceipt(receipt))
                return;
            var invoice = codec.decodeSnapshot(receipt.resultJson(), InvoiceRequest.class);
            if (!invoice.id().equals(InvoiceCases.invoiceIdForOrder(invoice.orderId())))
                return;
            tx.find(InvoiceRequest.class, invoice.id()).filter(current -> current.ownerId().equals(invoice.ownerId())
                    && current.merchantId().equals(invoice.merchantId()) && current.orderId().equals(invoice.orderId()))
                    .ifPresent(current -> visitSlots(tx, invoice, visitor));
        });
    }

    private static void visitSlots(ReadRepository tx, InvoiceRequest invoice, Consumer<Binding> visitor) {
        visitFile(tx, invoice.id(), invoice.evidenceId(), invoice.issuedBy(), visitor);
        visitFile(tx, invoice.id(), invoice.redFlushEvidenceId(), invoice.redFlushedBy(), visitor);
    }

    private static void visitFile(ReadRepository tx, String invoiceId, String fileId, String registeredBy,
            Consumer<Binding> visitor) {
        if (!fileId.isBlank())
            tx.find(Evidence.class, fileId).filter(file -> file.purposeEnum() == EvidencePurpose.INVOICE
                    && file.ownerId().equals(registeredBy))
                    .ifPresent(file -> visitor.accept(new Binding(invoiceId, file)));
    }

    private static <T extends Aggregate> void scan(ReadRepository tx, Class<T> type, Consumer<T> visitor) {
        String cursor = null;
        do {
            var records = tx.query(type, new Repository.Query(null, null, null, cursor, 200));
            records.forEach(visitor);
            cursor = records.size() == 200 ? records.get(records.size() - 1).id() : null;
        } while (cursor != null);
    }

    private InvoiceDocumentBindings() {
    }
}
