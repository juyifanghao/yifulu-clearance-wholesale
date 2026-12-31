package com.yifulu.market.cases.shared;

import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 可复用的业务前置条件，不提供事务或命令执行能力。 */
public final class CommandValidation {
    private final AccessPolicy access;
    private final Settings settings;
    private final EvidenceStore evidenceStore;

    public CommandValidation(AccessPolicy access, Settings settings) {
        this(access, settings, null);
    }

    public CommandValidation(AccessPolicy access, Settings settings, EvidenceStore evidenceStore) {
        this.access = access;
        this.settings = settings;
        this.evidenceStore = evidenceStore;
    }

    public boolean categoryAllowed(ReadRepository tx, String code, String scene) {
        if (code == null || code.isBlank()) {
            return false;
        }
        String currentCode = code.strip();
        var visited = new HashSet<String>();
        boolean firstLevel = true;
        while (!currentCode.isEmpty()) {
            if (!visited.add(currentCode)) {
                return false;
            }
            var persisted = tx.find(Category.class, currentCode);
            if (persisted.isPresent()) {
                var cat = persisted.get();
                boolean allowed = firstLevel && scene != null ? cat.supportsScene(scene) : cat.enabled();
                if (!allowed) {
                    return false;
                }
                currentCode = cat.parentCode();
            } else {
                return settings.categories().contains(currentCode);
            }
            firstLevel = false;
        }
        return true;
    }

    /** 批量预取类目及其完整父链，消除多行校验时的逐行类目点查 N+1。 */
    public static Map<String, Category> prefetchCategoryHierarchy(
            ReadRepository tx, Collection<String> initialCodes) {
        if (initialCodes == null || initialCodes.isEmpty()) {
            return Map.of();
        }
        var pending = new LinkedHashSet<String>();
        for (String code : initialCodes) {
            if (code != null && !code.isBlank()) {
                pending.add(code.strip());
            }
        }
        if (pending.isEmpty()) {
            return Map.of();
        }
        var loadedAll = new LinkedHashMap<String, Category>();
        var visited = new HashSet<String>();
        while (!pending.isEmpty()) {
            visited.addAll(pending);
            Map<String, Category> batch = tx.findAll(Category.class, pending);
            loadedAll.putAll(batch);
            var nextPending = new LinkedHashSet<String>();
            for (Category category : batch.values()) {
                String parent = category.parentCode();
                if (parent != null && !parent.isBlank() && !visited.contains(parent.strip())) {
                    nextPending.add(parent.strip());
                }
            }
            pending = nextPending;
        }
        return Collections.unmodifiableMap(loadedAll);
    }

    public boolean categoryAllowed(Map<String, Category> prefetchedCategories, String code, String scene) {
        if (code == null || code.isBlank()) {
            return false;
        }
        String currentCode = code.strip();
        var visited = new HashSet<String>();
        boolean firstLevel = true;
        while (!currentCode.isEmpty()) {
            if (!visited.add(currentCode)) {
                return false;
            }
            Category cat = prefetchedCategories == null ? null : prefetchedCategories.get(currentCode);
            if (cat != null) {
                boolean allowed = firstLevel && scene != null ? cat.supportsScene(scene) : cat.enabled();
                if (!allowed) {
                    return false;
                }
                currentCode = cat.parentCode();
            } else {
                return settings.categories().contains(currentCode);
            }
            firstLevel = false;
        }
        return true;
    }

    public void requireCategory(ReadRepository tx, String code, String scene) {
        require(categoryAllowed(tx, code, scene), MerchantErrorCode.CATEGORY_NOT_ALLOWED);
    }

    public void requireCategory(Map<String, Category> prefetchedCategories, String code, String scene) {
        require(categoryAllowed(prefetchedCategories, code, scene), MerchantErrorCode.CATEGORY_NOT_ALLOWED);
    }

    public void requireSceneEnabled(String scene) {
        MarketScene parsed = MarketScene.parse(scene);
        require(settings.isSceneEnabled(parsed), CommonErrorCode.SCENE_NOT_ENABLED);
    }

    public void requireSellerTypeAllowed(SellerType sellerType) {
        require(settings.isSellerTypeAllowed(sellerType), CommonErrorCode.SELLER_TYPE_NOT_ENABLED);
    }

    public void evidence(ReadRepository tx, Actor actor, List<String> ids) {
        require(ids != null && !ids.isEmpty() && ids.size() <= 8, SharedDomainErrorCode.EVIDENCE_REQUIRED);
        EvidenceStore store = Objects.requireNonNull(evidenceStore, "evidenceStore");
        Map<String, Evidence> loaded = store.findByIds(ids);
        for (String id : ids) {
            Evidence evidence = requireLoadedEvidence(loaded, id);
            access.owner(actor, evidence.ownerId());
        }
    }

    public void productImages(ReadRepository tx, Actor actor, List<String> ids) {
        require(ids != null && !ids.isEmpty() && ids.size() <= 8, SharedDomainErrorCode.EVIDENCE_REQUIRED);
        EvidenceStore store = Objects.requireNonNull(evidenceStore, "evidenceStore");
        Map<String, Evidence> loaded = store.findByIds(ids);
        for (String id : ids) {
            Evidence evidence = requireLoadedEvidence(loaded, id);
            access.owner(actor, evidence.ownerId());
        }
        for (String id : ids) {
            require(requireLoadedEvidence(loaded, id).purposeEnum().isProduct(),
                    OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
        }
    }

    /** 校验商家级商品图片凭证：放行上传者本人、同商家成员上传或已绑定当前商家商品/店铺的 PRODUCT 凭证；跨商家或非 PRODUCT 凭证严格返回 404。 */
    public void productImages(ReadRepository tx, Actor actor, String merchantId, List<String> ids) {
        productImages(tx, actor, merchantId, ids, Set.of());
    }

    public void productImages(
            ReadRepository tx,
            Actor actor,
            String merchantId,
            List<String> ids,
            Collection<String> existingImageIds) {
        require(ids != null && !ids.isEmpty() && ids.size() <= 8, SharedDomainErrorCode.EVIDENCE_REQUIRED);
        ProductImageBatchContext batch = openProductImageBatch(tx, actor, merchantId, ids);
        batch.validate(ids, existingImageIds);
    }

    /** 打开批量商品图片校验上下文：单次批量预取全部候选图片凭证，跨账号绑定检查延迟且至多全扫店铺商品一次。 */
    public ProductImageBatchContext openProductImageBatch(
            ReadRepository tx, Actor actor, String merchantId, Collection<String> candidateEvidenceIds) {
        EvidenceStore store = Objects.requireNonNull(evidenceStore, "evidenceStore");
        var initialQueriedIds = new HashSet<String>();
        if (candidateEvidenceIds != null) {
            for (String id : candidateEvidenceIds) {
                if (id != null && !id.isBlank()) {
                    initialQueriedIds.add(id.strip());
                }
            }
        }
        Map<String, Evidence> preloaded = initialQueriedIds.isEmpty()
                ? Map.of()
                : store.findByIds(initialQueriedIds);
        return new ProductImageBatchContext(tx, actor, merchantId, preloaded, initialQueriedIds);
    }

    public final class ProductImageBatchContext {
        private final ReadRepository tx;
        private final Actor actor;
        private final String merchantId;
        private final Map<String, Evidence> loadedEvidences;
        private final Set<String> queriedIds;
        private Boolean actorIsMerchantMember;
        private Map<String, Boolean> memberUserCache;
        private Set<String> boundMerchantEvidenceIds;

        private ProductImageBatchContext(
                ReadRepository tx,
                Actor actor,
                String merchantId,
                Map<String, Evidence> loadedEvidences,
                Set<String> queriedIds) {
            this.tx = tx;
            this.actor = actor;
            this.merchantId = merchantId;
            this.loadedEvidences = new HashMap<>(loadedEvidences);
            this.queriedIds = new HashSet<>(queriedIds);
        }

        public void validate(List<String> ids) {
            validate(ids, Set.of());
        }

        public void validate(List<String> ids, Collection<String> existingImageIds) {
            require(ids != null && !ids.isEmpty() && ids.size() <= 8, SharedDomainErrorCode.EVIDENCE_REQUIRED);
            var missing = new LinkedHashSet<String>();
            for (String id : ids) {
                if (id != null && !id.isBlank()) {
                    String normalized = id.strip();
                    if (!queriedIds.contains(normalized) && !loadedEvidences.containsKey(normalized)) {
                        missing.add(normalized);
                    }
                }
            }
            if (!missing.isEmpty()) {
                queriedIds.addAll(missing);
                loadedEvidences.putAll(Objects.requireNonNull(evidenceStore, "evidenceStore").findByIds(missing));
            }
            for (String id : ids) {
                Evidence evidence = requireLoadedEvidence(loadedEvidences, id);
                boolean ownerMatch = actor != null && evidence.ownerId().equals(actor.userId());
                if (!ownerMatch) {
                    if (actorIsMerchantMember == null) {
                        actorIsMerchantMember = merchantId != null
                                && !merchantId.isBlank()
                                && access.isMerchantMember(tx, actor, merchantId);
                    }
                    boolean merchantSharedProduct = actorIsMerchantMember
                            && evidence.purposeEnum().isProduct()
                            && ((existingImageIds != null && existingImageIds.contains(evidence.id()))
                                    || isCachedMerchantMemberUser(evidence.ownerId())
                                    || isBoundToMerchantCached(evidence.id()));
                    require(merchantSharedProduct, CommonErrorCode.NOT_FOUND);
                }
                require(evidence.purposeEnum().isProduct(), OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
            }
        }

        private boolean isCachedMerchantMemberUser(String ownerId) {
            if (memberUserCache == null) {
                memberUserCache = new HashMap<>();
            }
            return memberUserCache.computeIfAbsent(
                    ownerId, uid -> access.isMerchantMemberUser(tx, uid, merchantId));
        }

        private boolean isBoundToMerchantCached(String evidenceId) {
            if (merchantId == null || merchantId.isBlank() || evidenceId == null || evidenceId.isBlank()) {
                return false;
            }
            if (boundMerchantEvidenceIds == null) {
                boundMerchantEvidenceIds = loadMerchantBoundEvidenceIds(tx, merchantId);
            }
            return boundMerchantEvidenceIds.contains(evidenceId);
        }
    }

    private static Evidence requireLoadedEvidence(Map<String, Evidence> loaded, String id) {
        if (id == null || id.isBlank()) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        Evidence evidence = loaded.get(id.strip());
        if (evidence == null) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        return evidence;
    }

    private static Set<String> loadMerchantBoundEvidenceIds(ReadRepository tx, String merchantId) {
        var bound = new HashSet<String>();
        tx.find(Storefront.class, merchantId)
                .map(Storefront::logoRef)
                .filter(ref -> ref != null && !ref.isBlank())
                .ifPresent(bound::add);
        String cursor = null;
        do {
            var offers = tx.query(WholesaleOffer.class, new Repository.Query(null, merchantId, null, cursor, 100));
            for (var offer : offers) {
                bound.addAll(offer.images());
            }
            cursor = offers.size() == 100 ? offers.get(offers.size() - 1).id() : null;
        } while (cursor != null);
        cursor = null;
        do {
            var lots = tx.query(ClearanceLot.class, new Repository.Query(null, merchantId, null, cursor, 100));
            for (var lot : lots) {
                bound.addAll(lot.disclosure().images());
            }
            cursor = lots.size() == 100 ? lots.get(lots.size() - 1).id() : null;
        } while (cursor != null);
        return bound;
    }

    /** 判断 PRODUCT 凭证是否已绑定至指定商家的店铺 Logo、批发商品或清仓批次。 */
    public static boolean isProductEvidenceBoundToMerchant(ReadRepository tx, String merchantId, String evidenceId) {
        if (merchantId == null || merchantId.isBlank() || evidenceId == null || evidenceId.isBlank()) {
            return false;
        }
        var storefront = tx.find(Storefront.class, merchantId);
        if (storefront.isPresent() && evidenceId.equals(storefront.get().logoRef())) {
            return true;
        }
        String cursor = null;
        do {
            var offers = tx.query(WholesaleOffer.class, new Repository.Query(null, merchantId, null, cursor, 100));
            for (var offer : offers) {
                if (offer.images().contains(evidenceId)) {
                    return true;
                }
            }
            cursor = offers.size() == 100 ? offers.get(offers.size() - 1).id() : null;
        } while (cursor != null);
        cursor = null;
        do {
            var lots = tx.query(ClearanceLot.class, new Repository.Query(null, merchantId, null, cursor, 100));
            for (var lot : lots) {
                if (lot.disclosure().images().contains(evidenceId)) {
                    return true;
                }
            }
            cursor = lots.size() == 100 ? lots.get(lots.size() - 1).id() : null;
        } while (cursor != null);
        return false;
    }

    public Supplier requireActiveDropshipSupplier(
            ReadRepository tx, String merchantId, FulfillmentMode fulfillmentMode, String supplierId) {
        if (fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP) {
            return null;
        }
        Supplier supplier = tx.find(Supplier.class, supplierId)
                .orElseThrow(() -> new BusinessException(MerchantErrorCode.SUPPLIER_DISABLED));
        require(supplier.merchantId().equals(merchantId) && supplier.active(), MerchantErrorCode.SUPPLIER_DISABLED);
        return supplier;
    }

    public Supplier requireActiveDropshipSupplier(
            Map<String, Supplier> prefetchedSuppliers,
            String merchantId,
            FulfillmentMode fulfillmentMode,
            String supplierId) {
        if (fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP) {
            return null;
        }
        Supplier supplier = (prefetchedSuppliers == null || supplierId == null)
                ? null
                : prefetchedSuppliers.get(supplierId);
        if (supplier == null) {
            throw new BusinessException(MerchantErrorCode.SUPPLIER_DISABLED);
        }
        require(supplier.merchantId().equals(merchantId) && supplier.active(), MerchantErrorCode.SUPPLIER_DISABLED);
        return supplier;
    }
}
