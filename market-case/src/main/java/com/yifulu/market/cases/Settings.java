package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.util.Arrays;
import java.util.Collections;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 工程默认值不等于经营方批准；liveMode 时禁止 TEST 资金及不完整批准配置。 */
public record Settings(boolean liveMode, Set<String> categories, boolean bankTransferEnabled,
        boolean testPaymentEnabled,
        String fundsApprovalRef, String categoryApprovalRef, Duration reservationTtl, Duration quoteTtl,
        Duration afterSalesReviewTtl, Duration bankReservationTtl, Duration bankVoucherUploadTtl,
        Set<MarketScene> enabledScenes, Set<SellerType> allowedSellerTypes, boolean pcStorefrontEnabled,
        String bankAccountName, String bankOpenBranch, String bankAccountNo) {
    public Settings {
        categories = Set.copyOf(categories);
        if (categories.isEmpty())
            throw new IllegalArgumentException("categories");
        if (liveMode && (testPaymentEnabled || fundsApprovalRef == null || fundsApprovalRef.isBlank()
                || categoryApprovalRef == null || categoryApprovalRef.isBlank()))
            throw new IllegalArgumentException("Production approval gate not satisfied");
        bankAccountName = bankAccountName == null ? "" : bankAccountName.strip();
        bankOpenBranch = bankOpenBranch == null ? "" : bankOpenBranch.strip();
        bankAccountNo = bankAccountNo == null ? "" : bankAccountNo.strip();
        if (liveMode && bankTransferEnabled
                && (bankAccountName.isEmpty() || bankOpenBranch.isEmpty() || bankAccountNo.isEmpty()))
            throw new IllegalArgumentException(
                    "LIVE_MODE=true with BANK_TRANSFER_ENABLED=true requires non-blank BANK_ACCOUNT_NAME, BANK_OPEN_BRANCH, and BANK_ACCOUNT_NO");
        bankReservationTtl = bankReservationTtl == null ? Duration.ofHours(72) : bankReservationTtl;
        bankVoucherUploadTtl = bankVoucherUploadTtl == null ? Duration.ofHours(24) : bankVoucherUploadTtl;
        if (reservationTtl.isZero() || reservationTtl.isNegative() || quoteTtl.isZero() || quoteTtl.isNegative()
                || bankReservationTtl.isZero() || bankReservationTtl.isNegative()
                || bankVoucherUploadTtl.isZero() || bankVoucherUploadTtl.isNegative())
            throw new IllegalArgumentException("TTL");
        if (enabledScenes == null || enabledScenes.isEmpty())
            throw new IllegalArgumentException("enabledScenes");
        enabledScenes = Set.copyOf(enabledScenes);
        if (allowedSellerTypes == null || allowedSellerTypes.isEmpty())
            throw new IllegalArgumentException("allowedSellerTypes");
        allowedSellerTypes = Set.copyOf(allowedSellerTypes);
    }
    public Settings(boolean liveMode, Set<String> categories, boolean bankTransferEnabled,
            boolean testPaymentEnabled,
            String fundsApprovalRef, String categoryApprovalRef, Duration reservationTtl, Duration quoteTtl,
            Duration afterSalesReviewTtl, Duration bankReservationTtl, Duration bankVoucherUploadTtl,
            Set<MarketScene> enabledScenes, Set<SellerType> allowedSellerTypes, boolean pcStorefrontEnabled) {
        this(liveMode, categories, bankTransferEnabled, testPaymentEnabled, fundsApprovalRef, categoryApprovalRef,
                reservationTtl, quoteTtl, afterSalesReviewTtl, bankReservationTtl, bankVoucherUploadTtl,
                enabledScenes, allowedSellerTypes, pcStorefrontEnabled, "", "", "");
    }
    public Settings(boolean liveMode, Set<String> categories, boolean bankTransferEnabled,
            boolean testPaymentEnabled,
            String fundsApprovalRef, String categoryApprovalRef, Duration reservationTtl, Duration quoteTtl,
            Duration afterSalesReviewTtl, Duration bankReservationTtl, Duration bankVoucherUploadTtl) {
        this(liveMode, categories, bankTransferEnabled, testPaymentEnabled, fundsApprovalRef, categoryApprovalRef,
                reservationTtl, quoteTtl, afterSalesReviewTtl, bankReservationTtl, bankVoucherUploadTtl,
                EnumSet.allOf(MarketScene.class), EnumSet.allOf(SellerType.class), true, "", "", "");
    }
    public Settings(boolean liveMode, Set<String> categories, boolean bankTransferEnabled,
            boolean testPaymentEnabled,
            String fundsApprovalRef, String categoryApprovalRef, Duration reservationTtl, Duration quoteTtl,
            Duration afterSalesReviewTtl, Duration bankReservationTtl,
            Set<MarketScene> enabledScenes, Set<SellerType> allowedSellerTypes, boolean pcStorefrontEnabled) {
        this(liveMode, categories, bankTransferEnabled, testPaymentEnabled, fundsApprovalRef, categoryApprovalRef,
                reservationTtl, quoteTtl, afterSalesReviewTtl, bankReservationTtl, Duration.ofHours(24),
                enabledScenes, allowedSellerTypes, pcStorefrontEnabled);
    }
    public Settings(boolean liveMode, Set<String> categories, boolean bankTransferEnabled,
            boolean testPaymentEnabled,
            String fundsApprovalRef, String categoryApprovalRef, Duration reservationTtl, Duration quoteTtl,
            Duration afterSalesReviewTtl, Duration bankReservationTtl) {
        this(liveMode, categories, bankTransferEnabled, testPaymentEnabled, fundsApprovalRef, categoryApprovalRef,
                reservationTtl, quoteTtl, afterSalesReviewTtl, bankReservationTtl, Duration.ofHours(24));
    }
    public Settings(boolean liveMode, Set<String> categories, boolean bankTransferEnabled,
            boolean testPaymentEnabled,
            String fundsApprovalRef, String categoryApprovalRef, Duration reservationTtl, Duration quoteTtl,
            Duration afterSalesReviewTtl) {
        this(liveMode, categories, bankTransferEnabled, testPaymentEnabled, fundsApprovalRef, categoryApprovalRef,
                reservationTtl, quoteTtl, afterSalesReviewTtl, Duration.ofHours(72), Duration.ofHours(24));
    }
    public static Settings local() {
        return new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true, "LOCAL_TEST_ONLY",
                "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5), Duration.ofDays(7),
                Duration.ofHours(72), Duration.ofHours(24),
                EnumSet.allOf(MarketScene.class), EnumSet.allOf(SellerType.class), true);
    }
    public static Set<MarketScene> parseScenes(String raw) {
        if (raw == null || raw.isBlank())
            throw new IllegalArgumentException("ENABLED_SCENES must not be empty");
        var out = EnumSet.noneOf(MarketScene.class);
        for (String token : raw.split(",")) {
            if (token.isBlank())
                continue;
            try {
                out.add(MarketScene.parse(token.strip()));
            } catch (BusinessException ex) {
                throw new IllegalArgumentException("Invalid ENABLED_SCENES token: " + token.strip(), ex);
            }
        }
        if (out.isEmpty())
            throw new IllegalArgumentException("ENABLED_SCENES must not be empty");
        return Set.copyOf(out);
    }
    public static Set<SellerType> parseSellerTypes(String raw) {
        if (raw == null || raw.isBlank())
            throw new IllegalArgumentException("ALLOWED_SELLER_TYPES must not be empty");
        var out = EnumSet.noneOf(SellerType.class);
        for (String token : raw.split(",")) {
            if (token.isBlank())
                continue;
            try {
                out.add(SellerType.parse(token.strip()));
            } catch (BusinessException ex) {
                throw new IllegalArgumentException("Invalid ALLOWED_SELLER_TYPES token: " + token.strip(), ex);
            }
        }
        if (out.isEmpty())
            throw new IllegalArgumentException("ALLOWED_SELLER_TYPES must not be empty");
        return Set.copyOf(out);
    }
    public boolean isSceneEnabled(MarketScene scene) {
        return scene != null && enabledScenes.contains(scene);
    }
    public boolean isSceneEnabled(String scene) {
        return isSceneEnabled(MarketScene.parse(scene));
    }
    public boolean isSellerTypeAllowed(SellerType sellerType) {
        return sellerType != null && allowedSellerTypes.contains(sellerType);
    }
    public List<String> enabledSceneNames() {
        return Arrays.stream(MarketScene.values()).filter(enabledScenes::contains).map(Enum::name).toList();
    }
    public List<String> allowedSellerTypeNames() {
        return Arrays.stream(SellerType.values()).filter(allowedSellerTypes::contains).map(Enum::name).toList();
    }
    public Map<String, Object> bankPayeeDisclosure() {
        if (!bankTransferEnabled)
            return null;
        boolean hasConfigured = !bankAccountName.isEmpty() && !bankOpenBranch.isEmpty() && !bankAccountNo.isEmpty();
        var out = new LinkedHashMap<String, Object>(4);
        if (liveMode) {
            out.put("accountName", bankAccountName);
            out.put("bankBranch", bankOpenBranch);
            out.put("accountNo", bankAccountNo);
            out.put("simulated", false);
        } else if (hasConfigured) {
            out.put("accountName", bankAccountName);
            out.put("bankBranch", bankOpenBranch);
            out.put("accountNo", bankAccountNo);
            out.put("simulated", false);
        } else {
            out.put("accountName", "浙江易富路自营供应链有限公司（演示沙箱户）");
            out.put("bankBranch", "招商银行杭州萧山支行（模拟）");
            out.put("accountNo", "5719 0000 8888 0001");
            out.put("simulated", true);
        }
        return Collections.unmodifiableMap(out);
    }
}
