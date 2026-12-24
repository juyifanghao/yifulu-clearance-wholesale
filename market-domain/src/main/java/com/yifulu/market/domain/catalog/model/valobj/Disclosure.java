package com.yifulu.market.domain.catalog.model.valobj;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.OmitIfEmpty;
import java.util.List;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;
/** 成交时冻结；images 为已审核公开图片引用，不包含经营证照或私人地址；含权属与合法处置声明及可选瑕疵坐标点位。 */
public record Disclosure(String condition, String defects, Integer manufactureYear, String publicLocation,
        List<String> images, String handoverTerms, String afterSalesTerms, String policyVersion,
        String ownershipDeclaration, @OmitIfEmpty List<FlawHotspot> flawHotspots) {
    public Disclosure {
        Objects.requireNonNull(condition, "condition");
        condition = DisclosureCondition.parse(condition).name();
        Checks.text(defects, "DEFECTS", 2000);
        Checks.text(publicLocation, "LOCATION", 200);
        require(images != null && !images.isEmpty() && images.size() <= 12, SharedDomainErrorCode.IMAGES_REQUIRED);
        images = List.copyOf(images);
        images.forEach(x -> Checks.text(x, "IMAGE", 200));
        Checks.text(handoverTerms, "HANDOVER_TERMS", 2000);
        Checks.text(afterSalesTerms, "AFTERSALES_TERMS", 2000);
        Checks.text(policyVersion, "POLICY_VERSION", 80);
        if (manufactureYear != null)
            require(manufactureYear >= 1900 && manufactureYear <= 2100, CatalogErrorCode.INVALID_YEAR);
        ownershipDeclaration = ownershipDeclaration == null || ownershipDeclaration.isBlank()
                ? "商家承诺对处置资产享有合法处分权且无权属争议"
                : Checks.text(ownershipDeclaration, "OWNERSHIP_DECLARATION", 500);
        if (flawHotspots == null || flawHotspots.isEmpty()) {
            flawHotspots = List.of();
        } else {
            require(flawHotspots.size() <= FlawHotspot.MAX_COUNT, CommonErrorCode.INVALID_ARGUMENT);
            for (FlawHotspot hotspot : flawHotspots) {
                require(hotspot != null, CommonErrorCode.INVALID_ARGUMENT);
            }
            flawHotspots = List.copyOf(flawHotspots);
        }
    }
    public Disclosure(String condition, String defects, Integer manufactureYear, String publicLocation,
            List<String> images, String handoverTerms, String afterSalesTerms, String policyVersion,
            String ownershipDeclaration) {
        this(condition, defects, manufactureYear, publicLocation, images, handoverTerms, afterSalesTerms, policyVersion,
                ownershipDeclaration, List.of());
    }
    public Disclosure(String condition, String defects, Integer manufactureYear, String publicLocation,
            List<String> images, String handoverTerms, String afterSalesTerms, String policyVersion) {
        this(condition, defects, manufactureYear, publicLocation, images, handoverTerms, afterSalesTerms, policyVersion,
                null, List.of());
    }
    public DisclosureCondition conditionEnum() {
        return DisclosureCondition.parse(condition);
    }
}
