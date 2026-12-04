package com.yifulu.market.cases;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.VerifyLegacyRestockUnit;
import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.VerifyLegacyFulfillment;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.ReadRepository;
import java.util.HashSet;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.inventory.model.valobj.LegacyOriginalUnitDisposition;
import com.yifulu.market.domain.inventory.model.valobj.LegacyUnitDisposition;
import com.yifulu.market.domain.inventory.model.valobj.StocktakeIdentities;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;

/** 库存调整。 */
public final class InventoryCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public InventoryCases(CaseSupport support) {
        this(support, support, support, support);
    }

    public InventoryCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public InventoryItem verifyLegacyRestockUnit(Actor operator, String key, VerifyLegacyRestockUnit command) {
        return commandKernel.write(operator, CommandId.INVENTORY_VERIFY_LEGACY_RESTOCK_UNIT, key, command,
                InventoryItem.class, tx -> {
                    authorization.platform(tx, operator, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
                    var source = tx.get(AfterSalesCase.class, command.afterSalesId());
                    require(!source.ownerId().equals(operator.userId())
                            && !authorization.isMerchantMember(tx, operator, source.merchantId()),
                            CommonErrorCode.SELF_ARBITRATION_FORBIDDEN);
                }, tx -> {
                    // 1. 校验历史返仓售后来源、清仓订单行、返仓件号与冻结额度
                    AfterSalesCase source = tx.get(AfterSalesCase.class, command.afterSalesId());
                    require(source.legacyRestockSource() && source.stateEnum() == AfterSalesState.REFUNDED,
                            InventoryErrorCode.NOT_LEGACY_RESTOCK_SOURCE);
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, source.orderId());
                    var line = order.line(command.lineId());
                    require(order.sceneEnum() == MarketScene.CLEARANCE && order.merchantId().equals(source.merchantId())
                            && order.ownerId().equals(source.ownerId()),
                            InventoryErrorCode.INVALID_LEGACY_RESTOCK_SOURCE);
                    int unit = command.unitNumber();
                    require(unit > 0 && unit <= source.allocation().quantities().getOrDefault(line.lineId(), 0)
                            && unit <= line.quantity(), PaymentErrorCode.INVALID_REFUNDED_UNIT);
                    InventoryItem inventoryItem = tx.getForUpdate(InventoryItem.class, line.stockId());
                    require(source.merchantId().equals(inventoryItem.merchantId()),
                            InventoryErrorCode.INVALID_LEGACY_RESTOCK_SOURCE);
                    require(!inventoryItem.replenishable() && inventoryItem.frozenLegacyRestockQuota() > 0,
                            InventoryErrorCode.NO_FROZEN_CLEARANCE_ALLOWANCE);
                    // 2. 校验实拍质检凭证并登记来源/实物唯一索赔，按需触发挂牌下架复审
                    Evidence proof = tx.get(Evidence.class, command.physicalEvidenceId());
                    require(operator.userId().equals(proof.ownerId())
                            && proof.purposeEnum() == EvidencePurpose.AFTERSALES,
                            InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
                    String tag = Checks.text(command.physicalUnitRef(), "PHYSICAL_UNIT_REF", 100).strip()
                            .toUpperCase(Locale.ROOT);
                    String reason = Checks.text(command.reason(), "RESTOCK_REVIEW_REASON", 500);
                    LegacyStockReview.requireSaleAllowed(tx, inventoryItem);
                    UnitIdentity identity = unitIdentity(
                            inventoryItem.merchantId(), source.id(), line.lineId(), unit, tag);
                    InventoryItem verifiedItem = inventoryItem.verifyLegacyRestockUnit(identity.pair());
                    String verificationId = runtime.id("unit");
                    tx.claim("legacyRestockSourceUnit", identity.source(), verificationId);
                    tx.claim("legacyRestockPhysicalUnit", identity.physical(), verificationId);
                    tx.save(verifiedItem, inventoryItem.version());
                    // Historical allocations had no per-unit delivery attribution on mixed lines.
                    if (source.typeEnum().isReturnRefund() || order.received().getOrDefault(line.lineId(), 0) > 0) {
                        Listing listing = tx.getForUpdate(Listing.class, line.listingId());
                        require(listing.sceneEnum() == order.sceneEnum() && listing.stockId().equals(inventoryItem.id())
                                && listing.merchantId().equals(inventoryItem.merchantId()),
                                InventoryErrorCode.INVALID_LEGACY_RESTOCK_SOURCE);
                        if (!listing.isSuspended())
                            restartConditionReview(tx, operator, inventoryItem);
                    }
                    eventJournal.recordReview(tx, operator, inventoryItem.merchantId(), "InventoryItem",
                            inventoryItem.id(),
                            verifiedItem.version(),
                            "LEGACY_RESTOCK_UNIT_VERIFIED", reason,
                            Map.of("orderId", order.id(), "afterSalesId", source.id(),
                                    "lineId", line.lineId(), "unitNumber", unit, "physicalUnitRef", tag,
                                    "physicalEvidenceId", proof.id(), "originalEvidenceIds", source.evidenceIds()));
                    eventJournal.emit(tx, operator, OutboxEventType.LEGACY_RESTOCK_UNIT_VERIFIED, verifiedItem);
                    return verifiedItem;
                });
    }

    private void restartConditionReview(Repository tx, Actor operator, InventoryItem stock) {
        Listing listing = tx.getForUpdate(Listing.class, stock.id());
        ClearanceLot lot = tx.getForUpdate(ClearanceLot.class, stock.id());
        require(listing.stockId().equals(stock.id()) && listing.targetId().equals(lot.id())
                && listing.merchantId().equals(stock.merchantId()), InventoryErrorCode.INVALID_LEGACY_RESTOCK_SOURCE);
        ClearanceLot revised = lot.forConditionReview();
        tx.save(revised, lot.version());
        Listing suspended = new Listing(listing.id(), listing.version() + 1, listing.merchantId(), listing.scene(),
                listing.targetId(), revised.version(), ListingState.SUSPENDED.name(), "找回清仓实物，须重新核验成色后送审",
                listing.publishedAt(), listing.stockId());
        tx.save(suspended, listing.version());
        eventJournal.emit(tx, operator, OutboxEventType.LISTING_SUSPENDED, suspended);
    }

    private record UnitIdentity(String source, String physical, String pair) {}

    private record VerifiedManifestUnit(
            RecordLegacyStocktake.Unit unit,
            AfterSalesCase source,
            TradeOrder order,
            OrderLine line,
            UnitIdentity identity,
            boolean freshCredit) {}

    private record ResaleLinkage(Optional<String> sourceOwner, boolean laterBooking) {}

    private static final class ManifestInspection {
        private final InventoryItem.CountedUnits priorUnits;
        private final StocktakeIdentities ledger;
        private final Set<String> newReturns = new HashSet<>();
        private final Set<String> verifiedReturns = new HashSet<>();
        private final Set<String> seenSources = new HashSet<>();
        private final Set<String> seenTags = new HashSet<>();
        private final Set<String> booked = new HashSet<>();
        private final Set<String> historicalIntakes = new HashSet<>();
        private final Set<String> fresh = new HashSet<>();
        private final Map<String, String> inspectedReturns = new TreeMap<>();
        private int ambiguousReturns;

        private ManifestInspection(InventoryItem.LegacyStocktake prior) {
            this.priorUnits = prior == null ? null : prior.units();
            this.ledger = priorUnits == null ? null : priorUnits.identities();
        }

        private boolean isOutstanding(String pair) {
            return priorUnits != null && priorUnits.verified().contains(pair);
        }

        private boolean isIntakeRecorded(String pair) {
            return ledger != null && ledger.bookedReturns().contains(pair);
        }

        private LegacyStockReview.Manifest toManifest(Set<String> originals) {
            return new LegacyStockReview.Manifest(newReturns, verifiedReturns, fresh, booked, historicalIntakes,
                    originals, ambiguousReturns, inspectedReturns);
        }
    }

    private UnitIdentity unitIdentity(String merchant, String source, String line, int unit, String tag) {
        String sourceKey = runtime.security().hash(runtime.codec().encode(List.of(source, line, unit)));
        String physicalKey = runtime.security().hash(runtime.codec().encode(List.of(merchant, tag)));
        return new UnitIdentity(sourceKey, physicalKey, runtime.security().hash(sourceKey + ":" + physicalKey));
    }

    private LegacyStockReview.Manifest inspectManifest(
            Repository tx, InventoryItem stock, RecordLegacyStocktake command) {
        require(command.units().size() <= command.countedOnHand(), InventoryErrorCode.INVALID_STOCK_COUNT);
        ManifestInspection state = new ManifestInspection(stock.legacyStocktake());
        for (RecordLegacyStocktake.Unit unit : command.units()) {
            VerifiedManifestUnit verified = verifyManifestUnitSource(tx, stock, unit, state);
            ResaleLinkage linkage = resolveResaleLinkage(tx, stock, verified, state);
            recordManifestUnitDisposition(tx, verified, linkage, state);
        }
        Set<String> originals = inspectOriginals(tx, stock, command, state.seenTags);
        require((long) originals.size() + command.units().size() <= command.countedOnHand(),
                InventoryErrorCode.INVALID_STOCK_COUNT);
        return state.toManifest(originals);
    }

    private VerifiedManifestUnit verifyManifestUnitSource(
            Repository tx, InventoryItem stock, RecordLegacyStocktake.Unit unit, ManifestInspection state) {
        // 1. 核验单件售后退款来源、所属清仓订单行与已成功退款单
        AfterSalesCase source = tx.get(AfterSalesCase.class, unit.afterSalesId());
        LegacyUnitDisposition disposition = LegacyUnitDisposition.tryParse(unit.disposition()).orElse(null);
        boolean freshCredit = disposition == LegacyUnitDisposition.REFUND_CREDIT;
        require((source.legacyRestockSource() || freshCredit || disposition == LegacyUnitDisposition.PREVIOUSLY_BOOKED)
                && source.stateEnum() == AfterSalesState.REFUNDED, InventoryErrorCode.NOT_LEGACY_RESTOCK_SOURCE);
        TradeOrder order = tx.get(TradeOrder.class, source.orderId());
        OrderLine line = order.line(unit.lineId());
        require(stock.id().equals(line.stockId()) && order.sceneEnum() == MarketScene.CLEARANCE
                && stock.merchantId().equals(source.merchantId()) && stock.merchantId().equals(order.merchantId())
                && source.ownerId().equals(order.ownerId()), InventoryErrorCode.INVALID_LEGACY_RESTOCK_SOURCE);
        RefundOrder refund = tx.find(RefundOrder.class, "refund_" + source.id()).orElse(null);
        require(refund != null && refund.stateEnum() == RefundOrderState.SUCCEEDED
                && source.id().equals(refund.afterSalesId())
                && order.id().equals(refund.orderId()) && stock.merchantId().equals(refund.merchantId()),
                InventoryErrorCode.INVALID_LEGACY_RESTOCK_SOURCE);
        require(unit.unitNumber() > 0 && unit.unitNumber() <= line.quantity()
                && unit.unitNumber() <= source.allocation().quantities().getOrDefault(line.lineId(), 0),
                PaymentErrorCode.INVALID_REFUNDED_UNIT);
        String tag = Checks.text(unit.physicalUnitRef(), "PHYSICAL_UNIT_REF", 100).strip().toUpperCase(Locale.ROOT);
        UnitIdentity identity = unitIdentity(stock.merchantId(), source.id(), line.lineId(), unit.unitNumber(), tag);
        require(state.seenSources.add(identity.source()) && state.seenTags.add(identity.physical()),
                CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        return new VerifiedManifestUnit(unit, source, order, line, identity, freshCredit);
    }

    private ResaleLinkage resolveResaleLinkage(
            Repository tx, InventoryItem stock, VerifiedManifestUnit verified, ManifestInspection state) {
        // 2. 校验来源键与实物标签唯一绑定，处理二次销售后的退货归属回链
        UnitIdentity identity = verified.identity();
        Optional<String> sourceOwner = tx.claimOwner("legacyRestockSourceUnit", identity.source());
        Optional<String> tagOwner = tx.claimOwner("legacyRestockPhysicalUnit", identity.physical());
        if (sourceOwner.equals(tagOwner)) {
            return new ResaleLinkage(sourceOwner, false);
        }
        Optional<String> root = tx.claimOwner("legacyPhysicalBooking", identity.physical());
        require(root.isPresent() && state.ledger != null, CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        String previous = state.ledger.latestBooking(root.get());
        boolean alreadyLinked = previous.equals(identity.pair())
                && state.ledger.returnedAs().containsValue(previous)
                && sourceOwner.filter(("fresh:" + identity.pair())::equals).isPresent();
        if (alreadyLinked) {
            return new ResaleLinkage(sourceOwner, true);
        }
        AfterSalesCase source = verified.source();
        TradeOrder order = verified.order();
        OrderLine line = verified.line();
        require(verified.freshCredit() && sourceOwner.isEmpty() && source.typeEnum().isReturnRefund()
                && !source.legacyRestockSource(), CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        StockReservation sale = tx.get(StockReservation.class, order.id());
        require(!source.returnTracking().isBlank() && !source.createdAt().isBefore(order.createdAt())
                && order.received().getOrDefault(line.lineId(), 0) > 0 && sale.isConfirmed()
                && sale.ownerId().equals(order.ownerId()) && sale.merchantId().equals(stock.merchantId())
                && sale.stocktakeCandidates().getOrDefault(stock.id(), Set.of()).contains(previous),
                InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
        require(state.inspectedReturns.putIfAbsent(previous, identity.pair()) == null,
                CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        return new ResaleLinkage(sourceOwner, true);
    }

    private void recordManifestUnitDisposition(
            Repository tx, VerifiedManifestUnit verified, ResaleLinkage linkage, ManifestInspection state) {
        // 3. 按处置类型分桶（REFUND_CREDIT / NEW_RETURN / PREVIOUSLY_BOOKED）并登记唯一认领
        RecordLegacyStocktake.Unit unit = verified.unit();
        AfterSalesCase source = verified.source();
        TradeOrder order = verified.order();
        OrderLine line = verified.line();
        UnitIdentity identity = verified.identity();
        Optional<String> sourceOwner = linkage.sourceOwner();
        boolean laterBooking = linkage.laterBooking();
        boolean outstanding = state.isOutstanding(identity.pair());
        boolean intakeRecorded = state.isIntakeRecorded(identity.pair());
        boolean deliveredReturn = source.typeEnum().isReturnRefund()
                || order.received().getOrDefault(line.lineId(), 0) == line.quantity();
        if (verified.freshCredit()) {
            require(!intakeRecorded && unit.unitNumber() <= freshCreditUnits(tx, source, order, line.lineId()),
                    InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
            tx.claim("legacyRestockSourceUnit", identity.source(), "fresh:" + identity.pair());
            if (!laterBooking) {
                tx.claim("legacyRestockPhysicalUnit", identity.physical(), "fresh:" + identity.pair());
            }
            state.fresh.add(identity.pair());
        } else if (LegacyUnitDisposition.tryParse(unit.disposition())
                .orElse(null) == LegacyUnitDisposition.NEW_RETURN) {
            require(source.legacyRestockSource(), InventoryErrorCode.NOT_LEGACY_RESTOCK_SOURCE);
            require(sourceOwner.isEmpty() || outstanding && !sourceOwner.orElse("").startsWith("fresh:"),
                    CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
            if (outstanding) {
                state.verifiedReturns.add(identity.pair());
            } else {
                state.newReturns.add(identity.pair());
                if (!deliveredReturn) {
                    state.ambiguousReturns++;
                }
            }
        } else {
            require(LegacyUnitDisposition.tryParse(unit.disposition())
                    .orElse(null) == LegacyUnitDisposition.PREVIOUSLY_BOOKED && !outstanding,
                    InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
            if (!intakeRecorded) {
                require(source.legacyRestockSource() && !deliveredReturn,
                        InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
                require(sourceOwner.isPresent()
                        || tx.claimOwner("legacyCountSourceUnit", identity.source()).isEmpty(),
                        CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
                tx.claim("legacyRestockSourceUnit", identity.source(), identity.pair());
                tx.claim("legacyRestockPhysicalUnit", identity.physical(), identity.pair());
                state.historicalIntakes.add(identity.pair());
            }
            state.booked.add(identity.pair());
        }
        tx.claim("legacyCountSourceUnit", identity.source(), identity.physical());
        if (!laterBooking) {
            tx.claim("legacyCountPhysicalUnit", identity.physical(), identity.source());
            tx.claim("legacyPhysicalBooking", identity.physical(), identity.pair());
        }
    }

    private int freshCreditUnits(ReadRepository tx, AfterSalesCase source, TradeOrder order, String line) {
        if (!source.legacyRestockSource() && source.typeEnum().isReturnRefund())
            return source.allocation().quantities().getOrDefault(line, 0);
        if (source.refundTarget() != null)
            return source.refundTarget().unshipped().getOrDefault(line, 0);
        // The settlement split belongs to this case. Subsequent manual attributions cover only its pending remainder.
        int quantity = source.legacyRestockSource() ? 0 : source.settledUnshippedByLine().getOrDefault(line, 0);
        String cursor = null;
        do {
            var rows = tx.query(ReviewRecord.class, new Repository.Query(null, order.merchantId(),
                    "REFUND_SOURCE_ATTRIBUTED", cursor, 200));
            for (var review : rows) {
                if (!"AfterSalesCase".equals(review.targetType()) || !source.id().equals(review.targetId()))
                    continue;
                if (runtime.codec().parse(review.snapshotJson()) instanceof Map<?, ?> fact
                        && line.equals(fact.get("lineId")) && fact.get("source") instanceof String origin
                        && (RefundBudget.UNSHIPPED.equals(origin)
                                || order.delivery().method() == DeliveryMethod.PICKUP
                                        && !RefundBudget.RECEIVED.equals(origin))
                        && fact.get("quantity") instanceof Number amount)
                    quantity = Math.addExact(quantity, amount.intValue());
            }
            cursor = rows.size() == 200 ? rows.get(rows.size() - 1).id() : null;
        } while (cursor != null);
        return quantity;
    }

    private Set<String> inspectOriginals(Repository tx, InventoryItem stock, RecordLegacyStocktake command,
            Set<String> seenTags) {
        if (command.originalUnits().isEmpty())
            return Set.of();
        var lot = tx.get(ClearanceLot.class, stock.id());
        var physical = tx.get(Evidence.class, command.physicalEvidenceId());
        require(lot.merchantId().equals(stock.merchantId()), InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
        boolean whole = lot.isTakeAll();
        var found = new TreeSet<String>();
        var sources = new HashSet<String>();
        var tags = new HashSet<String>();
        boolean unresolved = false;
        for (var unit : command.originalUnits()) {
            LegacyOriginalUnitDisposition originalDisposition = LegacyOriginalUnitDisposition
                    .tryParse(unit.disposition())
                    .orElse(null);
            boolean unknown = originalDisposition == LegacyOriginalUnitDisposition.SOURCE_UNRESOLVED;
            require(unknown || originalDisposition == LegacyOriginalUnitDisposition.ORIGINAL_UNSOLD,
                    InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
            String ref = Checks.text(unit.assetRef(), "ASSET_REF", 100).strip().toUpperCase(Locale.ROOT);
            String tag = Checks.text(unit.physicalUnitRef(), "PHYSICAL_UNIT_REF", 100).strip().toUpperCase(Locale.ROOT);
            var asset = lot.assets().stream().filter(row -> row.assetRef().strip().equalsIgnoreCase(ref)).findFirst()
                    .orElseThrow(() -> new BusinessException(InventoryErrorCode.INVALID_RESTOCK_EVIDENCE));
            require(unit.unitNumber() > 0 && unit.unitNumber() <= asset.quantity()
                    && unit.batchReceiptVerified()
                    && tx.claimOwner("physicalAsset", runtime.security().hash(lot.merchantId() + ":" + ref))
                            .filter(lot.id()::equals).isPresent(),
                    InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
            var receipt = tx.get(Evidence.class, unit.originalEvidenceId());
            require(receipt.purposeEnum() == EvidencePurpose.WAREHOUSE_RECEIPT
                    && !receipt.sha256().equals(physical.sha256()),
                    InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
            require(receipt.ownerId().equals(physical.ownerId())
                    || tx.claimOwner("legacyBatchReceipt", receipt.sha256())
                            .filter(lot.id()::equals).isPresent(),
                    InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
            tx.claim("legacyBatchReceipt", receipt.sha256(), lot.id());
            var identity = unitIdentity(stock.merchantId(), lot.id(), ref, unit.unitNumber(), tag);
            require(sources.add(identity.source()) && seenTags.add(identity.physical()),
                    CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
            tx.claim("legacyCountSourceUnit", identity.source(), identity.physical());
            tx.claim("legacyCountPhysicalUnit", identity.physical(), identity.source());
            tx.claim("legacyRestockPhysicalUnit", identity.physical(), identity.source());
            tx.claim("legacyOriginalDisposition", identity.source(), unit.disposition());
            String booking = (unknown ? "U:" : "O:") + identity.pair();
            found.add(booking);
            if (whole)
                tags.add(identity.physical());
            else
                tx.claim("legacyPhysicalBooking", identity.physical(), booking);
            unresolved |= unknown;
        }
        if (whole) {
            require(found.size() == lot.assets().stream().mapToLong(ClearanceLot.AssetLine::quantity).sum(),
                    InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
            String booking = (unresolved ? "U:" : "O:") + runtime.security().hash(runtime.codec().encode(found));
            for (String tag : tags)
                tx.claim("legacyPhysicalBooking", tag, booking);
            return Set.of(booking);
        }
        return found;
    }

    private void stockReviewAccess(ReadRepository tx, Actor operator, String stockId) {
        authorization.platform(tx, operator, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
        var item = tx.get(InventoryItem.class, stockId);
        require(!authorization.isMerchantMember(tx, operator, item.merchantId()),
                CommonErrorCode.SELF_ARBITRATION_FORBIDDEN);
    }

    private void validateStocktake(Repository tx, Actor operator, InventoryItem stock, long expectedVersion,
            String evidenceId, String reason) {
        require(stock.version() == expectedVersion, CommonErrorCode.VERSION_CONFLICT);
        var evidence = tx.get(Evidence.class, evidenceId);
        require(evidence.ownerId().equals(operator.userId()) && evidence.purposeEnum() == EvidencePurpose.AFTERSALES,
                InventoryErrorCode.INVALID_RESTOCK_EVIDENCE);
        Checks.text(reason, "RESTOCK_REVIEW_REASON", 500);
    }

    public InventoryItem recordLegacyStocktake(Actor operator, String key, RecordLegacyStocktake command) {
        return commandKernel.write(operator, CommandId.INVENTORY_RECORD_LEGACY_STOCKTAKE, key,
                command.fingerprintFields(),
                InventoryItem.class,
                tx -> {
                    stockReviewAccess(tx, operator, command.stockId());
                    var stock = tx.get(InventoryItem.class, command.stockId());
                    LegacyStockReview.requireIndependentCounter(tx, stock, operator.userId());
                }, tx -> {
                    InventoryItem stock = tx.getForUpdate(InventoryItem.class, command.stockId());
                    validateStocktake(tx, operator, stock, command.expectedVersion(), command.physicalEvidenceId(),
                            command.reason());
                    LegacyStockReview.Manifest manifest = inspectManifest(tx, stock, command);
                    InventoryItem updatedStock = LegacyStockReview.count(
                            tx, stock, command.countedOnHand(), manifest, runtime.codec());
                    var previous = stock.legacyStocktake();
                    var priorLedger = previous == null || previous.units() == null
                            ? null
                            : previous.units().identities();
                    var recovered = manifest.originals().stream().filter(id -> id.startsWith("U:")
                            && (priorLedger == null || !priorLedger.shelf().contains(id))).count();
                    if (recovered > 0) {
                        require(previous != null && previous.units() != null
                                && recovered <= previous.units().missingBooked(),
                                InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
                        restartConditionReview(tx, operator, stock);
                    }
                    tx.save(updatedStock, stock.version());
                    eventJournal.recordReview(tx, operator, stock.merchantId(), "InventoryItem", stock.id(),
                            updatedStock.version(),
                            "LEGACY_STOCKTAKE_RECORDED", command.reason(),
                            Map.of("physicalEvidenceId", command.physicalEvidenceId(),
                                    "countedOnHand", command.countedOnHand(), "units", command.units(), "originalUnits",
                                    command.originalUnits(), "priorOnHand",
                                    stock.onHand(), "reserved",
                                    stock.reserved(), "correctedOnHand", updatedStock.onHand(), "releaseLimit",
                                    updatedStock.legacyStocktake().releaseLimit()));
                    eventJournal.emit(tx, operator, OutboxEventType.LEGACY_STOCKTAKE_RECORDED, updatedStock);
                    return updatedStock;
                });
    }

    public InventoryItem verifyLegacyFulfillment(Actor operator, String key, VerifyLegacyFulfillment command) {
        return commandKernel.write(operator, CommandId.INVENTORY_VERIFY_LEGACY_FULFILLMENT, key, command,
                InventoryItem.class, tx -> {
                    stockReviewAccess(tx, operator, command.stockId());
                    var order = tx.get(TradeOrder.class, command.orderId());
                    require(!order.ownerId().equals(operator.userId()), CommonErrorCode.SELF_ARBITRATION_FORBIDDEN);
                    require(order.merchantId().equals(tx.get(InventoryItem.class, command.stockId()).merchantId())
                            && order.lines().stream().anyMatch(line -> line.stockId().equals(command.stockId())),
                            InventoryErrorCode.INVALID_LEGACY_RESTOCK_SOURCE);
                }, tx -> {
                    var order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    var stock = tx.getForUpdate(InventoryItem.class, command.stockId());
                    validateStocktake(tx, operator, stock, command.expectedVersion(), command.physicalEvidenceId(),
                            command.reason());
                    var count = stock.legacyStocktake();
                    require(count != null && count.pendingOrders().contains(order.id())
                            && LegacyStockReview.legacyFulfillmentReviewRequired(tx, order,
                                    java.util.Set.of(stock.id())),
                            InventoryErrorCode.NO_PENDING_LEGACY_FULFILLMENT);
                    int needed = LegacyStockReview.warehouseDemand(order, stock.id());
                    require(needed <= count.orderUnitsRemaining(), InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
                    var next = stock.recordStocktake(stock.onHand(), count.clearOrder(order.id(), needed));
                    tx.save(next, stock.version());
                    eventJournal.recordReview(tx, operator, stock.merchantId(), "InventoryItem", stock.id(),
                            next.version(),
                            "LEGACY_FULFILLMENT_VERIFIED", command.reason(), Map.of("orderId", order.id(),
                                    "physicalEvidenceId", command.physicalEvidenceId(), "warehouseQuantity", needed));
                    eventJournal.emit(tx, operator, OutboxEventType.LEGACY_FULFILLMENT_VERIFIED, next);
                    return next;
                });
    }

    public InventoryItem stock(Actor actor, String key, ScalarRequests.StockAdjust command) {
        return commandKernel.write(
                actor,
                CommandId.INVENTORY_ADJUST,
                key,
                command,
                InventoryItem.class,
                tx -> {
                    InventoryItem item = tx.get(InventoryItem.class, command.stockId());
                    Merchant merchant = authorization.merchant(tx, actor, item.merchantId(),
                            PermissionCatalog.MERCHANT_INVENTORY_ADJUST);
                    require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    CommandValidation validation = runtime.validation();
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                },
                tx -> {
                    Checks.text(command.reason(), "ADJUSTMENT_REASON", 500);
                    InventoryItem item = tx.getForUpdate(InventoryItem.class, command.stockId());
                    Merchant merchant = tx.get(Merchant.class, item.merchantId());
                    require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    CommandValidation validation = runtime.validation();
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                    require(item.version() == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
                    if (command.delta() < 0 && !item.replenishable()) {
                        var lotOpt = tx.find(ClearanceLot.class, item.id());
                        if (lotOpt.isPresent() && lotOpt.get().isTakeAll()) {
                            throw new BusinessException(InventoryErrorCode.TAKE_ALL_CANNOT_REDUCE_STOCK);
                        }
                    }
                    InventoryItem adjustedItem = item.adjust(command.delta());
                    tx.save(adjustedItem, item.version());
                    eventJournal.emit(tx, actor, OutboxEventType.STOCK_ADJUSTED, adjustedItem);
                    return adjustedItem;
                });
    }
}
