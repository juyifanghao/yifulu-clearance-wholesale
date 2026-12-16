package com.yifulu.market.api.dto.operations;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.List;
import java.util.Map;

/** 系统健康探测与公开功能开关响应（对应 {@code GET /api/health}）。 */
public record HealthResponseDTO(
        String status,
        String storageStatus,
        String diskStatus,
        String schedulerStatus,
        boolean liveMode,
        boolean testPayments,
        boolean bankTransfer,
        BankPayeeDTO bankPayee,
        boolean wechatLogin,
        boolean wechatPayments,
        boolean wechatPaySimulator,
        String wechatPayMode,
        boolean wechatShippingUpload,
        boolean wechatShippingSimulator,
        String wechatShippingMode,
        String logisticsTrackingProvider,
        boolean logisticsTrackingConfigured,
        String waybillProvider,
        boolean waybillConfigured,
        List<String> enabledScenes,
        List<String> allowedSellerTypes,
        boolean pcStorefrontEnabled,
        String siteNotice,
        Long bankDualCheckThresholdCents,
        Map<String, String> wechatSubscribeTemplates) implements HttpData {
    public HealthResponseDTO {
        wechatSubscribeTemplates = wechatSubscribeTemplates == null
                ? Map.of()
                : Map.copyOf(wechatSubscribeTemplates);
    }

    public HealthResponseDTO(
            String status, String storageStatus, String diskStatus, String schedulerStatus,
            boolean liveMode, boolean testPayments, boolean bankTransfer, BankPayeeDTO bankPayee,
            boolean wechatLogin, boolean wechatPayments, boolean wechatPaySimulator, String wechatPayMode,
            boolean wechatShippingUpload, boolean wechatShippingSimulator, String wechatShippingMode,
            String logisticsTrackingProvider, boolean logisticsTrackingConfigured,
            String waybillProvider, boolean waybillConfigured,
            List<String> enabledScenes, List<String> allowedSellerTypes, boolean pcStorefrontEnabled,
            String siteNotice, Long bankDualCheckThresholdCents) {
        this(status, storageStatus, diskStatus, schedulerStatus, liveMode, testPayments, bankTransfer, bankPayee,
                wechatLogin, wechatPayments, wechatPaySimulator, wechatPayMode, wechatShippingUpload,
                wechatShippingSimulator, wechatShippingMode, logisticsTrackingProvider, logisticsTrackingConfigured,
                waybillProvider, waybillConfigured, enabledScenes, allowedSellerTypes, pcStorefrontEnabled,
                siteNotice, bankDualCheckThresholdCents, Map.of());
    }

    public HealthResponseDTO(
            String status, String storageStatus, String diskStatus, String schedulerStatus,
            boolean liveMode, boolean testPayments, boolean bankTransfer, BankPayeeDTO bankPayee,
            boolean wechatLogin, boolean wechatPayments, boolean wechatPaySimulator, String wechatPayMode,
            boolean wechatShippingUpload, boolean wechatShippingSimulator, String wechatShippingMode,
            String logisticsTrackingProvider, boolean logisticsTrackingConfigured,
            String waybillProvider, boolean waybillConfigured,
            List<String> enabledScenes, List<String> allowedSellerTypes, boolean pcStorefrontEnabled) {
        this(status, storageStatus, diskStatus, schedulerStatus, liveMode, testPayments, bankTransfer, bankPayee,
                wechatLogin, wechatPayments, wechatPaySimulator, wechatPayMode, wechatShippingUpload,
                wechatShippingSimulator, wechatShippingMode, logisticsTrackingProvider, logisticsTrackingConfigured,
                waybillProvider, waybillConfigured, enabledScenes, allowedSellerTypes, pcStorefrontEnabled, null,
                null, Map.of());
    }

    public record BankPayeeDTO(
            String accountName,
            String bankBranch,
            String accountNo,
            boolean simulated) implements HttpData {}
}
