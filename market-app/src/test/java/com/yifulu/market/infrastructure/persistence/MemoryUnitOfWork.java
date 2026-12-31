package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.CatalogSort;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.model.valobj.UserRole;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.trade.adapter.repository.BuyerAddressStore;
import com.yifulu.market.domain.trade.adapter.repository.BuyerFavoriteStore;
import com.yifulu.market.domain.trade.model.valobj.BuyerAddress;
import com.yifulu.market.domain.trade.model.valobj.BuyerFavorite;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisRefundOrderRelationalRepository;
import com.yifulu.market.infrastructure.security.Crypto;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Function;

/** 真实事务快照的单进程测试实现（含 5 张 A1 基础设施表同事务原子提交/回滚的内存 Store）。不是生产数据库，也不冒充 MySQL 测试。 */
public class MemoryUnitOfWork implements CatalogUnitOfWork, InfraStoreProvider {
    private static final java.util.concurrent.atomic.AtomicLong UPDATED_SEQ = new java.util.concurrent.atomic.AtomicLong(
            0L);

    protected static long nextUpdatedSeq() {
        return UPDATED_SEQ.incrementAndGet();
    }

    protected static void advanceUpdatedSeqFloor(long floor) {
        UPDATED_SEQ.updateAndGet(cur -> Math.max(cur, floor));
    }

    protected Map<String, Aggregate> data = new HashMap<>();
    protected Map<String, String> claims = new HashMap<>();
    protected Map<String, Long> updatedAt = new HashMap<>();

    private Map<String, AuditEntry> auditLogs = new HashMap<>();
    private Map<String, InboxEntry> inboxEntries = new HashMap<>();
    private Map<String, Evidence> evidences = new HashMap<>();
    private Map<String, ReviewRecord> reviewRecords = new HashMap<>();
    private Map<String, Session> sessions = new HashMap<>();
    private Map<String, UserRole> userRoles = new HashMap<>();

    private final ThreadLocal<InfraTxFrame> activeInfraFrame = new ThreadLocal<>();

    private final AuditLogStore auditLogStore = new InMemoryAuditLogStore();
    private final InboxStore inboxStore = new InMemoryInboxStore();
    private final EvidenceStore evidenceStore = new InMemoryEvidenceStore();
    private final ReviewRecordStore reviewRecordStore = new InMemoryReviewRecordStore();
    private final UserSessionStore userSessionStore = new InMemoryUserSessionStore();
    private final UserRoleStore userRoleStore = new InMemoryUserRoleStore();
    private final Map<String, BuyerAddress> buyerAddresses = new HashMap<>();
    private final Map<String, BuyerFavorite> buyerFavorites = new HashMap<>();
    private final BuyerAddressStore buyerAddressStore = new InMemoryBuyerAddressStore();
    private final BuyerFavoriteStore buyerFavoriteStore = new InMemoryBuyerFavoriteStore();

    private record InfraTxFrame(
            Map<String, Aggregate> aggregates,
            Map<String, AuditEntry> auditLogs,
            Map<String, InboxEntry> inboxEntries,
            Map<String, Evidence> evidences,
            Map<String, ReviewRecord> reviewRecords,
            Map<String, Session> sessions,
            Map<String, UserRole> userRoles,
            boolean readOnly) {}

    protected void commit(Map<String, Aggregate> next, Map<String, String> nextClaims,
            Map<String, Long> nextUpdatedAt) {
        data = next;
        claims = nextClaims;
        updatedAt = nextUpdatedAt;
    }

    /** Test-only helper for hydrating historical snapshots with arbitrary persisted versions. */
    public synchronized void loadSnapshot(Aggregate aggregate) {
        String key = Aggregate.typeCode(aggregate.getClass()) + ":" + aggregate.id();
        data.put(key, aggregate);
        updatedAt.put(key, nextUpdatedSeq());
        // Historical replay fixtures may load separate Listing + ClearanceLot/WholesaleOffer rows;
        // mirror Listing review state onto the folded product aggregate in memory.
        if (aggregate instanceof Listing listing) {
            if ("CLEARANCE".equals(listing.scene())) {
                String lotKey = Aggregate.typeCode(ClearanceLot.class) + ":" + listing.targetId();
                if (data.get(lotKey) instanceof ClearanceLot lot) {
                    data.put(lotKey, lot.withReviewProjection(
                            listing.state(), listing.reviewReason(), listing.publishedAt(), listing.stockId()));
                }
            } else if ("WHOLESALE".equals(listing.scene())) {
                String offerKey = Aggregate.typeCode(WholesaleOffer.class) + ":" + listing.targetId();
                if (data.get(offerKey) instanceof WholesaleOffer offer) {
                    data.put(offerKey, offer.withReviewProjection(
                            listing.state(), listing.reviewReason(), listing.publishedAt(), listing.stockId()));
                }
            }
        } else if (aggregate instanceof ClearanceLot lot) {
            String listingKey = Aggregate.typeCode(Listing.class) + ":" + lot.id();
            if (data.get(listingKey) instanceof Listing listing) {
                data.put(key, lot.withReviewProjection(
                        listing.state(), listing.reviewReason(), listing.publishedAt(), listing.stockId()));
            }
        } else if (aggregate instanceof WholesaleOffer offer) {
            String listingKey = Aggregate.typeCode(Listing.class) + ":" + offer.id();
            if (data.get(listingKey) instanceof Listing listing) {
                data.put(key, offer.withReviewProjection(
                        listing.state(), listing.reviewReason(), listing.publishedAt(), listing.stockId()));
            }
        }
    }

    /** Test-only helper for hydrating historical unique claims. */
    public synchronized void loadClaim(String namespace, String key, String ownerId) {
        claims.put(namespace + ":" + key, ownerId);
    }

    @Override
    public AuditLogStore auditLogStore() {
        return auditLogStore;
    }

    @Override
    public InboxStore inboxStore() {
        return inboxStore;
    }

    @Override
    public EvidenceStore evidenceStore() {
        return evidenceStore;
    }

    @Override
    public ReviewRecordStore reviewRecordStore() {
        return reviewRecordStore;
    }

    @Override
    public UserSessionStore userSessionStore() {
        return userSessionStore;
    }

    @Override
    public UserRoleStore userRoleStore() {
        return userRoleStore;
    }

    @Override
    public BuyerAddressStore buyerAddressStore() {
        return buyerAddressStore;
    }

    @Override
    public BuyerFavoriteStore buyerFavoriteStore() {
        return buyerFavoriteStore;
    }

    /** Test-only helper returning all committed inbox entries for assertion parity with historical full scans. */
    public synchronized List<InboxEntry> allInboxEntries() {
        InfraTxFrame frame = activeInfraFrame.get();
        Map<String, InboxEntry> source = frame != null ? frame.inboxEntries() : inboxEntries;
        return source.values().stream()
                .sorted(Comparator.comparing((InboxEntry e) -> truncMillis(e.occurredAt())).reversed()
                        .thenComparing(InboxEntry::id, Comparator.reverseOrder()))
                .toList();
    }

    /** Test-only helper returning all committed audit entries. */
    public synchronized List<AuditEntry> allAuditEntries() {
        InfraTxFrame frame = activeInfraFrame.get();
        Map<String, AuditEntry> source = frame != null ? frame.auditLogs() : auditLogs;
        return source.values().stream()
                .sorted(Comparator.comparing((AuditEntry e) -> truncMillis(e.occurredAt())).reversed()
                        .thenComparing(AuditEntry::id, Comparator.reverseOrder()))
                .toList();
    }

    /** Test-only helper returning all committed evidence records. */
    public synchronized List<Evidence> allEvidences() {
        InfraTxFrame frame = activeInfraFrame.get();
        Map<String, Evidence> source = frame != null ? frame.evidences() : evidences;
        return source.values().stream().sorted(Comparator.comparing(Evidence::id)).toList();
    }

    /** Test-only helper returning all committed review records. */
    public synchronized List<ReviewRecord> allReviewRecords() {
        InfraTxFrame frame = activeInfraFrame.get();
        Map<String, ReviewRecord> source = frame != null ? frame.reviewRecords() : reviewRecords;
        return source.values().stream()
                .sorted(Comparator.comparing((ReviewRecord r) -> truncMillis(r.reviewedAt())).reversed()
                        .thenComparing(ReviewRecord::id, Comparator.reverseOrder()))
                .toList();
    }

    /** Test-only helper returning all committed sessions. */
    public synchronized List<Session> allSessions() {
        InfraTxFrame frame = activeInfraFrame.get();
        Map<String, Session> source = frame != null ? frame.sessions() : sessions;
        return source.values().stream().sorted(Comparator.comparing(Session::id)).toList();
    }

    @Override
    public synchronized <T> T transact(Function<Repository, T> work) {
        var next = new HashMap<>(data);
        var unique = new HashMap<>(claims);
        var nextUpdated = new HashMap<>(updatedAt);
        var nextAudits = new HashMap<>(auditLogs);
        var nextInboxes = new HashMap<>(inboxEntries);
        var nextEvidences = new HashMap<>(evidences);
        var nextReviews = new HashMap<>(reviewRecords);
        var nextSessions = new HashMap<>(sessions);
        var nextUserRoles = new HashMap<>(userRoles);
        InfraTxFrame previous = activeInfraFrame.get();
        activeInfraFrame.set(new InfraTxFrame(
                next, nextAudits, nextInboxes, nextEvidences, nextReviews, nextSessions, nextUserRoles, false));
        try {
            T result = work.apply(new Tx(next, unique, nextUpdated, false));
            commit(next, unique, nextUpdated);
            auditLogs = nextAudits;
            inboxEntries = nextInboxes;
            evidences = nextEvidences;
            reviewRecords = nextReviews;
            sessions = nextSessions;
            userRoles = nextUserRoles;
            return result;
        } finally {
            if (previous == null) {
                activeInfraFrame.remove();
            } else {
                activeInfraFrame.set(previous);
            }
        }
    }

    @Override
    public synchronized <T> T readCatalog(Function<CatalogReadRepository, T> work) {
        InfraTxFrame previous = activeInfraFrame.get();
        activeInfraFrame.set(
                new InfraTxFrame(data, auditLogs, inboxEntries, evidences, reviewRecords, sessions, userRoles, true));
        try {
            return work.apply(new Tx(data, claims, updatedAt, true));
        } finally {
            if (previous == null) {
                activeInfraFrame.remove();
            } else {
                activeInfraFrame.set(previous);
            }
        }
    }

    @Override
    public synchronized PiiEncryptionStatus piiEncryptionStatus() {
        return new PiiEncryptionStatus(
                21,
                0L,
                0L,
                activeEncryptionKeyId(),
                true);
    }

    private InfraTxFrame requireWritableInfraFrame() {
        InfraTxFrame frame = activeInfraFrame.get();
        if (frame != null && frame.readOnly()) {
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        }
        return frame;
    }

    private static Instant truncMillis(Instant value) {
        return Objects.requireNonNull(value, "instant").truncatedTo(ChronoUnit.MILLIS);
    }

    private static boolean afterDescendingCursor(
            Instant itemTime, String itemId, Instant cursorTime, String cursorId) {
        if (cursorTime == null) {
            return true;
        }
        int cmp = itemTime.compareTo(cursorTime);
        return cmp < 0 || (cmp == 0 && itemId.compareTo(cursorId) < 0);
    }

    private final class InMemoryAuditLogStore implements AuditLogStore {
        @Override
        public void append(AuditEntry entry) {
            Objects.requireNonNull(entry, "entry");
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, AuditEntry> target = frame != null ? frame.auditLogs() : auditLogs;
                String id = entry.id().strip();
                BusinessException.require(!target.containsKey(id), PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT);
                target.put(id, entry);
            }
        }

        @Override
        public Optional<AuditEntry> findById(String auditId) {
            if (auditId == null || auditId.isBlank()) {
                return Optional.empty();
            }
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, AuditEntry> source = frame != null ? frame.auditLogs() : auditLogs;
                return Optional.ofNullable(source.get(auditId.strip()));
            }
        }

        @Override
        public OperationsKeysetPage<AuditEntry> listKeyset(Instant cursorOccurredAt, String cursorId, int limit) {
            Instant boundTime = cursorOccurredAt == null ? null : truncMillis(cursorOccurredAt);
            String boundId = cursorId == null ? null : cursorId.strip();
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, AuditEntry> source = frame != null ? frame.auditLogs() : auditLogs;
                List<AuditEntry> fetched = source.values().stream()
                        .filter(e -> afterDescendingCursor(truncMillis(e.occurredAt()), e.id(), boundTime, boundId))
                        .sorted(Comparator.comparing((AuditEntry e) -> truncMillis(e.occurredAt())).reversed()
                                .thenComparing(AuditEntry::id, Comparator.reverseOrder()))
                        .limit(limit + 1L)
                        .toList();
                if (fetched.isEmpty()) {
                    return OperationsKeysetPage.empty();
                }
                boolean hasMore = fetched.size() > limit;
                List<AuditEntry> page = hasMore ? fetched.subList(0, limit) : fetched;
                AuditEntry last = page.get(page.size() - 1);
                return new OperationsKeysetPage<>(
                        page,
                        hasMore ? truncMillis(last.occurredAt()) : null,
                        hasMore ? last.id() : null,
                        hasMore);
            }
        }
    }

    private final class InMemoryInboxStore implements InboxStore {
        @Override
        public boolean appendIfAbsent(InboxEntry entry) {
            Objects.requireNonNull(entry, "entry");
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, InboxEntry> target = frame != null ? frame.inboxEntries() : inboxEntries;
                String id = entry.id().strip();
                return target.putIfAbsent(id, entry) == null;
            }
        }

        @Override
        public Optional<InboxEntry> findById(String entryId) {
            if (entryId == null || entryId.isBlank()) {
                return Optional.empty();
            }
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, InboxEntry> source = frame != null ? frame.inboxEntries() : inboxEntries;
                return Optional.ofNullable(source.get(entryId.strip()));
            }
        }

        @Override
        public OperationsKeysetPage<InboxEntry> listByOwnerKeyset(
                String ownerId, Instant cursorOccurredAt, String cursorId, int limit) {
            String normalizedOwner = Objects.requireNonNull(ownerId, "ownerId").strip();
            Instant boundTime = cursorOccurredAt == null ? null : truncMillis(cursorOccurredAt);
            String boundId = cursorId == null ? null : cursorId.strip();
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, InboxEntry> source = frame != null ? frame.inboxEntries() : inboxEntries;
                List<InboxEntry> fetched = source.values().stream()
                        .filter(e -> normalizedOwner.equals(e.ownerId()))
                        .filter(e -> afterDescendingCursor(truncMillis(e.occurredAt()), e.id(), boundTime, boundId))
                        .sorted(Comparator.comparing((InboxEntry e) -> truncMillis(e.occurredAt())).reversed()
                                .thenComparing(InboxEntry::id, Comparator.reverseOrder()))
                        .limit(limit + 1L)
                        .toList();
                if (fetched.isEmpty()) {
                    return OperationsKeysetPage.empty();
                }
                boolean hasMore = fetched.size() > limit;
                List<InboxEntry> page = hasMore ? fetched.subList(0, limit) : fetched;
                InboxEntry last = page.get(page.size() - 1);
                return new OperationsKeysetPage<>(
                        page,
                        hasMore ? truncMillis(last.occurredAt()) : null,
                        hasMore ? last.id() : null,
                        hasMore);
            }
        }
    }

    private final class InMemoryEvidenceStore implements EvidenceStore {
        @Override
        public void append(Evidence evidence) {
            Objects.requireNonNull(evidence, "evidence");
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, Evidence> target = frame != null ? frame.evidences() : evidences;
                String id = evidence.id().strip();
                BusinessException.require(!target.containsKey(id), PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT);
                boolean dupKey = target.values().stream()
                        .anyMatch(existing -> existing.storageKey().equals(evidence.storageKey()));
                BusinessException.require(!dupKey, CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                target.put(id, evidence);
            }
        }

        @Override
        public Optional<Evidence> findById(String evidenceId) {
            if (evidenceId == null || evidenceId.isBlank()) {
                return Optional.empty();
            }
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, Evidence> source = frame != null ? frame.evidences() : evidences;
                return Optional.ofNullable(source.get(evidenceId.strip()));
            }
        }

        @Override
        public Optional<Evidence> findByStorageKey(String storageKey) {
            if (storageKey == null || storageKey.isBlank()) {
                return Optional.empty();
            }
            String normalizedKey = storageKey.strip();
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, Evidence> source = frame != null ? frame.evidences() : evidences;
                return source.values().stream()
                        .filter(e -> normalizedKey.equals(e.storageKey()))
                        .findFirst();
            }
        }
    }

    private final class InMemoryReviewRecordStore implements ReviewRecordStore {
        @Override
        public void append(ReviewRecord reviewRecord) {
            Objects.requireNonNull(reviewRecord, "reviewRecord");
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, ReviewRecord> target = frame != null ? frame.reviewRecords() : reviewRecords;
                String id = reviewRecord.id().strip();
                BusinessException.require(!target.containsKey(id), PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT);
                target.put(id, reviewRecord);
            }
        }

        @Override
        public Optional<ReviewRecord> findById(String reviewRecordId) {
            if (reviewRecordId == null || reviewRecordId.isBlank()) {
                return Optional.empty();
            }
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, ReviewRecord> source = frame != null ? frame.reviewRecords() : reviewRecords;
                return Optional.ofNullable(source.get(reviewRecordId.strip()));
            }
        }

        @Override
        public OperationsKeysetPage<ReviewRecord> listKeyset(
                String merchantId, String decision, Instant cursorReviewedAt, String cursorId, int limit) {
            String normalizedMerchant = merchantId == null ? null : merchantId.strip();
            String normalizedDecision = decision == null || decision.isBlank() ? null : decision.strip();
            Instant boundTime = cursorReviewedAt == null ? null : truncMillis(cursorReviewedAt);
            String boundId = cursorId == null ? null : cursorId.strip();
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, ReviewRecord> source = frame != null ? frame.reviewRecords() : reviewRecords;
                List<ReviewRecord> fetched = source.values().stream()
                        .filter(r -> normalizedMerchant == null || normalizedMerchant.equals(r.merchantId()))
                        .filter(r -> normalizedDecision == null || normalizedDecision.equals(r.decision()))
                        .filter(r -> afterDescendingCursor(truncMillis(r.reviewedAt()), r.id(), boundTime, boundId))
                        .sorted(Comparator.comparing((ReviewRecord r) -> truncMillis(r.reviewedAt())).reversed()
                                .thenComparing(ReviewRecord::id, Comparator.reverseOrder()))
                        .limit(limit + 1L)
                        .toList();
                if (fetched.isEmpty()) {
                    return OperationsKeysetPage.empty();
                }
                boolean hasMore = fetched.size() > limit;
                List<ReviewRecord> page = hasMore ? fetched.subList(0, limit) : fetched;
                ReviewRecord last = page.get(page.size() - 1);
                return new OperationsKeysetPage<>(
                        page,
                        hasMore ? truncMillis(last.reviewedAt()) : null,
                        hasMore ? last.id() : null,
                        hasMore);
            }
        }
    }

    private final class InMemoryUserSessionStore implements UserSessionStore {
        @Override
        public void insert(Session session) {
            Objects.requireNonNull(session, "session");
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, Session> target = frame != null ? frame.sessions() : sessions;
                String id = session.id().strip();
                BusinessException.require(!target.containsKey(id), CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT);
                target.put(id, new Session(id, session.version(), session.ownerId(), truncMillis(session.expiresAt()),
                        session.revoked()));
            }
        }

        @Override
        public Optional<Session> findById(String tokenHash) {
            if (tokenHash == null || tokenHash.isBlank()) {
                return Optional.empty();
            }
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, Session> source = frame != null ? frame.sessions() : sessions;
                return Optional.ofNullable(source.get(tokenHash.strip()));
            }
        }

        @Override
        public Optional<AuthSnapshot> findAuthSnapshotById(String tokenHash) {
            if (tokenHash == null || tokenHash.isBlank()) {
                return Optional.empty();
            }
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, Session> source = frame != null ? frame.sessions() : sessions;
                Session session = source.get(tokenHash.strip());
                if (session == null) {
                    return Optional.empty();
                }
                Map<String, Aggregate> aggSource = frame != null ? frame.aggregates() : data;
                Aggregate rawUser = aggSource.get(Aggregate.typeCode(UserAccount.class) + ":" + session.ownerId());
                UserAccount user = rawUser instanceof UserAccount u ? u : null;
                return Optional.of(new AuthSnapshot(
                        session.id(),
                        session.version(),
                        session.ownerId(),
                        session.expiresAt(),
                        session.revoked(),
                        user != null ? user.enabled() : null,
                        user != null ? user.login() : null));
            }
        }

        @Override
        public boolean revokeById(String tokenHash) {
            if (tokenHash == null || tokenHash.isBlank()) {
                return false;
            }
            String id = tokenHash.strip();
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, Session> target = frame != null ? frame.sessions() : sessions;
                Session current = target.get(id);
                if (current == null || current.revoked()) {
                    return false;
                }
                target.put(id, current.revoke());
                return true;
            }
        }

        @Override
        public int revokeAllByUserId(String userId) {
            String normalizedUser = Objects.requireNonNull(userId, "userId").strip();
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, Session> target = frame != null ? frame.sessions() : sessions;
                int updated = 0;
                for (Map.Entry<String, Session> entry : target.entrySet()) {
                    Session current = entry.getValue();
                    if (normalizedUser.equals(current.ownerId()) && !current.revoked()) {
                        entry.setValue(current.revoke());
                        updated++;
                    }
                }
                return updated;
            }
        }

        @Override
        public int deleteExpiredBefore(Instant cutoff, int limit) {
            Instant bound = truncMillis(cutoff);
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, Session> target = frame != null ? frame.sessions() : sessions;
                List<String> victims = target.values().stream()
                        .filter(s -> s.expiresAt().isBefore(bound))
                        .sorted(Comparator.comparing(Session::expiresAt))
                        .limit(limit)
                        .map(Session::id)
                        .toList();
                victims.forEach(target::remove);
                return victims.size();
            }
        }
    }

    private final class InMemoryUserRoleStore implements UserRoleStore {
        private static String roleKey(String userId, RoleScopeType scopeType, String scopeId, String roleCode) {
            return userId + "|" + scopeType.name() + "|" + scopeId + "|" + roleCode;
        }

        @Override
        public boolean grant(String userId, RoleScopeType scopeType, String scopeId, String roleCode) {
            Objects.requireNonNull(scopeType, "scopeType");
            String normalizedUserId = Checks.text(userId, "USER_ID", 80);
            String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
            Role role = Role.parse(scopeType, roleCode);
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, UserRole> target = frame != null ? frame.userRoles() : userRoles;
                String key = roleKey(normalizedUserId, scopeType, normalizedScopeId, role.code());
                return target.putIfAbsent(key, new UserRole(
                        normalizedUserId, scopeType.name(), normalizedScopeId, role.code(), Instant.now())) == null;
            }
        }

        @Override
        public boolean revoke(String userId, RoleScopeType scopeType, String scopeId, String roleCode) {
            Objects.requireNonNull(scopeType, "scopeType");
            String normalizedUserId = Checks.text(userId, "USER_ID", 80);
            String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
            String normalizedRoleCode = Checks.text(roleCode, "ROLE_CODE", 32);
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, UserRole> target = frame != null ? frame.userRoles() : userRoles;
                return target
                        .remove(roleKey(normalizedUserId, scopeType, normalizedScopeId, normalizedRoleCode)) != null;
            }
        }

        @Override
        public int revokeAllByUser(String userId) {
            String normalizedUserId = Checks.text(userId, "USER_ID", 80);
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = requireWritableInfraFrame();
                Map<String, UserRole> target = frame != null ? frame.userRoles() : userRoles;
                List<String> keys = target.entrySet().stream()
                        .filter(e -> normalizedUserId.equals(e.getValue().userId()))
                        .map(Map.Entry::getKey)
                        .toList();
                keys.forEach(target::remove);
                return keys.size();
            }
        }

        @Override
        public List<UserRole> findByUser(String userId) {
            String normalizedUserId = Checks.text(userId, "USER_ID", 80);
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, UserRole> source = frame != null ? frame.userRoles() : userRoles;
                return source.values().stream()
                        .filter(r -> normalizedUserId.equals(r.userId()))
                        .sorted(Comparator.comparing(UserRole::scopeType)
                                .thenComparing(UserRole::scopeId)
                                .thenComparing(UserRole::roleCode))
                        .toList();
            }
        }

        @Override
        public List<UserRole> findByUserAndScope(String userId, RoleScopeType scopeType, String scopeId) {
            Objects.requireNonNull(scopeType, "scopeType");
            String normalizedUserId = Checks.text(userId, "USER_ID", 80);
            String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, UserRole> source = frame != null ? frame.userRoles() : userRoles;
                return source.values().stream()
                        .filter(r -> normalizedUserId.equals(r.userId())
                                && scopeType.name().equals(r.scopeType())
                                && normalizedScopeId.equals(r.scopeId()))
                        .sorted(Comparator.comparing(UserRole::roleCode))
                        .toList();
            }
        }

        @Override
        public List<UserRole> findByScope(RoleScopeType scopeType, String scopeId) {
            Objects.requireNonNull(scopeType, "scopeType");
            String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, UserRole> source = frame != null ? frame.userRoles() : userRoles;
                return source.values().stream()
                        .filter(r -> scopeType.name().equals(r.scopeType())
                                && normalizedScopeId.equals(r.scopeId()))
                        .sorted(Comparator.comparing(UserRole::roleCode).thenComparing(UserRole::userId))
                        .toList();
            }
        }

        @Override
        public List<String> findUserIdsByRole(RoleScopeType scopeType, String scopeId, String roleCode) {
            Objects.requireNonNull(scopeType, "scopeType");
            String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
            String normalizedRoleCode = Checks.text(roleCode, "ROLE_CODE", 32);
            synchronized (MemoryUnitOfWork.this) {
                InfraTxFrame frame = activeInfraFrame.get();
                Map<String, UserRole> source = frame != null ? frame.userRoles() : userRoles;
                return source.values().stream()
                        .filter(r -> scopeType.name().equals(r.scopeType())
                                && normalizedScopeId.equals(r.scopeId())
                                && normalizedRoleCode.equals(r.roleCode()))
                        .map(UserRole::userId)
                        .sorted()
                        .toList();
            }
        }

        @Override
        public List<String> findUserIdsByRoleForUpdate(RoleScopeType scopeType, String scopeId, String roleCode) {
            synchronized (MemoryUnitOfWork.this) {
                requireWritableInfraFrame();
                return findUserIdsByRole(scopeType, scopeId, roleCode);
            }
        }
    }

    protected static final class Tx implements Repository, CatalogReadRepository {
        private static final ZoneId REPORT_ZONE = ZoneId.of("Asia/Shanghai");

        final Map<String, Aggregate> data;
        final Map<String, String> claims;
        final Map<String, Long> updatedAt;
        final boolean readOnly;

        Tx(Map<String, Aggregate> d, Map<String, String> c, Map<String, Long> u, boolean ro) {
            data = d;
            claims = c;
            updatedAt = u;
            readOnly = ro;
        }

        String key(Class<?> type, String id) {
            return Aggregate.typeCode(type) + ":" + id;
        }

        @SuppressWarnings("unchecked")
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            if (type == Listing.class) {
                Aggregate direct = data.get(key(Listing.class, id));
                if (data.get(key(ClearanceLot.class, id)) instanceof ClearanceLot lot) {
                    return Optional.of((T) lot.toListing());
                }
                if (data.get(key(WholesaleOffer.class, id)) instanceof WholesaleOffer offer) {
                    return Optional.of((T) offer.toListing());
                }
                return Optional.ofNullable(type.cast(direct));
            }
            return Optional.ofNullable(type.cast(data.get(key(type, id))));
        }

        private <T extends Aggregate> List<T> allOf(Class<T> type) {
            if (type == Listing.class) {
                var byId = new LinkedHashMap<String, Listing>();
                for (var row : data.values()) {
                    if (row instanceof ClearanceLot lot) {
                        byId.put(lot.id(), lot.toListing());
                    } else if (row instanceof WholesaleOffer offer) {
                        byId.put(offer.id(), offer.toListing());
                    }
                }
                for (var row : data.values()) {
                    if (row instanceof Listing listing) {
                        byId.putIfAbsent(listing.id(), listing);
                    }
                }
                return byId.values().stream().map(type::cast).toList();
            }
            return data.values().stream().filter(type::isInstance).map(type::cast).toList();
        }

        private long updatedAtOf(Class<?> type, String id) {
            if (type == Listing.class) {
                String lotKey = key(ClearanceLot.class, id);
                if (updatedAt.containsKey(lotKey)) {
                    return updatedAt.get(lotKey);
                }
                String offerKey = key(WholesaleOffer.class, id);
                if (updatedAt.containsKey(offerKey)) {
                    return updatedAt.get(offerKey);
                }
            }
            return updatedAt.getOrDefault(key(type, id), 0L);
        }

        @Override
        public <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            // 外层 transact() 为 synchronized 单进程串行，显式实现避免默认回退静默丢锁语义。
            return find(type, id);
        }

        @Override
        public <T extends Aggregate> Map<String, Long> countByMerchant(Class<T> type, Set<String> merchantIds,
                String state) {
            Objects.requireNonNull(state);
            var counts = new HashMap<String, Long>();
            if (!merchantIds.isEmpty())
                for (var row : allOf(type)) {
                    if (state.equals(row.state()) && merchantIds.contains(row.merchantId()))
                        counts.merge(row.merchantId(), 1L, Long::sum);
                }
            return Map.copyOf(counts);
        }

        @Override
        public <T extends Aggregate> Map<String, Long> countByState(Class<T> type, String merchantId) {
            var counts = new HashMap<String, Long>();
            for (var row : allOf(type)) {
                if (merchantId == null || merchantId.equals(row.merchantId()))
                    counts.merge(row.state(), 1L, Long::sum);
            }
            return Map.copyOf(counts);
        }

        public <T extends Aggregate> List<T> query(Class<T> type, Query q) {
            return allOf(type).stream()
                    .filter(a -> q.ownerId() == null || a.ownerId().equals(q.ownerId()))
                    .filter(a -> q.merchantId() == null || a.merchantId().equals(q.merchantId()))
                    .filter(a -> q.state() == null || a.state().equals(q.state()))
                    .filter(a -> q.afterId() == null || a.id().compareTo(q.afterId()) > 0)
                    .sorted(Comparator.comparing(Aggregate::id)).limit(q.limit()).toList();
        }

        @Override
        public <T extends Aggregate> List<T> queryNewest(Class<T> type, Query q) {
            return queryNewestPage(type, q).items();
        }

        @Override
        public <T extends Aggregate> NewestPage<T> queryNewestPage(Class<T> type, Query pageQuery) {
            Long cursorTs = null;
            String cursorId = null;
            if (pageQuery.afterId() != null) {
                var composite = CompositeCursor.tryParse(pageQuery.afterId());
                if (composite.isPresent()) {
                    cursorTs = composite.get().updatedAtMs();
                    cursorId = composite.get().aggregateId();
                } else {
                    T anchor = find(type, pageQuery.afterId()).orElse(null);
                    if (anchor == null
                            || (pageQuery.ownerId() != null && !anchor.ownerId().equals(pageQuery.ownerId()))
                            || (pageQuery.merchantId() != null && !anchor.merchantId().equals(pageQuery.merchantId()))
                            || (pageQuery.state() != null && !anchor.state().equals(pageQuery.state())))
                        return new NewestPage<>(List.of(), null);
                    cursorTs = updatedAtOf(type, pageQuery.afterId());
                    cursorId = pageQuery.afterId();
                }
            }
            final Long resolvedCursorTs = cursorTs;
            final String resolvedCursorId = cursorId;
            var entries = allOf(type).stream()
                    .filter(a -> pageQuery.ownerId() == null || a.ownerId().equals(pageQuery.ownerId()))
                    .filter(a -> pageQuery.merchantId() == null || a.merchantId().equals(pageQuery.merchantId()))
                    .filter(a -> pageQuery.state() == null || a.state().equals(pageQuery.state()))
                    .filter(a -> {
                        if (resolvedCursorTs == null)
                            return true;
                        long ts = updatedAtOf(type, a.id());
                        return ts <= resolvedCursorTs
                                && (ts < resolvedCursorTs || a.id().compareTo(resolvedCursorId) > 0);
                    })
                    .sorted(Comparator.<T>comparingLong(a -> updatedAtOf(type, a.id()))
                            .reversed()
                            .thenComparing(Aggregate::id))
                    .limit(pageQuery.limit())
                    .map(a -> new NewestEntry<>(a, updatedAtOf(type, a.id())))
                    .toList();
            String nextCursor = entries.size() < pageQuery.limit() || entries.isEmpty()
                    ? null
                    : entries.get(entries.size() - 1).cursor();
            return new NewestPage<>(entries, nextCursor);
        }

        @Override
        public List<String> searchCatalogIds(CatalogQuery catalogQuery) {
            return searchCatalogCandidates(catalogQuery).stream()
                    .map(CatalogCandidate::id)
                    .toList();
        }

        @Override
        public List<CatalogCandidate> searchCatalogCandidates(CatalogQuery catalogQuery) {
            var plan = com.yifulu.market.domain.catalog.service.CatalogKeywordSearch.parse(catalogQuery.keyword());
            List<CatalogCandidate> strict = searchCatalogCandidatesWithMatchMode(catalogQuery, plan, false);
            if (!strict.isEmpty() || !plan.supportsFallbackOr()) {
                return strict;
            }
            return searchCatalogCandidatesWithMatchMode(catalogQuery, plan, true);
        }

        private List<CatalogCandidate> searchCatalogCandidatesWithMatchMode(
                CatalogQuery catalogQuery,
                com.yifulu.market.domain.catalog.service.CatalogKeywordSearch.SearchPlan plan,
                boolean matchAnyTerm) {
            CatalogSort sortBy = catalogQuery.sortBy();
            PriceCursor priceCursor = catalogQuery.afterPriceCursor();
            Comparator<CatalogCandidate> order = switch (sortBy) {
                case DEFAULT -> Comparator.comparing(CatalogCandidate::id);
                case PRICE_ASC -> Comparator.comparingLong(CatalogCandidate::sortPriceCents)
                        .thenComparing(CatalogCandidate::id);
                case PRICE_DESC -> Comparator.comparingLong(CatalogCandidate::sortPriceCents)
                        .reversed()
                        .thenComparing(CatalogCandidate::id, Comparator.reverseOrder());
            };
            return allOf(Listing.class).stream()
                    .filter(l -> l.state().equals("PUBLISHED"))
                    .filter(l -> sortBy.isPriceSorted()
                            || catalogQuery.afterId() == null
                            || l.id().compareTo(catalogQuery.afterId()) > 0)
                    .filter(l -> catalogQuery.scene() == null || l.scene().equals(catalogQuery.scene()))
                    .filter(l -> catalogQuery.merchantId() == null || l.merchantId().equals(catalogQuery.merchantId()))
                    .map(listing -> {
                        var m = find(Merchant.class, listing.merchantId()).orElse(null);
                        if (m == null || !m.state().equals("ACTIVE")) {
                            return null;
                        }
                        String shopName = find(Storefront.class, listing.merchantId())
                                .map(Storefront::shopName)
                                .filter(Objects::nonNull)
                                .orElse("");
                        String legalName = m.legalName() == null ? "" : m.legalName();
                        if (listing.scene().equals("CLEARANCE")) {
                            if (catalogQuery.spuId() != null
                                    || catalogQuery.sampleOnly()
                                    || catalogQuery.mixedBatchOnly()) {
                                return null;
                            }
                            var lot = find(ClearanceLot.class, listing.targetId()).orElse(null);
                            if (lot == null || !catalogQuery.activeAt().isBefore(lot.expiresAt())) {
                                return null;
                            }
                            if (catalogQuery.category() != null && !lot.category().equals(catalogQuery.category())) {
                                return null;
                            }
                            if (catalogQuery.saleMode() != null && !lot.saleMode().equals(catalogQuery.saleMode())) {
                                return null;
                            }
                            if (catalogQuery.singleUnitOnly() && !"PIECE".equals(lot.saleMode())) {
                                return null;
                            }
                            if (!plan.isEmpty()) {
                                String text = lot.title() + " "
                                        + (lot.disclosure() == null
                                                ? ""
                                                : lot.disclosure().defects() + " " + lot.disclosure().publicLocation())
                                        + " " + shopName + " " + legalName;
                                if (!plan.matchesText(text, matchAnyTerm)) {
                                    return null;
                                }
                            }
                            if (catalogQuery.inStockOnly()) {
                                var stock = find(InventoryItem.class, lot.stockId()).orElse(null);
                                if (stock == null || stock.available() <= 0) {
                                    return null;
                                }
                            }
                            return new CatalogCandidate(listing.id(), lot.unitOrLotPriceCents());
                        }
                        if (catalogQuery.saleMode() != null || catalogQuery.inspectionOnly()) {
                            return null;
                        }
                        var off = find(WholesaleOffer.class, listing.targetId()).orElse(null);
                        if (off == null) {
                            return null;
                        }
                        if (catalogQuery.category() != null && !off.category().equals(catalogQuery.category())) {
                            return null;
                        }
                        if (catalogQuery.spuId() != null && !off.spuId().equals(catalogQuery.spuId())) {
                            return null;
                        }
                        if (catalogQuery.singleUnitOnly() && off.minOrderQty() != 1) {
                            return null;
                        }
                        if (catalogQuery.sampleOnly() && off.samplePolicy() == null) {
                            return null;
                        }
                        if (catalogQuery.mixedBatchOnly() && off.mixedGroupId().isBlank()) {
                            return null;
                        }
                        if (!plan.isEmpty()) {
                            String text = off.title() + " " + off.skuCode() + " "
                                    + (off.description() == null ? "" : off.description())
                                    + " " + shopName + " " + legalName;
                            if (!plan.matchesText(text, matchAnyTerm)) {
                                return null;
                            }
                        }
                        if (catalogQuery.inStockOnly()) {
                            var stock = find(InventoryItem.class, off.stockId()).orElse(null);
                            if (stock == null || stock.available() <= 0) {
                                return null;
                            }
                            if (off.mixedGroupId().isBlank() && stock.available() < off.minOrderQty()) {
                                return null;
                            }
                        }
                        return new CatalogCandidate(listing.id(), off.tierPrice(off.minOrderQty()));
                    })
                    .filter(Objects::nonNull)
                    .filter(candidate -> {
                        if (!sortBy.isPriceSorted() || priceCursor == null) {
                            return true;
                        }
                        if (sortBy.isAscendingPrice()) {
                            return candidate.sortPriceCents() > priceCursor.priceCents()
                                    || (candidate.sortPriceCents() == priceCursor.priceCents()
                                            && candidate.id().compareTo(priceCursor.id()) > 0);
                        }
                        return candidate.sortPriceCents() < priceCursor.priceCents()
                                || (candidate.sortPriceCents() == priceCursor.priceCents()
                                        && candidate.id().compareTo(priceCursor.id()) < 0);
                    })
                    .sorted(order)
                    .limit(catalogQuery.limit())
                    .toList();
        }

        public void save(Aggregate aggregate, long expected) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            String key = key(aggregate.getClass(), aggregate.id());
            Aggregate old = data.get(key);
            if (expected == -1) {
                BusinessException.require(old == null && aggregate.version() == 0,
                        PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT);
            } else
                BusinessException.require(old != null && old.version() == expected && aggregate.version() > expected,
                        CommonErrorCode.VERSION_CONFLICT);
            enforceNativeUniqueConstraints(aggregate);
            data.put(key, aggregate);
            updatedAt.put(key, nextUpdatedSeq());
        }

        private void enforceNativeUniqueConstraints(Aggregate aggregate) {
            if (aggregate instanceof UserAccount u) {
                String normLogin = u.login().strip().toLowerCase(Locale.ROOT);
                String normOpenId = u.openId() == null ? "" : u.openId().strip();
                for (UserAccount other : allOf(UserAccount.class)) {
                    if (other.id().equals(u.id()))
                        continue;
                    BusinessException.require(!other.login().strip().toLowerCase(Locale.ROOT).equals(normLogin),
                            IdentityErrorCode.LOGIN_ALREADY_EXISTS);
                    if (!normOpenId.isEmpty()
                            && normOpenId.equals(other.openId() == null ? "" : other.openId().strip()))
                        throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                }
            } else if (aggregate instanceof Merchant m) {
                String normPayee = m.payeeRef() == null ? "" : m.payeeRef().strip();
                for (Merchant other : allOf(Merchant.class)) {
                    if (other.id().equals(m.id()))
                        continue;
                    BusinessException.require(!other.ownerId().equals(m.ownerId()),
                            CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                    if (!normPayee.isEmpty()
                            && normPayee.equalsIgnoreCase(other.payeeRef() == null ? "" : other.payeeRef().strip()))
                        throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                }
            } else if (aggregate instanceof ClearanceLot lot) {
                Set<String> refs = lot.assets().stream()
                        .map(a -> a.assetRef().strip().toUpperCase(Locale.ROOT))
                        .collect(java.util.stream.Collectors.toSet());
                for (ClearanceLot other : allOf(ClearanceLot.class)) {
                    if (other.id().equals(lot.id()) || !other.merchantId().equals(lot.merchantId()))
                        continue;
                    for (var asset : other.assets()) {
                        BusinessException.require(!refs.contains(asset.assetRef().strip().toUpperCase(Locale.ROOT)),
                                CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                    }
                }
            } else if (aggregate instanceof WholesaleOffer offer) {
                String normSku = offer.skuCode().strip().toUpperCase(Locale.ROOT);
                for (WholesaleOffer other : allOf(WholesaleOffer.class)) {
                    if (other.id().equals(offer.id()) || !other.merchantId().equals(offer.merchantId()))
                        continue;
                    BusinessException.require(!other.skuCode().strip().toUpperCase(Locale.ROOT).equals(normSku),
                            CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                }
            } else if (aggregate instanceof PaymentOrder payment) {
                String claimKey = paymentProviderClaimKey(payment);
                if (claimKey != null) {
                    for (PaymentOrder other : allOf(PaymentOrder.class)) {
                        if (!other.id().equals(payment.id()) && claimKey.equals(paymentProviderClaimKey(other)))
                            throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                    }
                }
            } else if (aggregate instanceof RefundOrder refund) {
                String claimKey = refundProviderClaimKey(refund);
                if (claimKey != null) {
                    for (RefundOrder other : allOf(RefundOrder.class)) {
                        if (!other.id().equals(refund.id()) && claimKey.equals(refundProviderClaimKey(other)))
                            throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                    }
                }
            } else if (aggregate instanceof FulfillmentDispatch dispatch) {
                for (FulfillmentDispatch other : allOf(FulfillmentDispatch.class)) {
                    if (!other.id().equals(dispatch.id())
                            && other.orderId().equals(dispatch.orderId())
                            && other.supplierId().equals(dispatch.supplierId()))
                        throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                }
            } else if (aggregate instanceof InvoiceRequest req) {
                for (InvoiceRequest other : allOf(InvoiceRequest.class)) {
                    if (other.id().equals(req.id()))
                        continue;
                    BusinessException.require(!other.orderId().equals(req.orderId()),
                            CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                    for (TaxInvoiceDocument doc : req.history()) {
                        for (TaxInvoiceDocument otherDoc : other.history()) {
                            BusinessException.require(!doc.number().equals(otherDoc.number()),
                                    CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                            if (doc.evidenceId() != null && !doc.evidenceId().isBlank()
                                    && doc.evidenceId().equals(otherDoc.evidenceId()))
                                throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                            if (doc.fileSha256() != null && !doc.fileSha256().isBlank()
                                    && otherDoc.fileSha256() != null
                                    && doc.fileSha256().equalsIgnoreCase(otherDoc.fileSha256()))
                                throw new BusinessException(CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                        }
                    }
                }
            }
        }

        private String paymentProviderClaimKey(PaymentOrder payment) {
            if (payment.providerTradeNo() == null || payment.providerTradeNo().isBlank()) {
                return null;
            }
            return MyBatisPaymentOrderRelationalRepository.computeProviderClaimKey(
                    payment.channelEnum(), payment.payeeRef(), payment.providerTradeNo());
        }

        private String refundProviderClaimKey(RefundOrder refund) {
            if (refund.providerRefundNo() == null || refund.providerRefundNo().isBlank()) {
                return null;
            }
            PaymentOrder payment = find(PaymentOrder.class, refund.paymentId()).orElse(null);
            String effectiveChannel = !refund.settlementChannel().isBlank()
                    ? refund.settlementChannel().strip().toUpperCase(Locale.ROOT)
                    : (payment != null ? payment.channel() : "DEFAULT");
            if (payment != null && payment.payeeRef() != null && !payment.payeeRef().isBlank()) {
                return MyBatisRefundOrderRelationalRepository.computeProviderClaimKey(
                        effectiveChannel, payment.payeeRef(), refund.providerRefundNo());
            }
            boolean caseSensitive = PaymentChannel.tryParse(effectiveChannel)
                    .map(PaymentChannel::isCaseSensitiveTradeNo)
                    .orElse(false);
            String refPart = caseSensitive
                    ? refund.providerRefundNo().strip()
                    : refund.providerRefundNo().strip().toUpperCase(Locale.ROOT);
            return Crypto.sha256(effectiveChannel + "::" + refPart);
        }

        @Override
        public Optional<String> findUserIdByLogin(String normalizedLogin) {
            if (normalizedLogin == null || normalizedLogin.isBlank()) {
                return Optional.empty();
            }
            String target = normalizedLogin.strip().toLowerCase(Locale.ROOT);
            return allOf(UserAccount.class).stream()
                    .filter(u -> u.login().strip().toLowerCase(Locale.ROOT).equals(target))
                    .map(UserAccount::id)
                    .findFirst();
        }

        @Override
        public Optional<String> findUserIdByOpenId(String openId) {
            if (openId == null || openId.isBlank()) {
                return Optional.empty();
            }
            String target = openId.strip();
            return allOf(UserAccount.class).stream()
                    .filter(u -> u.openId() != null && target.equals(u.openId().strip()))
                    .map(UserAccount::id)
                    .findFirst();
        }

        @Override
        public Optional<String> findUserIdByPhone(String phone) {
            if (phone == null || phone.isBlank()) {
                return Optional.empty();
            }
            String target = phone.strip().replace("-", "").replace(" ", "").toLowerCase(Locale.ROOT);
            return allOf(UserAccount.class).stream()
                    .filter(u -> u.phone() != null && !u.phone().isBlank()
                            && target.equals(
                                    u.phone().strip().replace("-", "").replace(" ", "").toLowerCase(Locale.ROOT)))
                    .map(UserAccount::id)
                    .findFirst();
        }

        @Override
        public Optional<String> findPaymentOrderIdByWxOutTradeNo(String outTradeNo) {
            if (outTradeNo == null || outTradeNo.isBlank()) {
                return Optional.empty();
            }
            String target = outTradeNo.strip();
            return allOf(PaymentOrder.class).stream()
                    .filter(PaymentOrder::isWechat)
                    .filter(p -> Crypto.sha256(p.id()).substring(0, 32).equals(target))
                    .map(PaymentOrder::id)
                    .findFirst();
        }

        @Override
        public Optional<String> findPaymentOrderIdByProviderClaimKey(String providerClaimKey) {
            if (providerClaimKey == null || providerClaimKey.isBlank()) {
                return Optional.empty();
            }
            String target = providerClaimKey.strip();
            return allOf(PaymentOrder.class).stream()
                    .filter(p -> target.equals(paymentProviderClaimKey(p)))
                    .map(PaymentOrder::id)
                    .findFirst();
        }

        @Override
        public Optional<String> findRefundOrderIdByWxOutRefundNo(String outRefundNo) {
            if (outRefundNo == null || outRefundNo.isBlank()) {
                return Optional.empty();
            }
            String target = outRefundNo.strip();
            return allOf(RefundOrder.class).stream()
                    .filter(r -> Crypto.sha256(r.id()).substring(0, 32).equals(target))
                    .map(RefundOrder::id)
                    .findFirst();
        }

        @Override
        public Optional<String> findRefundOrderIdByProviderClaimKey(String providerClaimKey) {
            if (providerClaimKey == null || providerClaimKey.isBlank()) {
                return Optional.empty();
            }
            String target = providerClaimKey.strip();
            return allOf(RefundOrder.class).stream()
                    .filter(r -> target.equals(refundProviderClaimKey(r)))
                    .map(RefundOrder::id)
                    .findFirst();
        }

        @Override
        public Optional<String> findDispatchIdByOrderAndSupplier(String orderId, String supplierId) {
            if (orderId == null || orderId.isBlank() || supplierId == null || supplierId.isBlank()) {
                return Optional.empty();
            }
            String normOrder = orderId.strip();
            String normSupplier = supplierId.strip();
            return allOf(FulfillmentDispatch.class).stream()
                    .filter(d -> normOrder.equals(d.orderId()) && normSupplier.equals(d.supplierId()))
                    .map(FulfillmentDispatch::id)
                    .findFirst();
        }

        @Override
        public Optional<String> findInvoiceRequestIdByDocumentNo(String documentNo) {
            if (documentNo == null || documentNo.isBlank()) {
                return Optional.empty();
            }
            String target = documentNo.strip();
            return allOf(InvoiceRequest.class).stream()
                    .filter(req -> req.history().stream().anyMatch(doc -> target.equals(doc.number())))
                    .map(InvoiceRequest::id)
                    .findFirst();
        }

        @Override
        public Optional<String> findInvoiceRequestIdByDocumentEvidence(String evidenceId, String fileSha256) {
            String normEv = (evidenceId == null || evidenceId.isBlank()) ? null : evidenceId.strip();
            String normSha = (fileSha256 == null || fileSha256.isBlank())
                    ? null
                    : fileSha256.strip().toLowerCase(Locale.ROOT);
            for (InvoiceRequest req : allOf(InvoiceRequest.class)) {
                for (TaxInvoiceDocument doc : req.history()) {
                    if (normEv != null && normEv.equals(doc.evidenceId())) {
                        return Optional.of(req.id());
                    }
                    if (normSha != null && doc.fileSha256() != null
                            && normSha.equals(doc.fileSha256().strip().toLowerCase(Locale.ROOT))) {
                        return Optional.of(req.id());
                    }
                }
            }
            return Optional.empty();
        }

        @Override
        public Optional<Shipment> findReadyPickupByCodeHash(String merchantId, String pickupCodeHash) {
            if (merchantId == null || merchantId.isBlank() || pickupCodeHash == null || pickupCodeHash.isBlank()) {
                return Optional.empty();
            }
            String normMerchant = merchantId.strip();
            String normHash = pickupCodeHash.strip();
            return allOf(Shipment.class).stream()
                    .filter(s -> normMerchant.equals(s.merchantId())
                            && "READY".equals(s.state())
                            && normHash.equals(s.pickupHash()))
                    .findFirst();
        }

        @Override
        public Optional<TradeDashboardSummary> summarizeTradeDashboard(
                String merchantId,
                Instant windowStart,
                Instant windowEnd,
                boolean includeOrders,
                boolean includePendingShipments,
                boolean includeFinance) {
            Objects.requireNonNull(windowStart, "windowStart");
            Objects.requireNonNull(windowEnd, "windowEnd");
            List<TradeOrder> scopedOrders = allOf(TradeOrder.class).stream()
                    .filter(o -> merchantId == null || merchantId.equals(o.merchantId()))
                    .toList();

            long ordersCreated = 0L;
            var ordersByState = new TreeMap<String, Long>();
            if (includeOrders) {
                for (TradeOrder order : scopedOrders) {
                    if (inWindow(order.createdAt(), windowStart, windowEnd)) {
                        ordersCreated++;
                    }
                    ordersByState.merge(order.state(), 1L, Long::sum);
                }
            }

            long pendingShipments = 0L;
            if (includePendingShipments) {
                pendingShipments = scopedOrders.stream()
                        .filter(order -> order.stateEnum().isActive()
                                && order.refundBudget().held() == 0L
                                && order.lines().stream()
                                        .anyMatch(line -> line.fulfillmentMode() == FulfillmentMode.COMPANY_WAREHOUSE
                                                && order.shippableQuantity(line.lineId()) > 0))
                        .count();
            }

            long paidOrders = 0L;
            long paidGmvCents = 0L;
            long confirmedPaymentCents = 0L;
            var paidByDay = new TreeMap<String, DailyPaidTotal>();
            long refundedCents = 0L;
            long netPaidCents = 0L;
            if (includeFinance) {
                var acceptedPaidOrders = new HashMap<String, TradeOrder>();
                for (TradeOrder order : scopedOrders) {
                    if (order.isPaid()) {
                        acceptedPaidOrders.put(order.id(), order);
                    }
                }
                for (PaymentOrder payment : allOf(PaymentOrder.class)) {
                    if (merchantId != null && !merchantId.equals(payment.merchantId())) {
                        continue;
                    }
                    if (!PaymentOrderState.SUCCEEDED.name().equals(payment.state())) {
                        continue;
                    }
                    if (!inWindow(payment.paidAt(), windowStart, windowEnd)) {
                        continue;
                    }
                    confirmedPaymentCents = Math.addExact(confirmedPaymentCents, payment.amountCents());
                    TradeOrder order = acceptedPaidOrders.get(payment.orderId());
                    if (order == null || !order.merchantId().equals(payment.merchantId())) {
                        continue;
                    }
                    paidOrders++;
                    paidGmvCents = Math.addExact(paidGmvCents, payment.amountCents());
                    String day = payment.paidAt().atZone(REPORT_ZONE).toLocalDate().toString();
                    paidByDay.merge(
                            day,
                            new DailyPaidTotal(1L, payment.amountCents()),
                            (first, second) -> new DailyPaidTotal(
                                    Math.addExact(first.paidOrders(), second.paidOrders()),
                                    Math.addExact(first.paidGmvCents(), second.paidGmvCents())));
                }
                long acceptedRefundedCents = 0L;
                for (RefundOrder refund : allOf(RefundOrder.class)) {
                    if (merchantId != null && !merchantId.equals(refund.merchantId())) {
                        continue;
                    }
                    if (!refund.isSucceeded()) {
                        continue;
                    }
                    Instant effectiveTime = refund.providerRefundedAt() != null
                            ? refund.providerRefundedAt()
                            : refund.confirmedAt();
                    if (!inWindow(effectiveTime, windowStart, windowEnd)) {
                        continue;
                    }
                    refundedCents = Math.addExact(refundedCents, refund.amountCents());
                    TradeOrder order = acceptedPaidOrders.get(refund.orderId());
                    if (order != null && order.merchantId().equals(refund.merchantId())) {
                        acceptedRefundedCents = Math.addExact(acceptedRefundedCents, refund.amountCents());
                    }
                }
                netPaidCents = Math.subtractExact(paidGmvCents, acceptedRefundedCents);
            }

            return Optional.of(new TradeDashboardSummary(
                    ordersCreated,
                    Map.copyOf(ordersByState),
                    pendingShipments,
                    paidOrders,
                    paidGmvCents,
                    confirmedPaymentCents,
                    Map.copyOf(paidByDay),
                    refundedCents,
                    netPaidCents));
        }

        @Override
        public Optional<CatalogDashboardSummary> summarizeCatalogDashboard(String merchantId, Instant activeAt) {
            Objects.requireNonNull(activeAt, "activeAt");
            long pendingClearance = 0L;
            long publishedClearance = 0L;
            long suspendedClearance = 0L;
            var publishedClearanceByCategory = new java.util.TreeMap<String, Long>();
            for (ClearanceLot lot : allOf(ClearanceLot.class)) {
                if (merchantId != null && !merchantId.equals(lot.merchantId())) {
                    continue;
                }
                if (lot.reviewState() == ListingState.PENDING_REVIEW && !lot.isExpired(activeAt)) {
                    pendingClearance++;
                } else if (lot.reviewState() == ListingState.PUBLISHED && !lot.isExpired(activeAt)) {
                    publishedClearance++;
                    if (merchantId == null && lot.category() != null && !lot.category().isBlank()) {
                        publishedClearanceByCategory.merge(lot.category(), 1L, Math::addExact);
                    }
                } else if (lot.reviewState() == ListingState.SUSPENDED) {
                    suspendedClearance++;
                }
            }
            long pendingWholesale = 0L;
            long publishedWholesale = 0L;
            long suspendedWholesale = 0L;
            var publishedWholesaleByCategory = new java.util.TreeMap<String, Long>();
            for (WholesaleOffer offer : allOf(WholesaleOffer.class)) {
                if (merchantId != null && !merchantId.equals(offer.merchantId())) {
                    continue;
                }
                if (offer.reviewState() == ListingState.PENDING_REVIEW) {
                    pendingWholesale++;
                } else if (offer.reviewState() == ListingState.PUBLISHED) {
                    publishedWholesale++;
                    if (merchantId == null && offer.category() != null && !offer.category().isBlank()) {
                        publishedWholesaleByCategory.merge(offer.category(), 1L, Math::addExact);
                    }
                } else if (offer.reviewState() == ListingState.SUSPENDED) {
                    suspendedWholesale++;
                }
            }
            Long lowStockWholesale = merchantId == null
                    ? null
                    : countMerchantWholesaleLowStockItems(merchantId);
            Long lowStockClearance = merchantId == null
                    ? null
                    : countMerchantClearanceLowStockItems(merchantId, activeAt);
            return Optional.of(new CatalogDashboardSummary(
                    pendingClearance,
                    publishedClearance,
                    suspendedClearance,
                    pendingWholesale,
                    publishedWholesale,
                    suspendedWholesale,
                    lowStockWholesale,
                    lowStockClearance,
                    publishedClearanceByCategory,
                    publishedWholesaleByCategory));
        }

        private long countMerchantWholesaleLowStockItems(String merchantId) {
            return allOf(WholesaleOffer.class).stream()
                    .filter(offer -> merchantId.equals(offer.merchantId()) && offer.isPublished())
                    .filter(offer -> {
                        InventoryItem stock = find(InventoryItem.class, offer.stockId()).orElse(null);
                        if (stock == null) {
                            return false;
                        }
                        int available = stock.available();
                        return available <= 5 || available <= offer.minOrderQty();
                    })
                    .count();
        }

        private long countMerchantClearanceLowStockItems(String merchantId, Instant activeAt) {
            return allOf(ClearanceLot.class).stream()
                    .filter(lot -> merchantId.equals(lot.merchantId())
                            && lot.isPublished()
                            && !lot.isTakeAll()
                            && !lot.isExpired(activeAt))
                    .filter(lot -> {
                        InventoryItem stock = find(InventoryItem.class, lot.stockId()).orElse(null);
                        return stock != null && stock.available() <= 5;
                    })
                    .count();
        }

        @Override
        public Optional<Long> countActionablePendingQuotes(String merchantId, Instant activeAt) {
            Objects.requireNonNull(activeAt, "activeAt");
            if (merchantId == null || merchantId.isBlank()) {
                return Optional.empty();
            }
            long count = allOf(Quotation.class).stream()
                    .filter(q -> merchantId.equals(q.merchantId())
                            && QuotationState.REQUESTED.name().equals(q.state()))
                    .filter(quote -> {
                        ClearanceLot lot = find(ClearanceLot.class, quote.lotId()).orElse(null);
                        InventoryItem stock = lot != null
                                ? find(InventoryItem.class, lot.stockId()).orElse(null)
                                : null;
                        int availableStock = stock != null ? stock.available() : 0;
                        return quote.validity(
                                lot != null,
                                lot != null ? lot.version() : -1L,
                                lot != null ? lot.expiresAt() : null,
                                lot != null && lot.isPublished(),
                                availableStock,
                                activeAt).actionable();
                    })
                    .count();
            return Optional.of(count);
        }

        private static final Set<String> BUYER_INACTIVE_AFTERSALES_STATES = Set.of(
                "REFUNDED", "CLOSED", "WITHDRAWN");

        @Override
        public Optional<BuyerDashboardSummary> summarizeBuyerDashboard(
                String buyerId, Instant windowStart, Instant activeAt) {
            Objects.requireNonNull(windowStart, "windowStart");
            Objects.requireNonNull(activeAt, "activeAt");
            if (buyerId == null || buyerId.isBlank()) {
                return Optional.empty();
            }
            long ordersCreated = 0L;
            var ordersByState = new TreeMap<String, Long>();
            for (TradeOrder order : allOf(TradeOrder.class)) {
                if (buyerId.equals(order.ownerId()) && inWindow(order.createdAt(), windowStart, activeAt)) {
                    ordersCreated++;
                    ordersByState.merge(order.state(), 1L, Long::sum);
                }
            }
            long pendingQuotes = allOf(Quotation.class).stream()
                    .filter(q -> buyerId.equals(q.ownerId())
                            && (QuotationState.REQUESTED.name().equals(q.state())
                                    || QuotationState.ISSUED.name().equals(q.state())
                                    || QuotationState.ACCEPTED.name().equals(q.state())))
                    .filter(quote -> {
                        ClearanceLot lot = find(ClearanceLot.class, quote.lotId()).orElse(null);
                        InventoryItem stock = lot != null
                                ? find(InventoryItem.class, lot.stockId()).orElse(null)
                                : null;
                        int availableStock = stock != null ? stock.available() : 0;
                        return quote.validity(
                                lot != null,
                                lot != null ? lot.version() : -1L,
                                lot != null ? lot.expiresAt() : null,
                                lot != null && lot.isPublished(),
                                availableStock,
                                activeAt).actionable();
                    })
                    .count();
            long pendingAppointments = allOf(Appointment.class).stream()
                    .filter(a -> buyerId.equals(a.ownerId())
                            && (AppointmentState.REQUESTED.name().equals(a.state())
                                    || AppointmentState.ACCEPTED.name().equals(a.state()))
                            && a.requestedAt() != null
                            && a.requestedAt().isAfter(activeAt))
                    .filter(a -> {
                        ClearanceLot lot = find(ClearanceLot.class, a.lotId()).orElse(null);
                        if (lot == null || !lot.isPublished() || lot.isExpired(activeAt)) {
                            return false;
                        }
                        InventoryItem stock = find(InventoryItem.class, lot.stockId()).orElse(null);
                        return stock != null && stock.available() > 0;
                    })
                    .count();
            long pendingAfterSales = allOf(AfterSalesCase.class).stream()
                    .filter(c -> buyerId.equals(c.ownerId())
                            && !BUYER_INACTIVE_AFTERSALES_STATES.contains(c.state()))
                    .count();
            long pendingPay = Math.addExact(
                    Math.addExact(
                            ordersByState.getOrDefault("PENDING_PAYMENT", 0L),
                            ordersByState.getOrDefault("AWAITING_FREIGHT_CONFIRM", 0L)),
                    ordersByState.getOrDefault("AWAITING_FREIGHT_QUOTE", 0L));
            long pendingReceive = allOf(TradeOrder.class).stream()
                    .filter(o -> buyerId.equals(o.ownerId()) && "ACTIVE".equals(o.state())
                            && "PAID".equals(o.paymentState())
                            && o.delivery().method().name().equals("SHIP")
                            && hasInTransitUnreceivedLine(o))
                    .count();
            long pendingPickup = allOf(TradeOrder.class).stream()
                    .filter(o -> buyerId.equals(o.ownerId()) && "ACTIVE".equals(o.state())
                            && "PAID".equals(o.paymentState())
                            && o.delivery().method().name().equals("PICKUP")
                            && hasInTransitUnreceivedLine(o))
                    .count();
            long invoiceCount = allOf(InvoiceRequest.class).stream()
                    .filter(inv -> buyerId.equals(inv.ownerId()) && !"REJECTED".equals(inv.state()))
                    .count();
            return Optional.of(new BuyerDashboardSummary(
                    ordersCreated,
                    Map.copyOf(ordersByState),
                    pendingQuotes,
                    pendingAppointments,
                    pendingAfterSales,
                    pendingPay,
                    pendingReceive,
                    pendingPickup,
                    invoiceCount));
        }

        private static boolean hasInTransitUnreceivedLine(TradeOrder order) {
            return order.lines().stream().anyMatch(line -> {
                String lineId = line.lineId();
                int shipped = order.shipped().getOrDefault(lineId, 0);
                int received = order.received().getOrDefault(lineId, 0);
                int inTransitRefunded = order.refundBudget().inTransitRefundedQty().getOrDefault(lineId, 0);
                return shipped > received + inTransitRefunded;
            });
        }

        @Override
        public List<Shipment> findShipmentsByOrderIds(String ownerId, Collection<String> orderIds) {
            if (ownerId == null || orderIds == null || orderIds.isEmpty()) {
                return List.of();
            }
            var set = Set.copyOf(orderIds);
            return allOf(Shipment.class).stream()
                    .filter(s -> ownerId.equals(s.ownerId()) && set.contains(s.orderId()))
                    .sorted(Comparator.comparing(Shipment::shippedAt, Comparator.nullsLast(Comparator.reverseOrder()))
                            .thenComparing(Shipment::id, Comparator.reverseOrder()))
                    .toList();
        }

        @Override
        public List<com.yifulu.market.domain.payment.model.aggregate.PaymentOrder> findPaymentOrdersByOrderIds(
                String ownerId, Collection<String> orderIds) {
            if (ownerId == null || orderIds == null || orderIds.isEmpty()) {
                return List.of();
            }
            var set = Set.copyOf(orderIds);
            return allOf(com.yifulu.market.domain.payment.model.aggregate.PaymentOrder.class).stream()
                    .filter(p -> ownerId.equals(p.ownerId()) && set.contains(p.orderId()))
                    .sorted(Comparator.comparing(com.yifulu.market.domain.payment.model.aggregate.PaymentOrder::id)
                            .reversed())
                    .toList();
        }

        @Override
        public List<com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher> findPaymentVouchersByPaymentIds(
                String ownerId, Collection<String> paymentIds) {
            if (ownerId == null || paymentIds == null || paymentIds.isEmpty()) {
                return List.of();
            }
            var set = Set.copyOf(paymentIds);
            return allOf(com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher.class).stream()
                    .filter(v -> ownerId.equals(v.ownerId()) && set.contains(v.paymentId()))
                    .sorted(Comparator.comparing(
                            com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher::submittedAt).reversed()
                            .thenComparing(com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher::id,
                                    Comparator.reverseOrder()))
                    .toList();
        }

        @Override
        public List<InvoiceRequest> findInvoiceRequestsByOrderIds(String ownerId, Collection<String> orderIds) {
            if (ownerId == null || orderIds == null || orderIds.isEmpty()) {
                return List.of();
            }
            var set = Set.copyOf(orderIds);
            return allOf(InvoiceRequest.class).stream()
                    .filter(inv -> ownerId.equals(inv.ownerId()) && set.contains(inv.orderId()))
                    .toList();
        }

        @Override
        public Optional<Long> countActionablePendingAppointments(String merchantId, Instant activeAt) {
            Objects.requireNonNull(activeAt, "activeAt");
            if (merchantId == null || merchantId.isBlank()) {
                return Optional.empty();
            }
            long count = allOf(Appointment.class).stream()
                    .filter(a -> merchantId.equals(a.merchantId())
                            && AppointmentState.REQUESTED.name().equals(a.state()))
                    .filter(appointment -> {
                        ClearanceLot lot = find(ClearanceLot.class, appointment.lotId()).orElse(null);
                        InventoryItem stock = lot != null
                                ? find(InventoryItem.class, lot.stockId()).orElse(null)
                                : null;
                        int availableStock = stock != null ? stock.available() : 0;
                        return appointment.validity(
                                lot != null,
                                lot != null ? lot.expiresAt() : null,
                                lot != null && lot.isPublished(),
                                availableStock,
                                activeAt).actionable();
                    })
                    .count();
            return Optional.of(count);
        }

        @Override
        public Optional<PlatformInvoiceQueueSummary> summarizePlatformInvoiceQueues() {
            long pendingInvoices = 0L;
            long pendingRedFlushVerifications = 0L;
            for (InvoiceRequest invoice : allOf(InvoiceRequest.class)) {
                if (invoice.isMerchantDirect()) {
                    continue;
                }
                InvoiceRequestState state = invoice.stateEnum();
                if (state == InvoiceRequestState.REQUESTED || state == InvoiceRequestState.RED_FLUSH_REQUIRED) {
                    pendingInvoices++;
                } else if (state == InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION) {
                    pendingInvoices++;
                    pendingRedFlushVerifications++;
                } else if (state == InvoiceRequestState.RED_FLUSHED && invoice.requiresRedAmountVerification()) {
                    pendingInvoices++;
                    pendingRedFlushVerifications++;
                }
            }
            return Optional.of(new PlatformInvoiceQueueSummary(pendingInvoices, pendingRedFlushVerifications));
        }

        @Override
        public Optional<Long> countUnresolvedReconciliationMismatches() {
            record ScopeKey(
                    String merchant,
                    Instant start,
                    Instant end,
                    String channel,
                    String payee,
                    String legacySource) {}
            var openByScope = new HashMap<ScopeKey, Instant>();
            var allReports = allOf(Reconciliation.class);
            for (Reconciliation report : allReports) {
                if (report.statusEnum() == ReconciliationStatus.MISMATCH_DETECTED && report.createdAt() != null) {
                    String legacy = report.periodStart() == null ? report.sourceReference() : null;
                    if (report.periodStart() == null && (legacy == null || legacy.isBlank())) {
                        legacy = report.id();
                    }
                    var key = new ScopeKey(
                            report.merchantId(), report.periodStart(), report.periodEnd(),
                            report.channel(), report.payeeRef(), legacy);
                    openByScope.merge(
                            key,
                            report.createdAt(),
                            (first, second) -> second.isAfter(first) ? second : first);
                }
            }
            for (Reconciliation report : allReports) {
                if (report.statusEnum() == ReconciliationStatus.MATCHED && report.createdAt() != null) {
                    String legacy = report.periodStart() == null ? report.sourceReference() : null;
                    if (report.periodStart() == null && (legacy == null || legacy.isBlank())) {
                        legacy = report.id();
                    }
                    var key = new ScopeKey(
                            report.merchantId(), report.periodStart(), report.periodEnd(),
                            report.channel(), report.payeeRef(), legacy);
                    Instant mismatchAt = openByScope.get(key);
                    if (mismatchAt != null && report.createdAt().isAfter(mismatchAt)) {
                        openByScope.remove(key);
                    }
                }
            }
            return Optional.of((long) openByScope.size());
        }

        private static boolean inWindow(Instant fact, Instant start, Instant end) {
            return fact != null && !fact.isBefore(start) && !fact.isAfter(end);
        }

        private static boolean afterDueCursor(Instant t, String id, Instant afterTime, String afterId) {
            return afterTime == null || t.isAfter(afterTime)
                    || (t.equals(afterTime) && id.compareTo(afterId == null ? "" : afterId) > 0);
        }

        @Override
        public List<String> findDueTradeOrderIds(
                String state, Instant now, Instant afterTime, String afterId, int limit) {
            Objects.requireNonNull(state, "state");
            Objects.requireNonNull(now, "now");
            return allOf(TradeOrder.class).stream()
                    .filter(o -> state.equals(o.state()) && o.expiresAt() != null && now.isAfter(o.expiresAt())
                            && afterDueCursor(o.expiresAt(), o.id(), afterTime, afterId))
                    .sorted(Comparator.comparing(TradeOrder::expiresAt).thenComparing(TradeOrder::id))
                    .limit(limit)
                    .map(TradeOrder::id)
                    .toList();
        }

        @Override
        public Optional<String> findOrderIdByOwnerAndPreviewId(String ownerId, String previewId) {
            if (ownerId == null || ownerId.isBlank() || previewId == null || previewId.isBlank()) {
                return Optional.empty();
            }
            return allOf(TradeOrder.class).stream()
                    .filter(o -> ownerId.equals(o.ownerId()) && previewId.equals(o.previewId()))
                    .map(TradeOrder::id)
                    .findFirst();
        }

        @Override
        public List<TradeOrder> findOrdersByReceiverPhone(String normalizedPhone, int limit) {
            if (normalizedPhone == null || normalizedPhone.isBlank()) {
                return List.of();
            }
            String target = normalizedPhone.strip();
            return allOf(TradeOrder.class).stream()
                    .filter(o -> o.delivery() != null && target.equals(o.delivery().phone()))
                    .sorted(Comparator.comparing(TradeOrder::createdAt).reversed().thenComparing(TradeOrder::id)
                            .reversed())
                    .limit(limit)
                    .toList();
        }

        @Override
        public boolean hasAnyOrderForListing(String listingId) {
            if (listingId == null || listingId.isBlank()) {
                return false;
            }
            return allOf(TradeOrder.class).stream()
                    .anyMatch(o -> o.lines().stream().anyMatch(l -> listingId.equals(l.listingId())));
        }

        @Override
        public List<String> findDueAfterSalesCaseIds(
                String state, Instant now, Instant afterTime, String afterId, int limit) {
            Objects.requireNonNull(state, "state");
            Objects.requireNonNull(now, "now");
            return allOf(AfterSalesCase.class).stream()
                    .filter(c -> state.equals(c.state())
                            && c.reviewDeadline() != null
                            && !now.isBefore(c.reviewDeadline())
                            && afterDueCursor(c.reviewDeadline(), c.id(), afterTime, afterId))
                    .sorted(Comparator.comparing(AfterSalesCase::reviewDeadline).thenComparing(AfterSalesCase::id))
                    .limit(limit)
                    .map(AfterSalesCase::id)
                    .toList();
        }

        @Override
        public List<String> findDueExpressAutoConfirmShipmentIds(
                String state, Instant shippedBefore, Instant afterTime, String afterId, int limit) {
            Objects.requireNonNull(state, "state");
            Objects.requireNonNull(shippedBefore, "shippedBefore");
            return allOf(Shipment.class).stream()
                    .filter(s -> state.equals(s.state())
                            && s.method() == DeliveryMethod.SHIP
                            && (s.shippedAt() == null || !s.shippedAt().isAfter(shippedBefore))
                            && afterDueCursor(s.shippedAt() == null ? Instant.EPOCH : s.shippedAt(),
                                    s.id(), afterTime, afterId))
                    .sorted(Comparator.comparing(
                            (Shipment s) -> s.shippedAt() == null ? Instant.EPOCH : s.shippedAt())
                            .thenComparing(Shipment::id))
                    .limit(limit)
                    .map(Shipment::id)
                    .toList();
        }

        @Override
        public List<String> findDueReadyPickupShipmentIds(Instant now, Instant afterTime, String afterId, int limit) {
            Objects.requireNonNull(now, "now");
            return allOf(Shipment.class).stream()
                    .filter(s -> "READY".equals(s.state())
                            && s.method() == DeliveryMethod.PICKUP
                            && s.pickupExpiresAt() != null
                            && !now.isBefore(s.pickupExpiresAt())
                            && afterDueCursor(s.pickupExpiresAt(), s.id(), afterTime, afterId))
                    .sorted(Comparator.comparing(Shipment::pickupExpiresAt).thenComparing(Shipment::id))
                    .limit(limit)
                    .map(Shipment::id)
                    .toList();
        }

        @Override
        public List<String> findDueWechatShippingSyncIds(
                String state, Instant now, Instant afterTime, String afterId, int limit) {
            Objects.requireNonNull(state, "state");
            Objects.requireNonNull(now, "now");
            return allOf(WechatShippingSync.class).stream()
                    .filter(s -> state.equals(s.state())
                            && s.nextAttemptAt() != null
                            && !s.nextAttemptAt().isAfter(now)
                            && afterDueCursor(s.nextAttemptAt(), s.id(), afterTime, afterId))
                    .sorted(Comparator.comparing(WechatShippingSync::nextAttemptAt)
                            .thenComparing(WechatShippingSync::id))
                    .limit(limit)
                    .map(WechatShippingSync::id)
                    .toList();
        }

        @Override
        public List<String> findPaymentOrderIdsByChannelAndState(
                String channel, String state, String afterId, int limit) {
            Objects.requireNonNull(channel, "channel");
            Objects.requireNonNull(state, "state");
            String cursor = afterId == null ? "" : afterId;
            return allOf(PaymentOrder.class).stream()
                    .filter(p -> channel.equals(p.channel())
                            && state.equals(p.state())
                            && p.id().compareTo(cursor) > 0)
                    .sorted(Comparator.comparing(PaymentOrder::id))
                    .limit(limit)
                    .map(PaymentOrder::id)
                    .toList();
        }

        @Override
        public List<String> findRefundOrderIdsByPaymentChannelAndState(
                String channel, String state, String afterId, int limit) {
            Objects.requireNonNull(channel, "channel");
            Objects.requireNonNull(state, "state");
            String cursor = afterId == null ? "" : afterId;
            return allOf(RefundOrder.class).stream()
                    .filter(r -> state.equals(r.state())
                            && r.id().compareTo(cursor) > 0
                            && find(PaymentOrder.class, r.paymentId())
                                    .map(p -> channel.equals(p.channel()))
                                    .orElse(false))
                    .sorted(Comparator.comparing(RefundOrder::id))
                    .limit(limit)
                    .map(RefundOrder::id)
                    .toList();
        }

        @Override
        public int countRefundOrdersByPaymentChannelAndState(String channel, String state) {
            Objects.requireNonNull(channel, "channel");
            Objects.requireNonNull(state, "state");
            return (int) allOf(RefundOrder.class).stream()
                    .filter(r -> state.equals(r.state())
                            && find(PaymentOrder.class, r.paymentId())
                                    .map(p -> channel.equals(p.channel()))
                                    .orElse(false))
                    .count();
        }

        @Override
        public int deleteCommandReceiptsCreatedBefore(Instant cutoff, int limit) {
            if (readOnly) {
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            }
            Objects.requireNonNull(cutoff, "cutoff");
            if (limit < 1 || limit > 10_000) {
                throw new IllegalArgumentException("limit must be in [1, 10000]");
            }
            Instant bound = truncMillis(cutoff);
            List<String> victims = allOf(CommandReceipt.class).stream()
                    .filter(r -> r.createdAt() != null && r.createdAt().isBefore(bound))
                    .sorted(Comparator.comparing(CommandReceipt::createdAt).thenComparing(CommandReceipt::id))
                    .limit(limit)
                    .map(CommandReceipt::id)
                    .toList();
            for (String id : victims) {
                String k = key(CommandReceipt.class, id);
                data.remove(k);
                updatedAt.remove(k);
            }
            return victims.size();
        }

        public Optional<String> claimOwner(String ns, String key) {
            return Optional.ofNullable(claims.get(ns + ":" + key));
        }

        public void claim(String ns, String key, String owner) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            String existing = claims.putIfAbsent(ns + ":" + key, owner);
            BusinessException.require(existing == null || existing.equals(owner),
                    CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        }

        public void releaseClaim(String ns, String key, String owner) {
            if (readOnly)
                throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
            claims.remove(ns + ":" + key, owner);
        }
    }

    /** 便于测试包装器在拦截 UnitOfWork 事务/读路径的同时透明转发 A1 基础设施 Store。 */
    public static class DelegatingUnitOfWork implements CatalogUnitOfWork, InfraStoreProvider {
        private final UnitOfWork delegate;

        public DelegatingUnitOfWork(UnitOfWork delegate) {
            this.delegate = Objects.requireNonNull(delegate, "delegate");
        }

        private InfraStoreProvider infraDelegate() {
            if (delegate instanceof InfraStoreProvider provider) {
                return provider;
            }
            throw new IllegalStateException("Delegate UnitOfWork does not implement InfraStoreProvider: "
                    + delegate.getClass().getName());
        }

        @Override
        public <T> T transact(Function<Repository, T> work) {
            return delegate.transact(work);
        }

        @Override
        public <T> T readOnly(Function<ReadRepository, T> work) {
            return delegate.readOnly(work);
        }

        @Override
        public <T> T readCatalog(Function<CatalogReadRepository, T> work) {
            if (delegate instanceof CatalogUnitOfWork catalog) {
                return catalog.readCatalog(work);
            }
            throw new UnsupportedOperationException("Delegate does not implement CatalogUnitOfWork");
        }

        @Override
        public boolean healthy() {
            return delegate.healthy();
        }

        @Override
        public String activeEncryptionKeyId() {
            return delegate.activeEncryptionKeyId();
        }

        @Override
        public PiiEncryptionStatus piiEncryptionStatus() {
            return delegate.piiEncryptionStatus();
        }

        @Override
        public int reencryptSensitiveAggregates(int batchLimit) {
            return delegate.reencryptSensitiveAggregates(batchLimit);
        }

        @Override
        public void close() {
            delegate.close();
        }

        @Override
        public AuditLogStore auditLogStore() {
            return infraDelegate().auditLogStore();
        }

        @Override
        public InboxStore inboxStore() {
            return infraDelegate().inboxStore();
        }

        @Override
        public EvidenceStore evidenceStore() {
            return infraDelegate().evidenceStore();
        }

        @Override
        public ReviewRecordStore reviewRecordStore() {
            return infraDelegate().reviewRecordStore();
        }

        @Override
        public UserSessionStore userSessionStore() {
            return infraDelegate().userSessionStore();
        }

        @Override
        public UserRoleStore userRoleStore() {
            return infraDelegate().userRoleStore();
        }

        @Override
        public BuyerAddressStore buyerAddressStore() {
            return infraDelegate().buyerAddressStore();
        }

        @Override
        public BuyerFavoriteStore buyerFavoriteStore() {
            return infraDelegate().buyerFavoriteStore();
        }
    }

    private final class InMemoryBuyerAddressStore implements BuyerAddressStore {
        @Override
        public List<BuyerAddress> listByOwner(String ownerId) {
            synchronized (MemoryUnitOfWork.this) {
                return buyerAddresses.values().stream()
                        .filter(a -> ownerId.equals(a.ownerId()))
                        .sorted(Comparator.comparing(BuyerAddress::isDefault).reversed()
                                .thenComparing(BuyerAddress::updatedAt, Comparator.reverseOrder())
                                .thenComparing(BuyerAddress::id, Comparator.reverseOrder()))
                        .toList();
            }
        }

        @Override
        public Optional<BuyerAddress> findByIdAndOwner(String id, String ownerId) {
            synchronized (MemoryUnitOfWork.this) {
                BuyerAddress found = buyerAddresses.get(id);
                return found != null && ownerId.equals(found.ownerId()) ? Optional.of(found) : Optional.empty();
            }
        }

        @Override
        public int countByOwner(String ownerId) {
            synchronized (MemoryUnitOfWork.this) {
                return (int) buyerAddresses.values().stream().filter(a -> ownerId.equals(a.ownerId())).count();
            }
        }

        @Override
        public void insert(BuyerAddress address) {
            synchronized (MemoryUnitOfWork.this) {
                buyerAddresses.put(address.id(), address);
            }
        }

        @Override
        public boolean updateOptimistic(BuyerAddress address, long expectedVersion) {
            synchronized (MemoryUnitOfWork.this) {
                BuyerAddress existing = buyerAddresses.get(address.id());
                if (existing == null || !existing.ownerId().equals(address.ownerId())
                        || existing.version() != expectedVersion) {
                    return false;
                }
                buyerAddresses.put(address.id(), address);
                return true;
            }
        }

        @Override
        public void clearDefaultByOwner(String ownerId, String excludeId) {
            synchronized (MemoryUnitOfWork.this) {
                buyerAddresses.replaceAll((k, v) -> {
                    if (ownerId.equals(v.ownerId()) && v.isDefault() && !k.equals(excludeId)) {
                        return new BuyerAddress(v.id(), v.version(), v.ownerId(), v.receiver(), v.phone(),
                                v.address(), false, v.createdAt(), v.updatedAt());
                    }
                    return v;
                });
            }
        }

        @Override
        public void markDefaultByIdAndOwner(String id, String ownerId, Instant updatedAt) {
            synchronized (MemoryUnitOfWork.this) {
                BuyerAddress v = buyerAddresses.get(id);
                if (v != null && ownerId.equals(v.ownerId())) {
                    buyerAddresses.put(id, new BuyerAddress(v.id(), v.version() + 1L, v.ownerId(), v.receiver(),
                            v.phone(), v.address(), true, v.createdAt(), updatedAt));
                }
            }
        }

        @Override
        public boolean deleteByIdAndOwner(String id, String ownerId) {
            synchronized (MemoryUnitOfWork.this) {
                BuyerAddress v = buyerAddresses.get(id);
                if (v != null && ownerId.equals(v.ownerId())) {
                    buyerAddresses.remove(id);
                    return true;
                }
                return false;
            }
        }

        @Override
        public int deleteAllByOwner(String ownerId) {
            synchronized (MemoryUnitOfWork.this) {
                int before = buyerAddresses.size();
                buyerAddresses.values().removeIf(a -> ownerId.equals(a.ownerId()));
                return before - buyerAddresses.size();
            }
        }
    }

    private final class InMemoryBuyerFavoriteStore implements BuyerFavoriteStore {
        private static String key(String ownerId, String listingId) {
            return ownerId + "::" + listingId;
        }

        @Override
        public List<BuyerFavorite> listByOwner(String ownerId) {
            synchronized (MemoryUnitOfWork.this) {
                return buyerFavorites.values().stream()
                        .filter(f -> ownerId.equals(f.ownerId()))
                        .sorted(Comparator.comparing(BuyerFavorite::createdAt, Comparator.reverseOrder())
                                .thenComparing(BuyerFavorite::listingId, Comparator.reverseOrder()))
                        .toList();
            }
        }

        @Override
        public boolean exists(String ownerId, String listingId) {
            synchronized (MemoryUnitOfWork.this) {
                return buyerFavorites.containsKey(key(ownerId, listingId));
            }
        }

        @Override
        public int countByOwner(String ownerId) {
            synchronized (MemoryUnitOfWork.this) {
                return (int) buyerFavorites.values().stream().filter(f -> ownerId.equals(f.ownerId())).count();
            }
        }

        @Override
        public void insertIgnore(BuyerFavorite favorite) {
            synchronized (MemoryUnitOfWork.this) {
                buyerFavorites.putIfAbsent(key(favorite.ownerId(), favorite.listingId()), favorite);
            }
        }

        @Override
        public boolean delete(String ownerId, String listingId) {
            synchronized (MemoryUnitOfWork.this) {
                return buyerFavorites.remove(key(ownerId, listingId)) != null;
            }
        }

        @Override
        public int deleteByListingIds(String ownerId, Collection<String> listingIds) {
            synchronized (MemoryUnitOfWork.this) {
                int removed = 0;
                for (String listingId : listingIds) {
                    if (buyerFavorites.remove(key(ownerId, listingId)) != null) {
                        removed++;
                    }
                }
                return removed;
            }
        }

        @Override
        public int deleteAllByOwner(String ownerId) {
            synchronized (MemoryUnitOfWork.this) {
                int before = buyerFavorites.size();
                buyerFavorites.values().removeIf(f -> ownerId.equals(f.ownerId()));
                return before - buyerFavorites.size();
            }
        }
    }
}
