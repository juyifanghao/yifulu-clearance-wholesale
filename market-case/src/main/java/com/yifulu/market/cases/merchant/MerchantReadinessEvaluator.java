package com.yifulu.market.cases.merchant;

import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantReadiness;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import java.util.List;
import java.util.Objects;

/**
 * 商家经营就绪度实时计算器：结合 {@link Merchant#state()}、{@link Merchant#payeeRef()}、
 * {@link WechatPayPort} 与运行环境收款开关（银行对公 / 沙箱测试支付）派生权威经营就绪状态与缺失待办项。
 */
public final class MerchantReadinessEvaluator {
    public record Result(MerchantReadiness state, List<String> missingItems) {
        public Result {
            Objects.requireNonNull(state, "state");
            missingItems = missingItems == null ? List.of() : List.copyOf(missingItems);
        }
    }

    private MerchantReadinessEvaluator() {
    }

    public static Result evaluate(Merchant merchant, Settings settings, WechatPayPort wechatPayPort) {
        Objects.requireNonNull(merchant, "merchant");
        return switch (merchant.stateEnum()) {
            case APPLIED -> new Result(MerchantReadiness.APPLIED, List.of("等待平台审核入驻资质"));
            case REJECTED -> new Result(MerchantReadiness.REJECTED, List.of("入驻申请已驳回，需修正资质后重新提交"));
            case SUSPENDED -> new Result(MerchantReadiness.SUSPENDED, List.of("店铺已暂停经营"));
            case ACTIVE -> evaluateActive(merchant, settings, wechatPayPort);
        };
    }

    private static Result evaluateActive(Merchant merchant, Settings settings, WechatPayPort wechatPayPort) {
        boolean hasPayeeRef = merchant.payeeRef() != null && !merchant.payeeRef().isBlank();
        if (!hasPayeeRef) {
            return new Result(
                    MerchantReadiness.APPROVED_PENDING_PAYEE,
                    List.of("尚未绑定合规收款账户引用（payeeRef）"));
        }
        if (settings == null) {
            return new Result(MerchantReadiness.READY_FOR_TRADE, List.of());
        }
        boolean wechatSuspended = wechatPayPort != null
                && wechatPayPort.payeeSuspended(merchant.id(), merchant.payeeRef());
        boolean testAvailable = !settings.liveMode() && settings.testPaymentEnabled();
        boolean bankAvailable = settings.bankTransferEnabled() && merchant.selfOperated();
        boolean wechatEnabled = wechatPayPort != null && wechatPayPort.enabled();
        boolean wechatAvailable = wechatEnabled
                && !wechatSuspended
                && wechatPayPort.configured(merchant.id(), merchant.payeeRef());
        if (wechatSuspended && !testAvailable && !bankAvailable) {
            return new Result(
                    MerchantReadiness.PAYEE_SUSPENDED,
                    List.of("收款通道证书失效或已被支付机构停用/熔断"));
        }
        if (testAvailable || bankAvailable || wechatAvailable) {
            return new Result(MerchantReadiness.READY_FOR_TRADE, List.of());
        }
        if (wechatEnabled) {
            return new Result(
                    MerchantReadiness.APPROVED_PENDING_PAYEE,
                    List.of("尚未完成微信支付收款账户绑定与密钥配置"));
        }
        return new Result(
                MerchantReadiness.PAYEE_SUSPENDED,
                List.of("当前环境无可用支付收款通道或通道已熔断"));
    }
}
