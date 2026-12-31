package com.yifulu.market.cases.catalog;

import com.yifulu.market.api.dto.catalog.AssetLineRequestDTO;
import com.yifulu.market.api.dto.catalog.BulkListingImportRequestDTO;
import com.yifulu.market.api.dto.catalog.BulkListingImportRowResultDTO;
import com.yifulu.market.api.dto.catalog.ClearanceImportRowDTO;
import com.yifulu.market.api.dto.catalog.DisclosureRequestDTO;
import com.yifulu.market.api.dto.catalog.TierRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleImportRowDTO;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.FlawHotspot;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 商品与清仓资产清单批量导入用例服务（{@code listing.batchImport}）。
 *
 * <ul>
 *   <li>单次导入严格限制 {@code 1..50} 行，全面防御 null 列表/元素/字段（绝不抛 500 NPE）；</li>
 *   <li>{@code dryRun=true} 仅在只读事务内完成商家激活态、类目白名单、店内 SKU/资产编号唯一性、图片凭证归属与领域不变式预检，不落库；</li>
 *   <li>{@code dryRun=false} 在单事务内全量校验并原子创建 {@code PENDING_REVIEW} 状态的挂牌与库存记录，任何一行失败整批回滚。</li>
 * </ul>
 */
@Service
public class BulkCatalogImportCases {
    public static final int MAX_BATCH_ROWS = 50;

    @AggregateCode("BulkListingImport")
    public record BulkListingImportResult(
            String id,
            String merchantId,
            String scene,
            boolean dryRun,
            int totalRows,
            int validRows,
            int createdCount,
            List<String> createdListingIds,
            List<BulkListingImportRowResultDTO> results) {}

    private record PreparedWholesale(WholesaleOffer offer, int stock, int rowIndex) {}

    private record PreparedClearance(ClearanceLot lot, int rowIndex) {}

    private record BatchImportPrefetch(
            Map<String, Category> categories,
            Map<String, MixedBatchPolicy> mixedPolicies,
            CommandValidation.ProductImageBatchContext imageBatch) {}

    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public BulkCatalogImportCases(CaseSupport support) {
        this(support, support, support, support);
    }

    @Autowired
    public BulkCatalogImportCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public BulkListingImportResult batchImport(Actor actor, String key, BulkListingImportRequestDTO command) {
        Checks.notNull(command, "COMMAND");
        String merchantId = Checks.text(command.merchantId(), "MERCHANT", 80);
        MarketScene scene = MarketScene.parse(command.scene());
        validateRowListsEnvelope(scene, command);

        String requiredPermission = scene == MarketScene.WHOLESALE
                ? PermissionCatalog.MERCHANT_WHOLESALE_CREATE
                : PermissionCatalog.MERCHANT_CLEARANCE_CREATE;

        if (command.dryRun()) {
            return runtime.readOnly(tx -> {
                Merchant merchant = authorizeAndCheckMerchant(tx, actor, merchantId, scene, requiredPermission);
                if (scene == MarketScene.WHOLESALE) {
                    return dryRunWholesale(tx, actor, merchant, command.wholesaleRows());
                }
                return dryRunClearance(tx, actor, merchant, command.clearanceRows());
            });
        }

        return commandKernel.write(
                actor,
                CommandId.LISTING_BATCH_IMPORT,
                key,
                command,
                BulkListingImportResult.class,
                BulkListingImportResult::id,
                BulkListingImportResult::merchantId,
                tx -> authorizeAndCheckMerchant(tx, actor, merchantId, scene, requiredPermission),
                tx -> executeFormalImport(tx, actor, merchantId, scene, command),
                null);
    }

    private void validateRowListsEnvelope(MarketScene scene, BulkListingImportRequestDTO command) {
        if (command.wholesaleRows() != null) {
            for (WholesaleImportRowDTO row : command.wholesaleRows()) {
                require(row != null, CatalogErrorCode.INVALID_BULK_IMPORT);
            }
        }
        if (command.clearanceRows() != null) {
            for (ClearanceImportRowDTO row : command.clearanceRows()) {
                require(row != null, CatalogErrorCode.INVALID_BULK_IMPORT);
            }
        }
        if (scene == MarketScene.WHOLESALE) {
            List<WholesaleImportRowDTO> rows = command.wholesaleRows();
            require(rows != null && !rows.isEmpty(), CatalogErrorCode.INVALID_BULK_IMPORT);
            require(rows.size() <= MAX_BATCH_ROWS, CatalogErrorCode.BULK_IMPORT_LIMIT_EXCEEDED);
        } else {
            List<ClearanceImportRowDTO> rows = command.clearanceRows();
            require(rows != null && !rows.isEmpty(), CatalogErrorCode.INVALID_BULK_IMPORT);
            require(rows.size() <= MAX_BATCH_ROWS, CatalogErrorCode.BULK_IMPORT_LIMIT_EXCEEDED);
        }
    }

    private Merchant authorizeAndCheckMerchant(
            ReadRepository tx,
            Actor actor,
            String merchantId,
            MarketScene scene,
            String requiredPermission) {
        Merchant merchant = authorization.merchant(tx, actor, merchantId, requiredPermission);
        CommandValidation validation = runtime.validation();
        validation.requireSceneEnabled(scene.name());
        require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
        validation.requireSellerTypeAllowed(merchant.sellerType());
        return merchant;
    }

    private BulkListingImportResult dryRunWholesale(
            ReadRepository tx, Actor actor, Merchant merchant, List<WholesaleImportRowDTO> rows) {
        Set<String> existingSkus = tx.findExistingNormalizedWholesaleSkus(merchant.id(), collectCandidateSkus(rows));
        BatchImportPrefetch prefetch = prefetchWholesaleBatch(tx, actor, merchant.id(), rows);
        Set<String> seenInBatch = new HashSet<>();
        var results = new ArrayList<BulkListingImportRowResultDTO>(rows.size());
        int validCount = 0;

        for (int i = 0; i < rows.size(); i++) {
            int rowIndex = i + 1;
            WholesaleImportRowDTO row = rows.get(i);
            String rawSku = safeTrim(row.skuCode());
            String rawTitle = safeTrim(row.title());
            try {
                WholesaleOffer offer = validateAndBuildWholesale(
                        merchant, row, "preview-" + rowIndex, existingSkus, seenInBatch, prefetch);
                seenInBatch.add(normalizeCode(offer.skuCode()));
                validCount++;
                results.add(new BulkListingImportRowResultDTO(
                        rowIndex, true, "", offer.skuCode(), offer.title(), "", ""));
            } catch (BusinessException ex) {
                results.add(new BulkListingImportRowResultDTO(
                        rowIndex, false, "", rawSku, rawTitle, ex.code(), describeError(ex.code())));
            }
        }
        return new BulkListingImportResult(
                "",
                merchant.id(),
                MarketScene.WHOLESALE.name(),
                true,
                rows.size(),
                validCount,
                0,
                List.of(),
                List.copyOf(results));
    }

    private BulkListingImportResult dryRunClearance(
            ReadRepository tx, Actor actor, Merchant merchant, List<ClearanceImportRowDTO> rows) {
        Set<String> existingAssets = tx.findExistingNormalizedClearanceAssetRefs(
                merchant.id(), collectCandidateAssetRefs(rows));
        BatchImportPrefetch prefetch = prefetchClearanceBatch(tx, actor, merchant.id(), rows);
        Set<String> seenInBatch = new HashSet<>();
        var results = new ArrayList<BulkListingImportRowResultDTO>(rows.size());
        int validCount = 0;

        for (int i = 0; i < rows.size(); i++) {
            int rowIndex = i + 1;
            ClearanceImportRowDTO row = rows.get(i);
            String primaryAssetRef = firstAssetRef(row);
            String rawTitle = safeTrim(row.title());
            try {
                ClearanceLot lot = validateAndBuildClearance(
                        merchant, row, "preview-" + rowIndex, existingAssets, seenInBatch, prefetch);
                for (ClearanceLot.AssetLine asset : lot.assets()) {
                    seenInBatch.add(normalizeCode(asset.assetRef()));
                }
                validCount++;
                results.add(new BulkListingImportRowResultDTO(
                        rowIndex, true, "", primaryAssetRef, lot.title(), "", ""));
            } catch (BusinessException ex) {
                results.add(new BulkListingImportRowResultDTO(
                        rowIndex, false, "", primaryAssetRef, rawTitle, ex.code(), describeError(ex.code())));
            }
        }
        return new BulkListingImportResult(
                "",
                merchant.id(),
                MarketScene.CLEARANCE.name(),
                true,
                rows.size(),
                validCount,
                0,
                List.of(),
                List.copyOf(results));
    }

    private BulkListingImportResult executeFormalImport(
            Repository tx,
            Actor actor,
            String merchantId,
            MarketScene scene,
            BulkListingImportRequestDTO command) {
        runtime.validation().requireSceneEnabled(scene.name());
        Merchant merchant = tx.getForUpdate(Merchant.class, merchantId);
        require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
        runtime.validation().requireSellerTypeAllowed(merchant.sellerType());

        String batchId = runtime.id("imp");
        if (scene == MarketScene.WHOLESALE) {
            return commitWholesaleBatch(tx, actor, merchant, batchId, command.wholesaleRows());
        }
        return commitClearanceBatch(tx, actor, merchant, batchId, command.clearanceRows());
    }

    private BulkListingImportResult commitWholesaleBatch(
            Repository tx,
            Actor actor,
            Merchant merchant,
            String batchId,
            List<WholesaleImportRowDTO> rows) {
        Set<String> existingSkus = tx.findExistingNormalizedWholesaleSkus(merchant.id(), collectCandidateSkus(rows));
        BatchImportPrefetch prefetch = prefetchWholesaleBatch(tx, actor, merchant.id(), rows);
        Set<String> seenInBatch = new HashSet<>();
        var prepared = new ArrayList<PreparedWholesale>(rows.size());

        for (int i = 0; i < rows.size(); i++) {
            int rowIndex = i + 1;
            WholesaleImportRowDTO row = rows.get(i);
            WholesaleOffer offer = validateAndBuildWholesale(
                    merchant, row, runtime.id("off"), existingSkus, seenInBatch, prefetch);
            seenInBatch.add(normalizeCode(offer.skuCode()));
            prepared.add(new PreparedWholesale(offer, row.stock(), rowIndex));
        }

        var createdIds = new ArrayList<String>(prepared.size());
        var createdOffers = new ArrayList<WholesaleOffer>(prepared.size());
        var results = new ArrayList<BulkListingImportRowResultDTO>(prepared.size());
        for (PreparedWholesale item : prepared) {
            WholesaleOffer offer = item.offer();
            tx.save(new InventoryItem(offer.id(), 0, offer.merchantId(), item.stock(), 0, 0, true), -1);
            tx.save(offer, -1);
            createdOffers.add(offer);
            createdIds.add(offer.id());
            results.add(new BulkListingImportRowResultDTO(
                    item.rowIndex(), true, offer.id(), offer.skuCode(), offer.title(), "", ""));
        }
        eventJournal.emitAll(tx, actor, OutboxEventType.WHOLESALE_OFFER_SUBMITTED, createdOffers);
        return new BulkListingImportResult(
                batchId,
                merchant.id(),
                MarketScene.WHOLESALE.name(),
                false,
                rows.size(),
                prepared.size(),
                createdIds.size(),
                List.copyOf(createdIds),
                List.copyOf(results));
    }

    private BulkListingImportResult commitClearanceBatch(
            Repository tx,
            Actor actor,
            Merchant merchant,
            String batchId,
            List<ClearanceImportRowDTO> rows) {
        Set<String> existingAssets = tx.findExistingNormalizedClearanceAssetRefs(
                merchant.id(), collectCandidateAssetRefs(rows));
        BatchImportPrefetch prefetch = prefetchClearanceBatch(tx, actor, merchant.id(), rows);
        Set<String> seenInBatch = new HashSet<>();
        var prepared = new ArrayList<PreparedClearance>(rows.size());

        for (int i = 0; i < rows.size(); i++) {
            int rowIndex = i + 1;
            ClearanceImportRowDTO row = rows.get(i);
            ClearanceLot lot = validateAndBuildClearance(
                    merchant, row, runtime.id("lot"), existingAssets, seenInBatch, prefetch);
            for (ClearanceLot.AssetLine asset : lot.assets()) {
                seenInBatch.add(normalizeCode(asset.assetRef()));
            }
            prepared.add(new PreparedClearance(lot, rowIndex));
        }

        var createdIds = new ArrayList<String>(prepared.size());
        var createdLots = new ArrayList<ClearanceLot>(prepared.size());
        var results = new ArrayList<BulkListingImportRowResultDTO>(prepared.size());
        for (PreparedClearance item : prepared) {
            ClearanceLot lot = item.lot();
            tx.save(new InventoryItem(lot.id(), 0, lot.merchantId(), lot.sellableUnits(), 0, 0, false), -1);
            tx.save(lot, -1);
            createdLots.add(lot);
            createdIds.add(lot.id());
            String primaryRef = lot.assets().get(0).assetRef();
            results.add(new BulkListingImportRowResultDTO(
                    item.rowIndex(), true, lot.id(), primaryRef, lot.title(), "", ""));
        }
        eventJournal.emitAll(tx, actor, OutboxEventType.CLEARANCE_LISTING_SUBMITTED, createdLots);
        return new BulkListingImportResult(
                batchId,
                merchant.id(),
                MarketScene.CLEARANCE.name(),
                false,
                rows.size(),
                prepared.size(),
                createdIds.size(),
                List.copyOf(createdIds),
                List.copyOf(results));
    }

    private BatchImportPrefetch prefetchWholesaleBatch(
            ReadRepository tx, Actor actor, String merchantId, List<WholesaleImportRowDTO> rows) {
        var categoryCodes = new LinkedHashSet<String>();
        var mixedGroupIds = new LinkedHashSet<String>();
        var imageIds = new LinkedHashSet<String>();
        for (WholesaleImportRowDTO row : rows) {
            if (row == null) {
                continue;
            }
            if (row.category() != null && !row.category().isBlank()) {
                categoryCodes.add(row.category().strip());
            }
            if (row.mixedGroupId() != null && !row.mixedGroupId().isBlank()) {
                mixedGroupIds.add(row.mixedGroupId().strip());
            }
            if (row.images() != null) {
                for (String img : row.images()) {
                    if (img != null && !img.isBlank()) {
                        imageIds.add(img.strip());
                    }
                }
            }
        }
        Map<String, Category> categories = CommandValidation.prefetchCategoryHierarchy(tx, categoryCodes);
        Map<String, MixedBatchPolicy> mixedPolicies = mixedGroupIds.isEmpty()
                ? Map.of()
                : tx.findAll(MixedBatchPolicy.class, mixedGroupIds);
        CommandValidation.ProductImageBatchContext imageBatch = runtime.validation()
                .openProductImageBatch(tx, actor, merchantId, imageIds);
        return new BatchImportPrefetch(categories, mixedPolicies, imageBatch);
    }

    private BatchImportPrefetch prefetchClearanceBatch(
            ReadRepository tx, Actor actor, String merchantId, List<ClearanceImportRowDTO> rows) {
        var categoryCodes = new LinkedHashSet<String>();
        var imageIds = new LinkedHashSet<String>();
        for (ClearanceImportRowDTO row : rows) {
            if (row == null) {
                continue;
            }
            if (row.category() != null && !row.category().isBlank()) {
                categoryCodes.add(row.category().strip());
            }
            if (row.disclosure() != null && row.disclosure().images() != null) {
                for (String img : row.disclosure().images()) {
                    if (img != null && !img.isBlank()) {
                        imageIds.add(img.strip());
                    }
                }
            }
        }
        Map<String, Category> categories = CommandValidation.prefetchCategoryHierarchy(tx, categoryCodes);
        CommandValidation.ProductImageBatchContext imageBatch = runtime.validation()
                .openProductImageBatch(tx, actor, merchantId, imageIds);
        return new BatchImportPrefetch(categories, Map.of(), imageBatch);
    }

    private WholesaleOffer validateAndBuildWholesale(
            Merchant merchant,
            WholesaleImportRowDTO row,
            String offerId,
            Set<String> existingSkus,
            Set<String> seenInBatch,
            BatchImportPrefetch prefetch) {
        require(row != null, CatalogErrorCode.INVALID_BULK_IMPORT);
        String skuCode = Checks.text(row.skuCode(), "SKU", 80);
        String normalizedSku = normalizeCode(skuCode);
        require(!existingSkus.contains(normalizedSku) && !seenInBatch.contains(normalizedSku),
                WholesaleErrorCode.DUPLICATE_SKU);

        String spuId = (row.spuId() == null || row.spuId().isBlank())
                ? skuCode
                : Checks.text(row.spuId(), "SPU", 80);
        String title = Checks.text(row.title(), "TITLE", 160);
        String category = Checks.text(row.category(), "CATEGORY", 80);
        String unit = Checks.text(row.unit(), "UNIT", 30);
        Checks.qty(row.minOrderQty());
        Checks.qty(row.purchaseStep());

        merchant.sell(category);
        runtime.validation().requireCategory(prefetch.categories(), category, MarketScene.WHOLESALE.name());
        require(row.stock() >= 0 && row.stock() <= 1_000_000, TradeErrorCode.INVALID_STOCK);

        List<WholesaleOffer.Tier> tiers = mapTiers(row.tiers());
        Set<DeliveryMethod> methods = mapDeliveryMethods(row.deliveryMethods());
        Checks.amount(row.deliveryFeeCents());
        String description = Checks.text(row.description(), "DESCRIPTION", 3000);
        List<String> images = validateImageIds(prefetch.imageBatch(), row.images());
        Map<String, String> specs = sanitizeSpecs(row.specs());
        String mixedGroupId = row.mixedGroupId() == null ? "" : row.mixedGroupId().strip();
        if (!mixedGroupId.isEmpty()) {
            var policy = prefetch.mixedPolicies().get(mixedGroupId);
            if (policy == null) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            require(policy.merchantId().equals(merchant.id()), WholesaleErrorCode.MIXED_GROUP_MISMATCH);
            if (policy.thresholdTypeEnum().isQuantity()) {
                require(policy.quantityUnit().equals(unit), WholesaleErrorCode.MIXED_UNIT_MISMATCH);
            }
        }

        return new WholesaleOffer(
                offerId,
                0,
                merchant.id(),
                spuId,
                skuCode,
                title,
                category,
                unit,
                row.minOrderQty(),
                row.purchaseStep(),
                tiers,
                mixedGroupId,
                methods,
                row.deliveryFeeCents(),
                description,
                images,
                specs,
                FulfillmentMode.COMPANY_WAREHOUSE,
                "",
                "",
                null);
    }

    private ClearanceLot validateAndBuildClearance(
            Merchant merchant,
            ClearanceImportRowDTO row,
            String lotId,
            Set<String> existingAssets,
            Set<String> seenInBatch,
            BatchImportPrefetch prefetch) {
        require(row != null, CatalogErrorCode.INVALID_BULK_IMPORT);
        String title = Checks.text(row.title(), "TITLE", 160);
        String category = Checks.text(row.category(), "CATEGORY", 80);
        ClearanceSaleMode saleMode = ClearanceSaleMode.parse(row.saleMode());

        merchant.sell(category);
        runtime.validation().requireCategory(prefetch.categories(), category, MarketScene.CLEARANCE.name());

        List<ClearanceLot.AssetLine> assets = mapAssetLines(row.assets());
        for (ClearanceLot.AssetLine asset : assets) {
            String normalizedRef = normalizeCode(asset.assetRef());
            require(!existingAssets.contains(normalizedRef) && !seenInBatch.contains(normalizedRef),
                    CatalogErrorCode.DUPLICATE_ASSET);
        }

        Checks.amount(row.priceCents());
        require(row.priceCents() > 0, SharedDomainErrorCode.PRICE_MUST_BE_POSITIVE);
        require(row.expiresAt() != null, CommonErrorCode.INVALID_INSTANT);
        require(runtime.now().isBefore(row.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);

        Disclosure disclosure = buildDisclosure(prefetch.imageBatch(), row.disclosure());
        Set<DeliveryMethod> methods = mapDeliveryMethods(row.deliveryMethods());
        Checks.amount(row.deliveryFeeCents());

        return new ClearanceLot(
                lotId,
                0,
                merchant.id(),
                title,
                category,
                saleMode.name(),
                assets,
                row.priceCents(),
                row.negotiable(),
                disclosure,
                methods,
                row.deliveryFeeCents(),
                row.expiresAt(),
                FulfillmentMode.COMPANY_WAREHOUSE,
                "",
                "",
                null);
    }

    private List<WholesaleOffer.Tier> mapTiers(List<TierRequestDTO> rawTiers) {
        require(rawTiers != null && !rawTiers.isEmpty() && rawTiers.size() <= 30, WholesaleErrorCode.INVALID_TIERS);
        var mapped = new ArrayList<WholesaleOffer.Tier>(rawTiers.size());
        for (TierRequestDTO tier : rawTiers) {
            require(tier != null, WholesaleErrorCode.INVALID_TIERS);
            mapped.add(new WholesaleOffer.Tier(tier.threshold(), tier.unitPriceCents()));
        }
        return mapped;
    }

    private List<ClearanceLot.AssetLine> mapAssetLines(List<AssetLineRequestDTO> rawAssets) {
        require(rawAssets != null && !rawAssets.isEmpty() && rawAssets.size() <= 100,
                CatalogErrorCode.INVALID_ASSET_LINES);
        var mapped = new ArrayList<ClearanceLot.AssetLine>(rawAssets.size());
        for (AssetLineRequestDTO asset : rawAssets) {
            require(asset != null, CatalogErrorCode.INVALID_ASSET_LINES);
            mapped.add(new ClearanceLot.AssetLine(
                    asset.assetRef(), asset.name(), asset.quantity(), asset.unit(), asset.allocatedPriceCents()));
        }
        return mapped;
    }

    private Disclosure buildDisclosure(
            CommandValidation.ProductImageBatchContext imageBatch, DisclosureRequestDTO raw) {
        require(raw != null, CatalogErrorCode.INVALID_CONDITION);
        List<String> images = validateImageIds(imageBatch, raw.images());
        List<FlawHotspot> hotspots = raw.flawHotspots() == null
                ? List.of()
                : raw.flawHotspots().stream()
                        .map(h -> {
                            require(h != null, CatalogErrorCode.INVALID_CONDITION);
                            return new FlawHotspot(
                                    h.id(), h.xPct(), h.yPct(), h.grade(), h.part(), h.note(), h.evidenceId());
                        })
                        .toList();
        try {
            return new Disclosure(
                    raw.condition(),
                    raw.defects(),
                    raw.manufactureYear(),
                    raw.publicLocation(),
                    images,
                    raw.handoverTerms(),
                    raw.afterSalesTerms(),
                    raw.policyVersion(),
                    raw.ownershipDeclaration(),
                    hotspots);
        } catch (NullPointerException ex) {
            throw new BusinessException(CatalogErrorCode.INVALID_CONDITION);
        }
    }

    private Set<DeliveryMethod> mapDeliveryMethods(Set<com.yifulu.market.api.dto.common.DeliveryMethod> rawMethods) {
        require(rawMethods != null && !rawMethods.isEmpty(), CommonErrorCode.INVALID_DELIVERY);
        var mapped = new LinkedHashSet<DeliveryMethod>(rawMethods.size());
        for (com.yifulu.market.api.dto.common.DeliveryMethod method : rawMethods) {
            require(method != null, CommonErrorCode.INVALID_DELIVERY);
            mapped.add(DeliveryMethod.valueOf(method.name()));
        }
        return mapped;
    }

    private List<String> validateImageIds(
            CommandValidation.ProductImageBatchContext imageBatch, List<String> rawImages) {
        require(rawImages != null && !rawImages.isEmpty() && rawImages.size() <= 12,
                SharedDomainErrorCode.IMAGES_REQUIRED);
        var cleaned = new ArrayList<String>(rawImages.size());
        for (String img : rawImages) {
            cleaned.add(Checks.text(img, "IMAGE_ID", 100));
        }
        imageBatch.validate(cleaned);
        return cleaned;
    }

    private static Map<String, String> sanitizeSpecs(Map<String, String> rawSpecs) {
        if (rawSpecs == null || rawSpecs.isEmpty()) {
            return Map.of();
        }
        require(rawSpecs.size() <= 10, WholesaleErrorCode.TOO_MANY_SPECS);
        var normalized = new TreeMap<String, String>();
        rawSpecs.forEach((k, v) -> normalized.put(
                Checks.text(k, "SPEC_NAME", 40),
                Checks.text(v, "SPEC_VALUE", 80)));
        return Collections.unmodifiableMap(normalized);
    }

    private static Set<String> collectCandidateSkus(List<WholesaleImportRowDTO> rows) {
        var candidates = new LinkedHashSet<String>(rows.size());
        for (WholesaleImportRowDTO row : rows) {
            if (row == null) {
                continue;
            }
            String normalized = normalizeCode(row.skuCode());
            if (!normalized.isEmpty()) {
                candidates.add(normalized);
            }
        }
        return candidates;
    }

    private static Set<String> collectCandidateAssetRefs(List<ClearanceImportRowDTO> rows) {
        var candidates = new LinkedHashSet<String>();
        for (ClearanceImportRowDTO row : rows) {
            if (row == null || row.assets() == null) {
                continue;
            }
            for (AssetLineRequestDTO asset : row.assets()) {
                if (asset == null) {
                    continue;
                }
                String normalized = normalizeCode(asset.assetRef());
                if (!normalized.isEmpty()) {
                    candidates.add(normalized);
                }
            }
        }
        return candidates;
    }

    private static String firstAssetRef(ClearanceImportRowDTO row) {
        if (row == null || row.assets() == null || row.assets().isEmpty() || row.assets().get(0) == null) {
            return "";
        }
        return safeTrim(row.assets().get(0).assetRef());
    }

    private static String normalizeCode(String raw) {
        return raw == null ? "" : raw.strip().toUpperCase(Locale.ROOT);
    }

    private static String safeTrim(String raw) {
        return raw == null ? "" : raw.strip();
    }

    static String describeError(String code) {
        if (code == null || code.isBlank()) {
            return "商品字段校验未通过，请检查价格、库存、类目、成色及必填项格式";
        }
        return switch (code.strip()) {
            case "DUPLICATE_SKU" -> "店内 SKU 编码已存在或批次内重复";
            case "DUPLICATE_ASSET" -> "店内清仓资产编号已存在或批次内重复";
            case "BULK_IMPORT_LIMIT_EXCEEDED" -> "单次批量导入最多支持 50 行，请分批导入";
            case "INVALID_BULK_IMPORT" -> "批量导入行数据不完整或格式不正确";
            case "CATEGORY_NOT_ALLOWED", "CATEGORY_NOT_APPROVED", "CATEGORY_NOT_ENABLED", "INVALID_CATEGORY",
                    "INVALID_CATEGORY_CODE" ->
                "类目未开通或不在商家经营白名单内";
            case "IMAGES_REQUIRED", "EVIDENCE_REQUIRED", "EVIDENCE_NOT_FOUND", "WRONG_EVIDENCE_PURPOSE",
                    "INVALID_EVIDENCE_PURPOSE", "EVIDENCE_NOT_OWNED", "INVALID_IMAGE_ID", "INVALID_IMAGE" ->
                "商品图片凭证缺失、无权使用或图片用途类型不匹配";
            case "NOT_FOUND" -> "关联的图片凭证或规则记录不存在或无权使用";
            case "FORBIDDEN" -> "当前账号无权使用所选凭证或执行该导入操作";
            case "FIRST_TIER_MUST_START_AT_ONE", "TIERS_NOT_STRICTLY_INCREASING", "TIER_PRICE_INCREASE",
                    "INVALID_TIERS" ->
                "阶梯价格配置不合法（首档须从 1 开始，数量递增且单价不升）";
            case "INVALID_CONDITION", "INVALID_DISCLOSURE", "MISSING_DISCLOSURE" ->
                "清仓成色枚举无效或披露信息不完整（仅支持全新尾货、展示样机、二手设备、混合资产或其他）";
            case "INVALID_STOCK" -> "初始库存须为 0 至 1000000 之间的整数";
            case "INVALID_AMOUNT", "PRICE_MUST_BE_POSITIVE", "INVALID_DELIVERY_FEE" -> "商品单价或运费金额无效，请填写合法金额";
            case "INVALID_QUANTITY", "INVALID_PURCHASE_STEP", "BELOW_MINIMUM" -> "起批量、加购步长或资产数量须为合法正整数";
            case "INVALID_TITLE" -> "商品标题不能为空且长度不能超过 160 个字符";
            case "INVALID_SKU" -> "SKU 编码不能为空且长度不能超过 80 个字符";
            case "INVALID_SPU" -> "SPU 编码长度不能超过 80 个字符";
            case "INVALID_UNIT" -> "计量单位不能为空且长度不能超过 30 个字符";
            case "INVALID_DESCRIPTION" -> "商品描述不能为空且长度不能超过 3000 个字符";
            case "INVALID_DELIVERY" -> "请至少配置一种有效的交付方式（快递发货或到店自提）";
            case "INVALID_SALE_MODE" -> "清仓销售模式无效（仅支持按件零售或整批打包）";
            case "INVALID_ASSET_LINES", "INVALID_ASSETS", "INVALID_ASSET_REF", "INVALID_ASSET_NAME" ->
                "清仓资产明细、资产编号或名称不完整";
            case "PIECE_REQUIRES_HOMOGENEOUS_ASSET" -> "按件清仓模式仅允许包含 1 条同质资产明细";
            case "INVALID_DEFECTS", "INVALID_LOCATION", "INVALID_HANDOVER_TERMS", "INVALID_AFTERSALES_TERMS",
                    "INVALID_POLICY_VERSION", "INVALID_OWNERSHIP_DECLARATION", "INVALID_YEAR" ->
                "清仓瑕疵、所在地、交接或售后披露信息不完整或格式无效";
            case "LISTING_EXPIRED", "INVALID_INSTANT", "MISSING_EXPIRY" -> "清仓截止有效期格式无效或必须晚于当前时间";
            case "TOO_MANY_SPECS", "INVALID_SPEC_NAME", "INVALID_SPEC_VALUE" -> "商品规格属性最多 10 项，且属性名和属性值不能为空";
            case "MIXED_GROUP_MISMATCH", "MIXED_UNIT_MISMATCH" -> "所选混批规则不属于当前店铺或计量单位不匹配";
            case "MERCHANT_NOT_ACTIVE" -> "当前店铺未处于正常营业状态，暂不可导入商品";
            default -> "商品字段校验未通过，请检查价格、库存、类目、成色及必填项格式";
        };
    }
}
