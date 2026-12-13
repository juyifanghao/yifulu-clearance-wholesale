package com.yifulu.market.domain.operations.model.valobj;

import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * 微信订阅消息领域通知模板映射（纯领域常量与事件路由，不绑定外部微信网关 SDK）。
 * 覆盖议价回复、订单发货、自提备货就绪、售后审核/裁决结果四类高频异步交易事件。
 */
public enum WechatSubscriptionTemplate {
    QUOTATION_ISSUED(
            "QUOTATION_ISSUED",
            "议价报价已回复通知",
            "tpl_quotation_issued",
            "WECHAT_TPL_QUOTATION_ISSUED",
            Set.of("QUOTATION_ISSUED", OutboxEventType.CLEARANCE_QUOTE_ISSUED.eventCode())), SHIPMENT_CREATED(
                    "SHIPMENT_CREATED",
                    "订单已发货通知",
                    "tpl_shipment_created",
                    "WECHAT_TPL_SHIPMENT_CREATED",
                    Set.of("SHIPMENT_CREATED", OutboxEventType.GOODS_SHIPPED.eventCode())), PICKUP_PREPARED(
                            "PICKUP_PREPARED",
                            "自提备货就绪通知",
                            "tpl_pickup_prepared",
                            "WECHAT_TPL_PICKUP_PREPARED",
                            Set.of("PICKUP_PREPARED", OutboxEventType.PICKUP_PREPARED.eventCode())), AFTERSALES_RESULT(
                                    "AFTERSALES_RESULT",
                                    "售后审核与裁决结果通知",
                                    "tpl_aftersales_result",
                                    "WECHAT_TPL_AFTERSALES_RESULT",
                                    Set.of(
                                            "AFTERSALES_OPENED",
                                            "AFTERSALES_APPROVED",
                                            "AFTERSALES_REJECTED",
                                            "AFTERSALES_CLOSED",
                                            "AFTERSALES_RESULT",
                                            OutboxEventType.AFTER_SALES_OPENED.eventCode(),
                                            OutboxEventType.AFTER_SALES_APPROVED.eventCode(),
                                            OutboxEventType.AFTER_SALES_REJECTED.eventCode(),
                                            OutboxEventType.AFTER_SALES_CLOSED.eventCode()));

    private static final Map<String, WechatSubscriptionTemplate> BY_EVENT_CODE;

    static {
        var index = new HashMap<String, WechatSubscriptionTemplate>();
        for (WechatSubscriptionTemplate template : values()) {
            for (String code : template.eventCodes) {
                index.put(code.toUpperCase(Locale.ROOT), template);
            }
        }
        BY_EVENT_CODE = Collections.unmodifiableMap(index);
    }

    private final String templateKey;
    private final String displayTitle;
    private final String defaultTemplateId;
    private final String envTemplateIdKey;
    private final Set<String> eventCodes;

    WechatSubscriptionTemplate(
            String templateKey,
            String displayTitle,
            String defaultTemplateId,
            String envTemplateIdKey,
            Set<String> eventCodes) {
        this.templateKey = templateKey;
        this.displayTitle = displayTitle;
        this.defaultTemplateId = defaultTemplateId;
        this.envTemplateIdKey = envTemplateIdKey;
        this.eventCodes = Set.copyOf(eventCodes);
    }

    public String templateKey() {
        return templateKey;
    }

    public String displayTitle() {
        return displayTitle;
    }

    public String defaultTemplateId() {
        return defaultTemplateId;
    }

    public String envTemplateIdKey() {
        return envTemplateIdKey;
    }

    public Set<String> eventCodes() {
        return eventCodes;
    }

    public static Optional<WechatSubscriptionTemplate> resolve(String eventCode) {
        if (eventCode == null || eventCode.isBlank()) {
            return Optional.empty();
        }
        String normalized = eventCode.strip().toUpperCase(Locale.ROOT);
        WechatSubscriptionTemplate exact = BY_EVENT_CODE.get(normalized);
        if (exact != null) {
            return Optional.of(exact);
        }
        if (normalized.startsWith("AFTERSALES_") || normalized.startsWith("AFTERSALES")) {
            return Optional.of(AFTERSALES_RESULT);
        }
        return Optional.empty();
    }
}
