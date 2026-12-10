package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import java.util.Locale;

/**
 * 商家收款主体（{@code payeeRef}）唯一占位守卫。
 *
 * <p>在营（ACTIVE）与暂停（SUSPENDED）商家共同占据规范化后的 {@code payeeRef}
 * （去首尾空白 + {@link Locale#ROOT} 大写摘要），由底层 {@code unique_claim} 唯一键实现 O(1) 并发防重。
 */
final class MerchantPayeeBindings {
    static final String NAMESPACE = "merchantPayee";

    private MerchantPayeeBindings() {
    }

    static String claimKey(SecurityPort security, String rawPayeeRef) {
        return security.hash(rawPayeeRef.strip().toUpperCase(Locale.ROOT));
    }

    static void claim(Repository tx, SecurityPort security, String normalizedPayeeRef, String merchantId) {
        tx.claim(NAMESPACE, claimKey(security, normalizedPayeeRef), merchantId);
    }
}
