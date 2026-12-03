package com.yifulu.market.cases;

import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.types.BusinessException;
import java.util.HashSet;
import java.util.List;
import static com.yifulu.market.types.BusinessException.require;

/** 可复用的业务前置条件，不提供事务或命令执行能力。 */
public final class CommandValidation {
    private final AccessPolicy access;
    private final Settings settings;

    public CommandValidation(AccessPolicy access, Settings settings) {
        this.access = access;
        this.settings = settings;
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

    public void requireCategory(ReadRepository tx, String code, String scene) {
        require(categoryAllowed(tx, code, scene), MerchantErrorCode.CATEGORY_NOT_ALLOWED);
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
        for (String id : ids) {
            access.owner(actor, tx.get(Evidence.class, id));
        }
    }

    public void productImages(ReadRepository tx, Actor actor, List<String> ids) {
        evidence(tx, actor, ids);
        for (String id : ids) {
            require(tx.get(Evidence.class, id).purposeEnum().isProduct(), OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
        }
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
}
