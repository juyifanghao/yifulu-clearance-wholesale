package com.yifulu.market.cases.commerce;

import com.yifulu.market.api.dto.trade.BuyerApprovalSheetRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerApprovalSheetResponseDTO;
import com.yifulu.market.api.dto.trade.BuyerApprovalSheetResponseDTO.LineDTO;
import com.yifulu.market.api.dto.trade.SelectionRequestDTO;
import com.yifulu.market.cases.catalog.ListingLifecycleCases;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.Money;
import com.yifulu.market.domain.trade.model.valobj.FreightPolicy;
import com.yifulu.market.domain.trade.model.valobj.StorefrontFreightConfig;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.service.CheckoutFreight;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 买家未锁库《采购预算报批单》只读试算导出服务（{@code POST /api/buyer/approval-sheet}）。
 *
 * <p>复用与 {@link CheckoutCases} 一致的商品可售校验、阶梯/议价权威计价、混批门槛与运费模板试算逻辑；
 * 全程只读事务，<strong>绝对不预占库存、不生成 previewId、不写数据库、不发送通知</strong>。
 */
@Service
@Transactional(readOnly = true)
public class BuyerApprovalSheetService {
    public static final int TAX_RATE_PERCENT = 13;
    private static final DateTimeFormatter SHEET_DATE = DateTimeFormatter.ofPattern("yyyyMMdd")
            .withZone(ZoneOffset.ofHours(8));

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public BuyerApprovalSheetService(CaseSupport support) {
        this(support, support);
    }

    @Autowired
    public BuyerApprovalSheetService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public BuyerApprovalSheetResponseDTO generate(Actor actor, BuyerApprovalSheetRequestDTO request) {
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

            DeliveryMethod deliveryMethod = parseDeliveryMethod(request.deliveryMethod());
            String pickupPointId = request.pickupPointId() == null ? "" : request.pickupPointId().strip();
            String buyerOrgName = request.buyerOrgName() == null ? "" : request.buyerOrgName().strip();
            if (buyerOrgName.length() > 160) {
                throw new BusinessException(CommonErrorCode.INVALID_ARGUMENT);
            }

            Instant now = runtime.now();
            var listingIds = sorted.stream().map(SelectionRequestDTO::listingId).toList();
            Map<String, WholesaleOffer> loadedOffers = tx.findAll(WholesaleOffer.class, listingIds);
            var missingIds = new ArrayList<String>();
            for (String listingId : listingIds) {
                if (!loadedOffers.containsKey(listingId)) {
                    missingIds.add(listingId);
                }
            }
            Map<String, ClearanceLot> loadedLots = missingIds.isEmpty()
                    ? Map.of()
                    : tx.findAll(ClearanceLot.class, missingIds);
            var targets = new ArrayList<Aggregate>(sorted.size());
            for (SelectionRequestDTO selection : sorted) {
                Aggregate target = loadedOffers.get(selection.listingId());
                if (target == null) {
                    target = loadedLots.get(selection.listingId());
                }
                if (target == null) {
                    throw new BusinessException(CommonErrorCode.NOT_FOUND);
                }
                if (target instanceof ClearanceLot lot) {
                    lot.purchasable();
                } else {
                    ((WholesaleOffer) target).purchasable();
                }
                targets.add(target);
            }

            require(targets.stream().map(Aggregate::merchantId).distinct().count() == 1,
                    MerchantErrorCode.ONE_MERCHANT_PER_ORDER);
            MarketScene scene = targets.get(0) instanceof ClearanceLot
                    ? MarketScene.CLEARANCE
                    : MarketScene.WHOLESALE;
            require(targets.stream()
                    .allMatch(
                            t -> (t instanceof ClearanceLot ? MarketScene.CLEARANCE : MarketScene.WHOLESALE) == scene),
                    TradeErrorCode.ONE_SCENE_PER_ORDER);

            CommandValidation validation = runtime.validation();
            validation.requireSceneEnabled(scene.name());
            String merchantId = targets.get(0).merchantId();
            Merchant merchant = tx.get(Merchant.class, merchantId);
            require(merchant.stateEnum() == MerchantState.ACTIVE, MerchantErrorCode.MERCHANT_NOT_ACTIVE);
            validation.requireSellerTypeAllowed(merchant.sellerType());

            StorefrontFreightConfig freightConfig = tx.find(Storefront.class, merchantId)
                    .map(Storefront::freightConfig)
                    .orElse(StorefrontFreightConfig.empty());
            var freight = new CheckoutFreight();
            var lines = new ArrayList<LineDTO>(sorted.size());
            String mixedBatchNote = "";

            if (scene == MarketScene.CLEARANCE) {
                require(sorted.size() == 1, CatalogErrorCode.ONE_CLEARANCE_LOT_PER_ORDER);
                ClearanceLot lot = (ClearanceLot) targets.get(0);
                SelectionRequestDTO sel = sorted.get(0);
                merchant.sell(lot.category());
                validation.requireCategory(tx, lot.category(), MarketScene.CLEARANCE.name());
                require(now.isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                require(lot.deliveryMethods().contains(deliveryMethod), TradeErrorCode.DELIVERY_NOT_SUPPORTED);
                validatePickupPointIfNeeded(tx, merchantId, deliveryMethod, pickupPointId, lot);

                long baseUnitPrice = lot.unitOrLotPriceCents();
                long lineGoodsCents = lot.total(sel.quantity());
                String quotationId = sel.quotationId() == null ? "" : sel.quotationId().strip();
                if (!quotationId.isBlank()) {
                    Quotation quotation = tx.get(Quotation.class, quotationId);
                    quotation.validate(actor.userId(), lot.id(), lot.version(), lot.saleMode(), sel.quantity(), now);
                    lineGoodsCents = quotation.goodsTotalCents();
                }
                long effectiveUnitPrice = sel.quantity() > 0 ? lineGoodsCents / sel.quantity() : baseUnitPrice;
                long baseLineTotal = new Money(baseUnitPrice).multiply(sel.quantity()).cents();
                long lineSavedCents = Math.max(0L, baseLineTotal - lineGoodsCents);
                String unit = ClearanceLot.resolveSaleUnit(lot.saleModeEnum(), lot.assets());
                lines.add(new LineDTO(
                        lot.id(), lot.title(), "", unit, sel.quantity(),
                        effectiveUnitPrice, baseUnitPrice, lineGoodsCents, lineSavedCents));
                FreightPolicy policy = freightConfig.resolveForListing(lot.id(), lot.deliveryFeeCents());
                freight.include(lot.id(), sel.quantity(), policy);
            } else {
                var offers = new ArrayList<WholesaleOffer>(sorted.size());
                var qtyByOfferId = new TreeMap<String, Integer>();
                var offersByMixedGroup = new TreeMap<String, List<WholesaleOffer>>();
                var offerCategories = new LinkedHashSet<String>();
                for (Aggregate target : targets) {
                    WholesaleOffer offer = (WholesaleOffer) target;
                    if (offer.category() != null && !offer.category().isBlank()) {
                        offerCategories.add(offer.category().strip());
                    }
                }
                Map<String, Category> prefetchedCategories = CommandValidation.prefetchCategoryHierarchy(
                        tx, offerCategories);
                for (int i = 0; i < sorted.size(); i++) {
                    SelectionRequestDTO sel = sorted.get(i);
                    require(sel.quotationId() == null || sel.quotationId().isBlank(),
                            QuotationErrorCode.WHOLESALE_QUOTATION_NOT_SUPPORTED);
                    WholesaleOffer offer = (WholesaleOffer) targets.get(i);
                    merchant.sell(offer.category());
                    validation.requireCategory(prefetchedCategories, offer.category(), MarketScene.WHOLESALE.name());
                    require(offer.deliveryMethods().contains(deliveryMethod), TradeErrorCode.DELIVERY_NOT_SUPPORTED);
                    offers.add(offer);
                    qtyByOfferId.put(offer.id(), sel.quantity());
                    if (!offer.mixedGroupId().isBlank()) {
                        offersByMixedGroup.computeIfAbsent(offer.mixedGroupId(), k -> new ArrayList<>()).add(offer);
                    }
                }
                validatePickupPointIfNeeded(tx, merchantId, deliveryMethod, pickupPointId, null);

                Map<String, MixedBatchPolicy> loadedPolicies = offersByMixedGroup.isEmpty()
                        ? Map.of()
                        : tx.findAll(MixedBatchPolicy.class, offersByMixedGroup.keySet());
                Map<String, MixedBatchPolicy> policiesByGroup = new HashMap<>();
                var mixedNotes = new ArrayList<String>();
                for (var entry : offersByMixedGroup.entrySet()) {
                    MixedBatchPolicy policy = loadedPolicies.get(entry.getKey());
                    if (policy == null) {
                        throw new BusinessException(CommonErrorCode.NOT_FOUND);
                    }
                    policy.validate(entry.getValue(), qtyByOfferId);
                    policiesByGroup.put(policy.id(), policy);
                    boolean waived = policy.waivesSkuMinimumFor(entry.getValue().size());
                    mixedNotes.add(waived
                            ? "已满足混批组 " + policy.id() + " 门槛（免除单SKU起订量）"
                            : "已满足混批组 " + policy.id() + " 门槛");
                }
                mixedBatchNote = String.join("；", mixedNotes);

                for (WholesaleOffer offer : offers) {
                    int qty = qtyByOfferId.get(offer.id());
                    boolean skuMinimumWaived = !offer.mixedGroupId().isBlank()
                            && policiesByGroup.get(offer.mixedGroupId())
                                    .waivesSkuMinimumFor(offersByMixedGroup.get(offer.mixedGroupId()).size());
                    long unitPriceCents = offer.unitPrice(qty, skuMinimumWaived);
                    long baseUnitPriceCents = offer.tiers().stream()
                            .mapToLong(WholesaleOffer.Tier::unitPriceCents)
                            .max()
                            .orElse(unitPriceCents);
                    long lineGoodsCents = new Money(unitPriceCents).multiply(qty).cents();
                    long baseLineTotal = new Money(Math.max(baseUnitPriceCents, unitPriceCents)).multiply(qty).cents();
                    long lineSavedCents = Math.max(0L, baseLineTotal - lineGoodsCents);
                    lines.add(new LineDTO(
                            offer.id(), offer.title(), offer.skuCode(), offer.unit(), qty,
                            unitPriceCents, baseUnitPriceCents, lineGoodsCents, lineSavedCents));
                    FreightPolicy policy = freightConfig.resolveForListing(offer.id(), offer.deliveryFeeCents());
                    freight.include(offer.spuId(), qty, policy);
                }
            }

            long goodsCents = lines.stream().mapToLong(LineDTO::lineGoodsCents).reduce(0L, Checks::addAmount);
            long tierSavedCents = lines.stream().mapToLong(LineDTO::lineSavedCents).reduce(0L, Checks::addAmount);
            long discountCents = 0L;
            CheckoutFreight.Summary freightSummary = freight.evaluate(deliveryMethod);
            long freightCents = freightSummary.freightCents();
            long payableCents = Checks.addAmount(goodsCents - discountCents, freightCents);

            // 严格整数分拆 13% 增值税，保证 exTaxCents + taxCents == payableCents
            long exTaxCents = (payableCents * 100L + 56L) / 113L;
            long taxCents = payableCents - exTaxCents;

            String sheetNo = buildSheetNo(now, actor.userId(), merchantId, payableCents, sorted);
            String copySummaryText = buildCopySummary(
                    sheetNo, merchant.legalName(), buyerOrgName, deliveryMethod, lines,
                    goodsCents, discountCents, freightCents, payableCents, tierSavedCents,
                    exTaxCents, taxCents, mixedBatchNote);

            return new BuyerApprovalSheetResponseDTO(
                    sheetNo,
                    merchant.legalName(),
                    buyerOrgName,
                    now,
                    deliveryMethod.name(),
                    List.copyOf(lines),
                    goodsCents,
                    discountCents,
                    freightCents,
                    payableCents,
                    tierSavedCents,
                    TAX_RATE_PERCENT,
                    exTaxCents,
                    taxCents,
                    mixedBatchNote,
                    copySummaryText);
        });
    }

    private static DeliveryMethod parseDeliveryMethod(String raw) {
        if (raw == null || raw.isBlank()) {
            return DeliveryMethod.SHIP;
        }
        try {
            return DeliveryMethod.valueOf(raw.strip().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            throw new BusinessException(CommonErrorCode.INVALID_DELIVERY);
        }
    }

    private static void validatePickupPointIfNeeded(
            ReadRepository tx,
            String merchantId,
            DeliveryMethod method,
            String pickupPointId,
            ClearanceLot lotOrNull) {
        if (method != DeliveryMethod.PICKUP || pickupPointId.isEmpty()) {
            return;
        }
        PickupPoint point = tx.find(PickupPoint.class, pickupPointId)
                .orElseThrow(() -> new BusinessException(CommonErrorCode.INVALID_DELIVERY));
        require(point.merchantId().equals(merchantId) && point.enabled(), CommonErrorCode.INVALID_DELIVERY);
        if (lotOrNull != null) {
            if (!lotOrNull.allowedPickupPointIds().isEmpty()) {
                require(lotOrNull.allowedPickupPointIds().contains(point.id()), CommonErrorCode.INVALID_DELIVERY);
            } else if (lotOrNull.isTakeAll()) {
                require(point.supportsHeavyClearance(), CommonErrorCode.INVALID_DELIVERY);
            }
        }
    }

    private String buildSheetNo(
            Instant now,
            String buyerUserId,
            String merchantId,
            long payableCents,
            List<SelectionRequestDTO> sorted) {
        var sb = new StringBuilder();
        sb.append(buyerUserId).append('|').append(merchantId).append('|').append(payableCents);
        for (SelectionRequestDTO sel : sorted) {
            sb.append('|').append(sel.listingId()).append(':').append(sel.quantity());
        }
        String digest = runtime.security().hash(sb.toString());
        String suffix = digest.length() >= 8 ? digest.substring(0, 8).toUpperCase(Locale.ROOT) : digest;
        return "BAP-" + SHEET_DATE.format(now) + "-" + suffix;
    }

    private static String buildCopySummary(
            String sheetNo,
            String supplierLegalName,
            String buyerOrgName,
            DeliveryMethod deliveryMethod,
            List<LineDTO> lines,
            long goodsCents,
            long discountCents,
            long freightCents,
            long payableCents,
            long tierSavedCents,
            long exTaxCents,
            long taxCents,
            String mixedBatchNote) {
        var sb = new StringBuilder();
        sb.append("【采购预算报批单】").append(sheetNo).append('\n');
        sb.append("供应商：").append(supplierLegalName).append('\n');
        if (!buyerOrgName.isEmpty()) {
            sb.append("采购单位：").append(buyerOrgName).append('\n');
        }
        sb.append("交付方式：").append(deliveryMethod == DeliveryMethod.PICKUP ? "买家自提" : "物流发货").append('\n');
        sb.append("明细清单：\n");
        for (LineDTO line : lines) {
            sb.append("- ").append(line.title());
            if (line.skuCode() != null && !line.skuCode().isBlank()) {
                sb.append("（").append(line.skuCode()).append("）");
            }
            sb.append(" x ").append(line.quantity()).append(line.unit())
                    .append("，单价 ").append(formatYuan(line.unitPriceCents()))
                    .append("，小计 ").append(formatYuan(line.lineGoodsCents()))
                    .append('\n');
        }
        sb.append("货品小计：").append(formatYuan(goodsCents));
        if (discountCents > 0L) {
            sb.append("｜优惠：-").append(formatYuan(discountCents));
        }
        sb.append("｜运费：").append(formatYuan(freightCents)).append('\n');
        sb.append("预计应付总额（含13%税）：").append(formatYuan(payableCents)).append('\n');
        sb.append("不含税金额：").append(formatYuan(exTaxCents))
                .append("｜税额（13%）：").append(formatYuan(taxCents)).append('\n');
        if (tierSavedCents > 0L) {
            sb.append("阶梯/议价节省：").append(formatYuan(tierSavedCents)).append('\n');
        }
        if (!mixedBatchNote.isEmpty()) {
            sb.append("混批说明：").append(mixedBatchNote).append('\n');
        }
        sb.append("注：本报批单为未锁库只读试算结果，不锁定库存与价格，最终以提交订单为准。");
        return sb.toString();
    }

    private static String formatYuan(long cents) {
        long abs = Math.abs(cents);
        String sign = cents < 0 ? "-" : "";
        long yuan = abs / 100L;
        long fen = abs % 100L;
        return sign + "¥" + yuan + "." + (fen < 10 ? "0" + fen : String.valueOf(fen));
    }
}
