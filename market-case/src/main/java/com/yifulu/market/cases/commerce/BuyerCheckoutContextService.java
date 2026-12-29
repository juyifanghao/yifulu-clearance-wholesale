package com.yifulu.market.cases.commerce;

import com.yifulu.market.api.dto.merchant.MerchantTaxPolicyDTO;
import com.yifulu.market.api.dto.trade.BuyerAddressResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerCheckoutContextRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerCheckoutContextResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerCheckoutContextResponseDTO.LineSummaryDTO;
import com.yifulu.market.api.dto.trade.BuyerCheckoutContextResponseDTO.PickupPointOptionDTO;
import com.yifulu.market.api.dto.trade.SelectionRequestDTO;
import com.yifulu.market.cases.catalog.CatalogDetailHydrator;
import com.yifulu.market.cases.catalog.CatalogItemView;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.catalog.ListingLifecycleCases;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.adapter.repository.BuyerAddressStore;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static com.yifulu.market.types.BusinessException.require;

/** 结算前置只读聚合上下文服务（单次只读事务组装商品摘要、瑕疵披露、配送冲突、重货自提网点与云端地址簿）。 */
@Service
@Transactional(readOnly = true)
public class BuyerCheckoutContextService {
    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;
    private final BuyerAddressStore addressStore;
    private final CatalogDetailHydrator hydrator;

    public BuyerCheckoutContextService(CaseSupport support) {
        this(support, support, support.buyerAddressStore());
    }

    @Autowired
    public BuyerCheckoutContextService(
            ActorAuthorization authorization,
            ReadOnlyCaseRuntime runtime,
            BuyerAddressStore addressStore) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.addressStore = Objects.requireNonNull(addressStore, "addressStore");
        this.hydrator = new CatalogDetailHydrator(runtime);
    }

    public BuyerCheckoutContextResponseDTO loadContext(Actor actor, BuyerCheckoutContextRequestDTO request) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            Checks.notNull(request, "COMMAND");
            require(request.selections() != null && !request.selections().isEmpty()
                    && request.selections().size() <= 50,
                    TradeErrorCode.INVALID_SELECTIONS);
            List<SelectionRequestDTO> sorted = request.selections().stream()
                    .peek(s -> {
                        Checks.notNull(s, "SELECTION");
                        Checks.text(s.listingId(), "LISTING", 80);
                        Checks.qty(s.quantity());
                    })
                    .sorted(Comparator.comparing(SelectionRequestDTO::listingId))
                    .toList();
            require(sorted.stream().map(SelectionRequestDTO::listingId).distinct().count() == sorted.size(),
                    TradeErrorCode.DUPLICATE_SELECTION);

            var quantityByListingId = new HashMap<String, Integer>(sorted.size());
            for (SelectionRequestDTO sel : sorted) {
                quantityByListingId.put(sel.listingId(), sel.quantity());
            }
            List<String> listingIds = sorted.stream().map(SelectionRequestDTO::listingId).toList();
            CatalogDetailHydrator.PageFacts facts = hydrator.prefetchCatalogPage(tx, listingIds);

            var targets = new ArrayList<Aggregate>(sorted.size());
            for (SelectionRequestDTO sel : sorted) {
                targets.add(ListingLifecycleCases.resolveListingTarget(facts, sel.listingId()));
            }
            String merchantId = targets.get(0).merchantId();
            MarketScene scene = targets.get(0) instanceof ClearanceLot ? MarketScene.CLEARANCE : MarketScene.WHOLESALE;
            Merchant merchant = facts.get(Merchant.class, merchantId);
            Storefront storefront = facts.find(Storefront.class, merchantId).orElse(null);

            var lines = new ArrayList<LineSummaryDTO>(sorted.size());
            boolean allowShip = true;
            boolean allowPickup = true;
            boolean requiresDisclosureAck = false;
            String blockedReason = "";
            if (merchant.stateEnum() != MerchantState.ACTIVE) {
                blockedReason = "商家当前不可交易";
            }
            boolean multiMerchant = targets.stream().map(Aggregate::merchantId).distinct().count() > 1;
            boolean multiScene = targets.stream()
                    .map(t -> t instanceof ClearanceLot ? MarketScene.CLEARANCE : MarketScene.WHOLESALE)
                    .distinct()
                    .count() > 1;
            if (blockedReason.isEmpty() && multiMerchant) {
                blockedReason = "单次结算仅支持同一商家商品";
            } else if (blockedReason.isEmpty() && multiScene) {
                blockedReason = "批发与清仓商品请分开结算";
            } else if (blockedReason.isEmpty() && Boolean.TRUE.equals(request.fromCart())
                    && scene == MarketScene.CLEARANCE) {
                blockedReason = "清仓批次仅支持直接下单，不支持从进货车结算";
            }

            MixedBatchResolution mixed = resolveMixedBatch(facts, merchantId, targets, quantityByListingId, facts);
            ClearanceLot clearanceLot = scene == MarketScene.CLEARANCE ? (ClearanceLot) targets.get(0) : null;
            for (int i = 0; i < sorted.size(); i++) {
                SelectionRequestDTO sel = sorted.get(i);
                Aggregate target = targets.get(i);
                boolean skuMinimumWaived = Boolean.TRUE.equals(mixed.skuMinimumWaived().get(target.id()));
                LineResolution resolved = buildLineSummary(facts, facts, actor, sel, target, skuMinimumWaived);
                lines.add(resolved.dto());
                allowShip = allowShip && resolved.supportsShip();
                allowPickup = allowPickup && resolved.supportsPickup();
                requiresDisclosureAck = requiresDisclosureAck || resolved.requiresAck();
                if (blockedReason.isEmpty() && !resolved.lineBlocked().isEmpty()) {
                    blockedReason = resolved.lineBlocked();
                }
            }
            if (blockedReason.isEmpty() && !mixed.blockedReason().isEmpty()) {
                blockedReason = mixed.blockedReason();
            }

            String servicePhone = storefront != null ? storefront.servicePhone() : "";
            String pickupAddress = storefront != null ? storefront.pickupAddress() : "";

            List<PickupPointOptionDTO> pickupPoints = List.of();
            String pickupUnavailableReason = "";
            if (allowPickup) {
                List<CatalogQueryService.PickupPointView> allPoints = hydrator.enabledPickupPoints(tx, merchantId);
                List<CatalogQueryService.PickupPointView> filtered = filterPickupPoints(clearanceLot, allPoints);
                pickupPoints = filtered.stream()
                        .map(p -> new PickupPointOptionDTO(
                                p.id(), p.merchantId(), p.name(), p.address(),
                                p.contactPhone(), p.businessHours(), p.supportsHeavyClearance()))
                        .toList();
                if (pickupPoints.isEmpty()) {
                    if (!allPoints.isEmpty()) {
                        pickupUnavailableReason = clearanceLot != null && clearanceLot.isTakeAll()
                                ? "该整批重货暂无支持的自提网点"
                                : "当前商品暂无可用自提网点";
                    } else if (pickupAddress.isBlank()
                            && !tx.query(PickupPoint.class,
                                    new Repository.Query(null, merchantId, null, null, 1)).isEmpty()) {
                        pickupUnavailableReason = "当前商家暂无可用自提网点";
                    }
                }
            } else {
                pickupUnavailableReason = "所选商品不支持自提";
            }

            boolean effectiveAllowPickup = allowPickup && pickupUnavailableReason.isEmpty();
            boolean hasUnavailableLine = lines.stream().anyMatch(l -> "UNAVAILABLE".equals(l.availability()));
            boolean deliveryConflict = !hasUnavailableLine && lines.size() > 1 && !allowShip && !allowPickup;
            if (blockedReason.isEmpty() && deliveryConflict) {
                blockedReason = "所选商品配送方式冲突，请分开下单";
            } else if (blockedReason.isEmpty() && !allowShip && !effectiveAllowPickup) {
                blockedReason = pickupUnavailableReason;
            }
            String defaultMethod = resolveDefaultMethod(
                    allowShip, effectiveAllowPickup, pickupPoints, pickupUnavailableReason);
            List<BuyerAddressResponseDTO> savedAddresses = addressStore.listByOwner(actor.userId()).stream()
                    .map(BuyerPreferenceCases::toAddressDto)
                    .toList();

            MerchantTaxPolicy tax = merchant.taxPolicy();
            MerchantTaxPolicyDTO taxDto = new MerchantTaxPolicyDTO(
                    tax.supportedInvoiceTypes(),
                    tax.priceTaxInclusive(),
                    tax.freightInvoicable(),
                    tax.issueLeadDays());
            String shopName = (storefront != null && storefront.shopName() != null && !storefront.shopName().isBlank())
                    ? storefront.shopName()
                    : merchant.legalName();
            return new BuyerCheckoutContextResponseDTO(
                    List.copyOf(lines),
                    merchantId,
                    shopName,
                    merchant.legalName(),
                    servicePhone,
                    pickupAddress,
                    merchant.sellerType().name(),
                    taxDto,
                    scene.name(),
                    requiresDisclosureAck,
                    allowShip,
                    effectiveAllowPickup,
                    deliveryConflict,
                    defaultMethod,
                    pickupPoints,
                    blockedReason,
                    pickupUnavailableReason,
                    savedAddresses);
        });
    }

    private record LineResolution(
            LineSummaryDTO dto, boolean supportsShip, boolean supportsPickup, boolean requiresAck,
            String lineBlocked) {}

    private record MixedBatchResolution(Map<String, Boolean> skuMinimumWaived, String blockedReason) {}

    private MixedBatchResolution resolveMixedBatch(
            ReadRepository tx,
            String merchantId,
            List<Aggregate> targets,
            Map<String, Integer> quantityByOfferId,
            CatalogDetailHydrator.PageFacts facts) {
        var offersByGroupId = new HashMap<String, List<WholesaleOffer>>();
        for (Aggregate target : targets) {
            if (!(target instanceof WholesaleOffer offer)
                    || !merchantId.equals(offer.merchantId())
                    || offer.mixedGroupId().isBlank()
                    || safeView(facts, offer) == null) {
                continue;
            }
            offersByGroupId.computeIfAbsent(offer.mixedGroupId(), ignored -> new ArrayList<>()).add(offer);
        }
        if (offersByGroupId.isEmpty()) {
            return new MixedBatchResolution(Map.of(), "");
        }
        Map<String, MixedBatchPolicy> policies = tx.findAll(MixedBatchPolicy.class, offersByGroupId.keySet());
        var waived = new HashMap<String, Boolean>();
        String blockedReason = "";
        for (var entry : offersByGroupId.entrySet()) {
            MixedBatchPolicy policy = policies.get(entry.getKey());
            if (policy == null || !policy.enabled() || !merchantId.equals(policy.merchantId())) {
                continue;
            }
            List<WholesaleOffer> groupOffers = entry.getValue();
            if (policy.waivesSkuMinimumFor(groupOffers.size())) {
                for (WholesaleOffer offer : groupOffers) {
                    waived.put(offer.id(), true);
                }
            }
            if (blockedReason.isEmpty()) {
                try {
                    policy.validate(groupOffers, quantityByOfferId);
                } catch (BusinessException ex) {
                    blockedReason = ex.getMessage() != null && !ex.getMessage().isBlank()
                            ? ex.getMessage()
                            : "未满足混批起订门槛";
                }
            }
        }
        return new MixedBatchResolution(waived, blockedReason);
    }

    private LineResolution buildLineSummary(
            ReadRepository tx,
            CatalogDetailHydrator.PageFacts facts,
            Actor actor,
            SelectionRequestDTO sel,
            Aggregate target,
            boolean skuMinimumWaived) {
        CatalogItemView view = safeView(facts, target);
        if (view == null) {
            String scene = target instanceof ClearanceLot ? MarketScene.CLEARANCE.name() : MarketScene.WHOLESALE.name();
            String blocked = "商品已下架或暂不可售";
            var dto = new LineSummaryDTO(
                    target.id(), scene, blocked, "", sel.quantity(),
                    "", 0L, 0L, "UNAVAILABLE", false, "");
            return new LineResolution(dto, false, false, false, blocked);
        }
        String firstImage = BuyerPreferenceCases.extractFirstImage(view);
        String availability = view.availability();
        if (target instanceof ClearanceLot lot) {
            return resolveClearanceLine(tx, actor, sel, lot, firstImage, availability);
        }
        return resolveWholesaleLine(tx, sel, (WholesaleOffer) target, firstImage, availability, skuMinimumWaived);
    }

    private LineResolution resolveClearanceLine(
            ReadRepository tx,
            Actor actor,
            SelectionRequestDTO sel,
            ClearanceLot lot,
            String firstImage,
            String availability) {
        boolean supportsShip = lot.deliveryMethods().contains(DeliveryMethod.SHIP);
        boolean supportsPickup = lot.deliveryMethods().contains(DeliveryMethod.PICKUP);
        boolean requiresAck = requiresClearanceDisclosureAck(lot);
        String summary = formatDisclosureSummary(lot.disclosure());
        long goodsCents = lot.total(sel.quantity());
        String lineBlocked = "";
        if (sel.quotationId() != null && !sel.quotationId().isBlank()) {
            try {
                Quotation q = tx.get(Quotation.class, sel.quotationId().strip());
                q.validate(actor.userId(), lot.id(), lot.version(), lot.saleMode(), sel.quantity(), runtime.now());
                goodsCents = q.goodsTotalCents();
            } catch (BusinessException ex) {
                lineBlocked = "议价单已失效或与当前批次不匹配";
            }
        }
        InventoryItem stock = tx.find(InventoryItem.class, lot.stockId()).orElse(null);
        boolean available = stock != null && stock.available() >= sel.quantity()
                && runtime.now().isBefore(lot.expiresAt());
        if (lineBlocked.isEmpty() && !available) {
            lineBlocked = runtime.now().isBefore(lot.expiresAt()) ? "库存不足" : "清仓批次已过期";
        }
        long unitPrice = sel.quantity() > 0 ? goodsCents / sel.quantity() : lot.unitOrLotPriceCents();
        String unit = !lot.assets().isEmpty() ? lot.assets().get(0).unit() : "批";
        var dto = new LineSummaryDTO(
                lot.id(), MarketScene.CLEARANCE.name(), lot.title(), firstImage, sel.quantity(),
                unit, unitPrice, goodsCents, availability, available, summary);
        return new LineResolution(dto, supportsShip, supportsPickup, requiresAck, lineBlocked);
    }

    private LineResolution resolveWholesaleLine(
            ReadRepository tx,
            SelectionRequestDTO sel,
            WholesaleOffer offer,
            String firstImage,
            String availability,
            boolean skuMinimumWaived) {
        boolean supportsShip = offer.deliveryMethods().contains(DeliveryMethod.SHIP);
        boolean supportsPickup = offer.deliveryMethods().contains(DeliveryMethod.PICKUP);
        long unitPrice;
        long goodsCents;
        boolean available;
        String lineBlocked;
        try {
            unitPrice = offer.unitPrice(sel.quantity(), skuMinimumWaived);
            goodsCents = Math.multiplyExact(unitPrice, sel.quantity());
            InventoryItem stock = tx.find(InventoryItem.class, offer.stockId()).orElse(null);
            available = stock != null && stock.available() >= sel.quantity();
            lineBlocked = available ? "" : "库存不足";
        } catch (BusinessException ex) {
            unitPrice = offer.matchedTier(sel.quantity()).unitPriceCents();
            goodsCents = Math.multiplyExact(unitPrice, sel.quantity());
            available = false;
            lineBlocked = ex.getMessage() != null && !ex.getMessage().isBlank()
                    ? ex.getMessage()
                    : "购买数量不满足起订量或采购步长要求";
        }
        var dto = new LineSummaryDTO(
                offer.id(), MarketScene.WHOLESALE.name(), offer.title(), firstImage, sel.quantity(),
                offer.unit(), unitPrice, goodsCents, availability, available, "");
        return new LineResolution(dto, supportsShip, supportsPickup, false, lineBlocked);
    }

    private CatalogItemView safeView(CatalogDetailHydrator.PageFacts facts, Aggregate target) {
        if (target instanceof ClearanceLot lot) {
            return hydrator.publicView(facts, lot);
        }
        return hydrator.publicView(facts, (WholesaleOffer) target);
    }

    private static List<CatalogQueryService.PickupPointView> filterPickupPoints(
            ClearanceLot lot, List<CatalogQueryService.PickupPointView> allPoints) {
        if (lot == null || allPoints.isEmpty()) {
            return allPoints;
        }
        if (lot.allowedPickupPointIds() != null && !lot.allowedPickupPointIds().isEmpty()) {
            Set<String> allowed = new HashSet<>(lot.allowedPickupPointIds());
            return allPoints.stream().filter(p -> allowed.contains(p.id())).toList();
        }
        if (lot.isTakeAll()) {
            return allPoints.stream().filter(CatalogQueryService.PickupPointView::supportsHeavyClearance).toList();
        }
        return allPoints;
    }

    private static String resolveDefaultMethod(
            boolean allowShip,
            boolean allowPickup,
            List<PickupPointOptionDTO> pickupPoints,
            String pickupUnavailableReason) {
        if (allowShip) {
            return DeliveryMethod.SHIP.name();
        }
        if (allowPickup && (!pickupPoints.isEmpty() || pickupUnavailableReason.isEmpty())) {
            return DeliveryMethod.PICKUP.name();
        }
        return "";
    }

    private static boolean requiresClearanceDisclosureAck(ClearanceLot lot) {
        Disclosure disclosure = lot.disclosure();
        String condition = disclosure.condition();
        boolean brandNewCondition = "NEW".equalsIgnoreCase(condition)
                || "BRAND_NEW".equalsIgnoreCase(condition)
                || "NEW_OVERSTOCK".equalsIgnoreCase(condition);
        String defects = disclosure.defects() == null ? "" : disclosure.defects().strip();
        boolean noDefects = defects.isEmpty()
                || "无".equals(defects)
                || "无瑕疵".equals(defects)
                || "无缺陷".equals(defects)
                || "none".equalsIgnoreCase(defects);
        return !brandNewCondition || !noDefects;
    }

    private static String formatDisclosureSummary(Disclosure d) {
        if (d == null) {
            return "";
        }
        String defects = d.defects() == null ? "" : d.defects().strip();
        return defects.isEmpty() ? d.condition() : d.condition() + "｜" + defects;
    }
}
