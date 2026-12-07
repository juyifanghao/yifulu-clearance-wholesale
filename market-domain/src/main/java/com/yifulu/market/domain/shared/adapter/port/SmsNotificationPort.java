package com.yifulu.market.domain.shared.adapter.port;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;

/**
 * 云无关模板短信发送领域端口。
 *
 * <p>设计约束：
 * <ul>
 *   <li>本端口位于 {@code domain.shared}，严格保持纯 JDK 17、确定性与单向依赖，不引入具体业务子域与网络/框架依赖；</li>
 *   <li>任何异常消息、返回值与 {@code toString()} 严禁回显明文手机号、验证码参数或云厂商访问密钥。</li>
 * </ul>
 */
public interface SmsNotificationPort {

    /** 中国大陆 11 位手机号校验规则。 */
    Pattern CN_MOBILE_PATTERN = Pattern.compile("^1[3-9]\\d{9}$");

    /** 用于防御性检测脱敏字段中是否残留 11 位连续手机号的模式。 */
    Pattern RAW_MOBILE_DETECTOR = Pattern.compile("(?<!\\d)1[3-9]\\d{9}(?!\\d)");

    /**
     * 校验手机号格式合法性；异常消息绝不回显原始手机号。
     *
     * @param phoneNumber 待发送的 11 位手机号
     * @return 去除首尾空白后的标准 11 位手机号
     */
    static String validatePhoneNumber(String phoneNumber) {
        if (phoneNumber == null || phoneNumber.isBlank()) {
            throw new IllegalArgumentException("手机号不能为空");
        }
        String normalized = phoneNumber.strip();
        if (!CN_MOBILE_PATTERN.matcher(normalized).matches()) {
            throw new IllegalArgumentException("手机号格式非法");
        }
        return normalized;
    }

    /**
     * 对手机号做不可逆前 3 后 4 掩码脱敏（例如 {@code 138****5678}）。
     *
     * @param phoneNumber 原始手机号
     * @return 掩码后的脱敏摘要
     */
    static String maskPhoneNumber(String phoneNumber) {
        if (phoneNumber == null) {
            return "***";
        }
        String trimmed = phoneNumber.strip();
        if (trimmed.length() != 11) {
            return "***";
        }
        return trimmed.substring(0, 3) + "****" + trimmed.substring(7);
    }

    /**
     * 将任意文本中可能混入的 11 位手机号替换为掩码，防止下游错误回显导致 PII 泄露。
     *
     * @param rawText 原始文本
     * @return 脱敏后的安全文本
     */
    static String redactPhoneNumbers(String rawText) {
        if (rawText == null || rawText.isEmpty()) {
            return "";
        }
        return RAW_MOBILE_DETECTOR.matcher(rawText)
                .replaceAll(match -> maskPhoneNumber(match.group()));
    }

    /**
     * 模板短信发送命令值对象。
     *
     * @param phoneNumber 接收手机号（仅用于发送通道，{@link #toString()} 强制掩码）
     * @param signName 短信签名名称（已审核通过的阿里云签名）
     * @param templateCode 短信模板编码
     * @param templateParams 模板占位符参数映射（不可变键值均为字符串）
     * @param outId 请求幂等键（用于下游回执关联与防重放）
     */
    record SmsSendCommand(
            String phoneNumber,
            String signName,
            String templateCode,
            Map<String, String> templateParams,
            String outId) {

        public SmsSendCommand {
            phoneNumber = validatePhoneNumber(phoneNumber);
            signName = requireCleanText(signName, "signName", 64);
            templateCode = requireCleanText(templateCode, "templateCode", 64);
            outId = requireCleanText(outId, "outId", 128);
            templateParams = copyTemplateParams(templateParams);
        }

        /** 返回前 3 后 4 掩码后的脱敏手机号。 */
        public String maskedPhoneNumber() {
            return maskPhoneNumber(phoneNumber);
        }

        /** 脱敏摘要输出：严禁回显明文手机号或模板参数值（如验证码）。 */
        @Override
        public String toString() {
            return "SmsSendCommand{"
                    + "maskedPhoneNumber='" + maskedPhoneNumber() + '\''
                    + ", signName='" + signName + '\''
                    + ", templateCode='" + templateCode + '\''
                    + ", templateParamKeys=" + templateParams.keySet()
                    + ", outId='" + outId + '\''
                    + '}';
        }

        private static Map<String, String> copyTemplateParams(Map<String, String> rawParams) {
            if (rawParams == null || rawParams.isEmpty()) {
                return Map.of();
            }
            Map<String, String> copy = new LinkedHashMap<>(rawParams.size());
            for (Map.Entry<String, String> entry : rawParams.entrySet()) {
                String key = requireCleanText(entry.getKey(), "templateParams.key", 64);
                String value = Objects.requireNonNull(entry.getValue(), "templateParams.value");
                copy.put(key, value);
            }
            return Collections.unmodifiableMap(copy);
        }

        private static String requireCleanText(String raw, String fieldName, int maxLength) {
            if (raw == null || raw.isBlank()) {
                throw new IllegalArgumentException(fieldName + " 不能为空");
            }
            String trimmed = raw.strip();
            if (trimmed.length() > maxLength) {
                throw new IllegalArgumentException(fieldName + " 长度超出上限");
            }
            for (int i = 0; i < trimmed.length(); i++) {
                if (Character.isISOControl(trimmed.charAt(i))) {
                    throw new IllegalArgumentException(fieldName + " 包含非法控制字符");
                }
            }
            return trimmed;
        }
    }

    /**
     * 模板短信发送结果值对象（仅承载脱敏后的手机号摘要与渠道回执标识）。
     *
     * @param accepted 通道是否成功受理发送请求
     * @param maskedPhoneNumber 掩码脱敏后的手机号摘要（严禁为明文）
     * @param providerCode 渠道返回状态码（如 {@code OK}）
     * @param requestId 渠道请求追踪号
     * @param bizId 渠道回执业务号
     * @param outId 调用方幂等键
     * @param sanitizedMessage 脱敏后的受控结果描述
     */
    record SendSmsResult(
            boolean accepted,
            String maskedPhoneNumber,
            String providerCode,
            String requestId,
            String bizId,
            String outId,
            String sanitizedMessage) {

        public SendSmsResult {
            if (maskedPhoneNumber == null || maskedPhoneNumber.isBlank()) {
                throw new IllegalArgumentException("maskedPhoneNumber 不能为空");
            }
            if (RAW_MOBILE_DETECTOR.matcher(maskedPhoneNumber).find()) {
                throw new IllegalArgumentException("返回值不得包含明文手机号");
            }
            if (providerCode == null || providerCode.isBlank()) {
                throw new IllegalArgumentException("providerCode 不能为空");
            }
            if (outId == null || outId.isBlank()) {
                throw new IllegalArgumentException("outId 不能为空");
            }
            requestId = requestId == null ? "" : requestId.strip();
            bizId = bizId == null ? "" : bizId.strip();
            sanitizedMessage = redactPhoneNumbers(sanitizedMessage == null ? "" : sanitizedMessage.strip());
        }
    }

    /** 发送模板短信并返回脱敏回执。 */
    SendSmsResult sendTemplateSms(SmsSendCommand command);

    /** 探测短信通道端点连通健康状态。 */
    boolean healthy();
}
