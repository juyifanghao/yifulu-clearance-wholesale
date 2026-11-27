package com.yifulu.market.cases;
import java.time.Duration;
import java.util.*;
/** 工程默认值不等于经营方批准；liveMode 时禁止 TEST 资金及不完整批准配置。 */
public record Settings(boolean liveMode, Set<String> categories, boolean bankTransferEnabled,
        boolean testPaymentEnabled,
        String fundsApprovalRef, String categoryApprovalRef, Duration reservationTtl, Duration quoteTtl,
        Duration afterSalesReviewTtl, Duration bankReservationTtl, Duration bankVoucherUploadTtl) {
    public Settings {
        categories = Set.copyOf(categories);
        if (categories.isEmpty())
            throw new IllegalArgumentException("categories");
        if (liveMode && (testPaymentEnabled || fundsApprovalRef == null || fundsApprovalRef.isBlank()
                || categoryApprovalRef == null || categoryApprovalRef.isBlank()))
            throw new IllegalArgumentException("Production approval gate not satisfied");
        bankReservationTtl = bankReservationTtl == null ? Duration.ofHours(72) : bankReservationTtl;
        bankVoucherUploadTtl = bankVoucherUploadTtl == null ? Duration.ofHours(24) : bankVoucherUploadTtl;
        if (reservationTtl.isZero() || reservationTtl.isNegative() || quoteTtl.isZero() || quoteTtl.isNegative()
                || bankReservationTtl.isZero() || bankReservationTtl.isNegative()
                || bankVoucherUploadTtl.isZero() || bankVoucherUploadTtl.isNegative())
            throw new IllegalArgumentException("TTL");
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
                Duration.ofHours(72), Duration.ofHours(24));
    }
}
