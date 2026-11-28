package com.yifulu.market.infrastructure.config;

import java.util.Map;

public record WechatPayAccountConfig(String key, String merchantId, String payeeRef, String mode, String appId,
        String spAppId,
        String mchId, String subMchId, String merchantSerial, String privateKeyFile,
        String apiV3KeyEnv, Map<String, String> trustedPublicKeyFiles,
        String paymentNotifyUrl, String refundNotifyUrl, String approvalReference) {}
