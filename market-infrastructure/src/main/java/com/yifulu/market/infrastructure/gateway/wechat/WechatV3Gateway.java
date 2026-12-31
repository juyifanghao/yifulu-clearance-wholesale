package com.yifulu.market.infrastructure.gateway.wechat;
import com.wechat.pay.java.core.auth.WechatPay2Credential;
import com.wechat.pay.java.core.cipher.AeadAesCipher;
import com.wechat.pay.java.core.cipher.RSASigner;
import com.wechat.pay.java.core.cipher.RSAVerifier;
import com.wechat.pay.java.core.util.NonceUtil;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.infrastructure.gateway.GatewayHttpClients;
import com.yifulu.market.infrastructure.gateway.GatewayJsonMaps;
import com.yifulu.market.infrastructure.config.WechatPayAccountConfig;
import com.yifulu.market.infrastructure.gateway.dto.WechatPayWireResponse;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.CommonErrorCode;
import java.net.URI;
import java.net.http.HttpRequest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.cert.X509Certificate;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.nio.charset.StandardCharsets;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.regex.Pattern;
import static com.yifulu.market.types.BusinessException.require;
/**
 * 直连商户/普通服务商 APIv3 候选适配器；不实现电商收付通/自动分账。
 * 每个卖方必须有显式获批账户映射；不能把平台普通商户号默认替代所有商家收款。
 * 外部请求不放在数据库事务里。超时不创建新的支付/退款号，交给原号查单与补偿。
 */
public final class WechatV3Gateway implements WechatPayPort {
    private static final int MAX_WECHAT_RESPONSE_BYTES = 2_000_000;
    private static final String CERTIFICATES_PATH = "/v3/certificates";
    private static final String STATIC_PUBLIC_KEY_PREFIX = "PUB_KEY_ID_";
    private static final Duration CERT_REFRESH_COOLDOWN = Duration.ofSeconds(60);
    private static final Duration CERT_REFRESH_TTL = Duration.ofHours(12);
    private static final Pattern ACCOUNT_KEY_PATTERN = Pattern.compile("[A-Za-z0-9_-]+");
    private static final Pattern DIGITS_PATTERN = Pattern.compile("[0-9]+");
    private static final Pattern PROVIDER_ORDER_NO_PATTERN = Pattern.compile("[A-Za-z0-9_-]{1,64}");

    @FunctionalInterface
    public interface Wire {
        WechatPayWireResponse send(String method, String path, Map<String, String> headers, String body);
    }

    private record CachedVerifier(RSAVerifier verifier, Instant expireAt) {
        boolean isStatic() {
            return expireAt == null;
        }

        boolean isUsableAt(Instant now) {
            return expireAt == null || now.isBefore(expireAt);
        }
    }

    private static final class MerchantCredentials {
        private final WechatPayAccountConfig spec;
        private final RSASigner signer;
        private final WechatPay2Credential credential;
        private final AeadAesCipher aeadCipher;
        private final ConcurrentHashMap<String, CachedVerifier> verifiers;
        private final Object refreshLock = new Object();
        private volatile boolean refreshInFlight;
        private volatile Instant lastRefreshAttemptAt;
        private volatile Instant lastRefreshSuccessAt;

        MerchantCredentials(
                WechatPayAccountConfig spec,
                RSASigner signer,
                WechatPay2Credential credential,
                AeadAesCipher aeadCipher,
                ConcurrentHashMap<String, CachedVerifier> verifiers) {
            this.spec = spec;
            this.signer = signer;
            this.credential = credential;
            this.aeadCipher = aeadCipher;
            this.verifiers = verifiers;
        }

        WechatPayAccountConfig spec() {
            return spec;
        }

        RSASigner signer() {
            return signer;
        }

        WechatPay2Credential credential() {
            return credential;
        }

        AeadAesCipher aeadCipher() {
            return aeadCipher;
        }

        ConcurrentHashMap<String, CachedVerifier> verifiers() {
            return verifiers;
        }
    }
    private final Map<String, MerchantCredentials> accounts = new HashMap<>();
    private final Map<String, MerchantCredentials> accountsByParty = new HashMap<>();
    private final Codec codec;
    private final Clock clock;
    private final Wire wire;
    public WechatV3Gateway(List<WechatPayAccountConfig> accountConfigs, Map<String, String> env, Codec codec,
            Clock clock,
            Wire wire) {
        this.codec = codec;
        this.clock = clock;
        this.wire = wire;
        var parties = new HashSet<String>();
        var wechatReceivers = new HashSet<String>();
        for (WechatPayAccountConfig accountConfig : accountConfigs) {
            require(Set.of("DIRECT", "PARTNER").contains(accountConfig.mode()),
                    GatewayErrorCode.UNSUPPORTED_WECHAT_MODE);
            Checks.text(accountConfig.approvalReference(), "FUNDS_APPROVAL_REFERENCE", 300);
            Checks.text(accountConfig.key(), "ACCOUNT_KEY", 80);
            require(ACCOUNT_KEY_PATTERN.matcher(accountConfig.key()).matches(), GatewayErrorCode.INVALID_ACCOUNT_KEY);
            Checks.text(accountConfig.merchantId(), "MERCHANT_ID", 80);
            Checks.text(accountConfig.payeeRef(), "PAYEE", 120);
            require(accountConfig.appId().equals(env.get("WECHAT_APP_ID")), GatewayErrorCode.WECHAT_APPID_MISMATCH);
            require(DIGITS_PATTERN.matcher(accountConfig.mchId()).matches(), GatewayErrorCode.INVALID_MCHID);
            if (accountConfig.mode().equals("PARTNER")) {
                Checks.text(accountConfig.spAppId(), "SP_APPID", 80);
                require(accountConfig.subMchId() != null && DIGITS_PATTERN.matcher(accountConfig.subMchId()).matches(),
                        GatewayErrorCode.INVALID_SUBMCHID);
            }
            for (String url : List.of(accountConfig.paymentNotifyUrl(), accountConfig.refundNotifyUrl())) {
                URI u = URI.create(url);
                require(u.getScheme().equals("https") && u.getHost() != null && u.getUserInfo() == null,
                        GatewayErrorCode.HTTPS_NOTIFY_URL_REQUIRED);
            }
            require(accountConfig.paymentNotifyUrl().endsWith("/api/wechat/notify/" + accountConfig.key())
                    && accountConfig.refundNotifyUrl().endsWith("/api/wechat/notify/" + accountConfig.key()),
                    GatewayErrorCode.WECHAT_NOTIFY_PATH_MISMATCH);
            String apiKey = env.get(accountConfig.apiV3KeyEnv());
            byte[] apiKeyBytes = apiKey == null ? null : apiKey.getBytes(StandardCharsets.UTF_8);
            require(apiKeyBytes != null && apiKeyBytes.length == 32,
                    PaymentErrorCode.WECHAT_API_KEY_NOT_CONFIGURED);
            try {
                var verifiers = new ConcurrentHashMap<String, CachedVerifier>();
                for (var e : accountConfig.trustedPublicKeyFiles().entrySet()) {
                    PublicKey pubKey = WechatV3Crypto.publicKey(Files.readString(Path.of(e.getValue())));
                    verifiers.put(e.getKey(), new CachedVerifier(new RSAVerifier(pubKey, e.getKey()), null));
                }
                require(!verifiers.isEmpty(), PaymentErrorCode.WECHAT_PUBLIC_KEY_NOT_CONFIGURED);
                PrivateKey privateKey = WechatV3Crypto
                        .privateKey(Files.readString(Path.of(accountConfig.privateKeyFile())));
                RSASigner signer = new RSASigner(accountConfig.merchantSerial(), privateKey);
                WechatPay2Credential credential = new WechatPay2Credential(accountConfig.mchId(), signer);
                AeadAesCipher aeadCipher = new AeadAesCipher(apiKeyBytes);
                MerchantCredentials credentials = new MerchantCredentials(accountConfig, signer, credential,
                        aeadCipher, verifiers);
                String partyKey = partyKey(accountConfig.merchantId(), accountConfig.payeeRef());
                require(accounts.putIfAbsent(accountConfig.key(), credentials) == null
                        && parties.add(partyKey),
                        GatewayErrorCode.DUPLICATE_ACCOUNT_MAPPING);
                accountsByParty.put(partyKey, credentials);
                String receiverKey = accountConfig.mode().equals("DIRECT")
                        ? "DIRECT:" + accountConfig.mchId()
                        : "PARTNER:" + accountConfig.mchId() + ":" + accountConfig.subMchId();
                require(wechatReceivers.add(receiverKey), GatewayErrorCode.DUPLICATE_WECHAT_RECEIVER);
            } catch (java.io.IOException e) {
                throw new IllegalArgumentException("Cannot read configured WeChat key files", e);
            }
        }
    }
    public static WechatV3Gateway fromEnvironment(Map<String, String> env, Codec codec, Clock clock) {
        if (!Boolean.parseBoolean(env.getOrDefault("WECHAT_PAY_ENABLED", "false")))
            return new WechatV3Gateway(List.of(), env, codec, clock, httpWire());
        require(env.get("FUNDS_APPROVAL_REF") != null && !env.get("FUNDS_APPROVAL_REF").isBlank(),
                GatewayErrorCode.FUNDS_APPROVAL_REQUIRED);
        try {
            Object raw = codec.parse(Files.readString(Path.of(env.get("WECHAT_PAY_ACCOUNTS_FILE"))));
            if (!(raw instanceof List<?> list))
                throw new IllegalArgumentException("Accounts JSON must be an array");
            var accounts = list.stream().map(x -> codec.convert(x, WechatPayAccountConfig.class)).toList();
            require(!accounts.isEmpty(), PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
            return new WechatV3Gateway(accounts, env, codec, clock, httpWire());
        } catch (java.io.IOException e) {
            throw new IllegalArgumentException("Cannot load WeChat account configuration", e);
        }
    }
    public static Wire httpWire() {
        return (method, path, headers, body) -> {
            try {
                var b = GatewayHttpClients.requestBuilder(
                        "https://api.mch.weixin.qq.com" + path,
                        GatewayHttpClients.WECHAT_PAY_REQUEST_TIMEOUT);
                headers.forEach(b::header);
                b.method(method,
                        body.isEmpty()
                                ? HttpRequest.BodyPublishers.noBody()
                                : HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
                var response = GatewayHttpClients.sendUtf8Bounded(
                        GatewayHttpClients.WECHAT_PAY_CONNECT_TIMEOUT, b.build(), MAX_WECHAT_RESPONSE_BYTES);
                var h = new HashMap<String, String>();
                response.headers().map().forEach((k, v) -> h.put(k.toLowerCase(Locale.ROOT), v.get(0)));
                return new WechatPayWireResponse(response.statusCode(), h, response.body());
            } catch (GatewayHttpClients.ResponseBodyTooLargeException e) {
                throw new BusinessException(GatewayErrorCode.WECHAT_RESPONSE_TOO_LARGE);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new BusinessException(PaymentErrorCode.WECHAT_RESULT_UNKNOWN);
            } catch (java.io.IOException e) {
                throw new BusinessException(PaymentErrorCode.WECHAT_RESULT_UNKNOWN);
            }
        };
    }
    @Override
    public boolean enabled() {
        return !accounts.isEmpty();
    }
    public boolean configured(String merchant, String payee) {
        return merchant != null && payee != null && accountsByParty.containsKey(partyKey(merchant, payee));
    }
    private MerchantCredentials account(String merchant, String payee) {
        MerchantCredentials found = merchant == null || payee == null
                ? null
                : accountsByParty.get(partyKey(merchant, payee));
        if (found == null) {
            throw new BusinessException(PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
        }
        return found;
    }
    private static String partyKey(String merchant, String payee) {
        return merchant + "\0" + payee;
    }
    private String prefix(MerchantCredentials credentials) {
        return credentials.spec().mode().equals("PARTNER") ? "/v3/pay/partner/transactions" : "/v3/pay/transactions";
    }
    private Map<String, Object> parties(MerchantCredentials credentials, boolean app) {
        var accountConfig = credentials.spec();
        var out = new LinkedHashMap<String, Object>();
        if (accountConfig.mode().equals("DIRECT")) {
            out.put("mchid", accountConfig.mchId());
            if (app)
                out.put("appid", accountConfig.appId());
        } else {
            out.put("sp_mchid", accountConfig.mchId());
            out.put("sub_mchid", accountConfig.subMchId());
            if (app) {
                out.put("sp_appid", accountConfig.spAppId());
                out.put("sub_appid", accountConfig.appId());
            }
        }
        return out;
    }
    private String queryParties(MerchantCredentials credentials) {
        var accountConfig = credentials.spec();
        return accountConfig.mode().equals("DIRECT")
                ? "?mchid=" + accountConfig.mchId()
                : "?sp_mchid=" + accountConfig.mchId() + "&sub_mchid=" + accountConfig.subMchId();
    }
    private static String token(String input) {
        require(input != null && PROVIDER_ORDER_NO_PATTERN.matcher(input).matches(),
                GatewayErrorCode.INVALID_PROVIDER_ORDER_NO);
        return input;
    }
    private Map<String, Object> call(MerchantCredentials credentials, String method, String path,
            Map<String, Object> payload) {
        String body = payload == null ? "" : codec.encode(payload);
        String auth = credentials.credential().getAuthorization(
                URI.create("https://api.mch.weixin.qq.com" + path), method, body);
        WechatPayWireResponse response = wire.send(method, path,
                Map.of("Authorization", auth, "Accept", "application/json",
                        "Content-Type", "application/json", "User-Agent", "YifuluMarket/2.0"),
                body);
        if (response.status() >= 500) {
            throw new BusinessException("WECHAT_HTTP_" + response.status());
        }
        if (response.status() < 200 || response.status() >= 300) {
            // 非 2xx 响应：
            // 1) 含微信签名头（如微信返回的 404 ORDERNOTEXIST / 403 / 429）正常走动态证书验签后再抛 WECHAT_HTTP_<status>；
            // 2) 无签名头的 404 仍必须走验签抛 WECHAT_SIGNATURE_INVALID（严防伪造未签名 404 触发关单释放预占库存）；
            // 3) 无签名头的其他 4xx（如 WAF / Nginx 网关拦截的 403 / 429 / 400 / 401）直接抛 WECHAT_HTTP_<status>，避免掩盖真实错误。
            if (hasSignatureHeader(response.headers()) || response.status() == 404) {
                verifyWithDynamicCertificates(credentials, response.headers(), response.body());
            }
            throw new BusinessException("WECHAT_HTTP_" + response.status());
        }
        verifyWithDynamicCertificates(credentials, response.headers(), response.body());
        return response.body().isBlank() ? Map.of() : map(codec.parse(response.body()));
    }

    private static boolean hasSignatureHeader(Map<String, String> headers) {
        String sig = WechatV3Crypto.headerIgnoreCase(headers, "wechatpay-signature");
        return sig != null && !sig.isBlank();
    }

    private void verifyWithDynamicCertificates(
            MerchantCredentials credentials, Map<String, String> headers, String body) {
        // 先执行零 I/O 签名头与 ±300s 时间窗预检，杜绝缺失头/探针/过期请求触发 /v3/certificates 外呼或消耗 60s 冷却配额。
        WechatV3Crypto.preValidateSignatureHeaders(headers, body, clock);
        String serial = WechatV3Crypto.headerIgnoreCase(headers, "wechatpay-serial");
        Instant now = clock.instant();
        CachedVerifier cached = credentials.verifiers().get(serial);
        if (cached == null || !cached.isUsableAt(now)) {
            refreshCertificatesIfNeeded(credentials, serial, false);
            now = clock.instant();
            cached = credentials.verifiers().get(serial);
        } else if (!cached.isStatic() && isRefreshTtlElapsed(credentials, now)) {
            refreshCertificatesIfNeeded(credentials, serial, true);
            now = clock.instant();
            CachedVerifier refreshed = credentials.verifiers().get(serial);
            if (refreshed != null && refreshed.isUsableAt(now)) {
                cached = refreshed;
            }
        }
        if (cached == null || !cached.isUsableAt(now)) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
        WechatV3Crypto.verifyWithVerifier(serial, cached.verifier(), headers, body, clock);
    }

    private void refreshCertificatesIfNeeded(
            MerchantCredentials credentials, String requiredSerial, boolean proactiveTtlRefresh) {
        if (!proactiveTtlRefresh
                && (requiredSerial == null
                        || requiredSerial.isBlank()
                        || requiredSerial.startsWith(STATIC_PUBLIC_KEY_PREFIX))) {
            return;
        }
        Instant now = clock.instant();
        // 仅在无在途刷新时才走锁外冷却快退；若有线程正在拉取 /v3/certificates，后续合法并发线程必须进入 refreshLock 等待证书安装完毕。
        if (!credentials.refreshInFlight && isWithinCooldown(credentials, now)) {
            return;
        }
        synchronized (credentials.refreshLock) {
            now = clock.instant();
            if (!proactiveTtlRefresh && hasUsableVerifier(credentials, requiredSerial, now)) {
                return;
            }
            if (proactiveTtlRefresh && !isRefreshTtlElapsed(credentials, now)) {
                return;
            }
            if (isWithinCooldown(credentials, now)) {
                return;
            }
            credentials.refreshInFlight = true;
            try {
                fetchAndInstallCertificates(credentials, now);
            } catch (BusinessException e) {
                if (!proactiveTtlRefresh) {
                    throw e;
                }
            } finally {
                credentials.lastRefreshAttemptAt = clock.instant();
                credentials.refreshInFlight = false;
            }
        }
    }

    private void fetchAndInstallCertificates(MerchantCredentials credentials, Instant now) {
        String auth = credentials.credential().getAuthorization(
                URI.create("https://api.mch.weixin.qq.com" + CERTIFICATES_PATH), "GET", "");
        WechatPayWireResponse response = wire.send("GET", CERTIFICATES_PATH,
                Map.of("Authorization", auth, "Accept", "application/json",
                        "Content-Type", "application/json", "User-Agent", "YifuluMarket/2.0"),
                "");
        if (response.status() != 200) {
            // 严禁复用业务异常码 WECHAT_HTTP_404，防止上浮至 WechatPaymentCases 被误判为已验签 ORDERNOTEXIST 触发关单放库或重复退款。
            throw new BusinessException("WECHAT_CERTIFICATES_HTTP_" + response.status());
        }
        if (response.body() == null || response.body().isBlank()) {
            throw new BusinessException(GatewayErrorCode.WECHAT_RESPONSE_INVALID);
        }
        Map<String, Object> parsed = map(codec.parse(response.body()));
        Object rawData = parsed.get("data");
        require(rawData instanceof List<?>, GatewayErrorCode.WECHAT_RESPONSE_INVALID);
        var candidates = new LinkedHashMap<String, CachedVerifier>();
        for (Object item : (List<?>) rawData) {
            Map<String, Object> certEntry = map(item);
            String serialNo = string(certEntry, "serial_no");
            Instant effectiveTime = parseWechatTime(string(certEntry, "effective_time"));
            Instant expireTime = parseWechatTime(string(certEntry, "expire_time"));
            Map<String, Object> encrypted = map(certEntry.get("encrypt_certificate"));
            require("AEAD_AES_256_GCM".equals(encrypted.get("algorithm")),
                    GatewayErrorCode.WECHAT_ALGORITHM_UNSUPPORTED);
            String certPem = WechatV3Crypto.decrypt(
                    credentials.aeadCipher(),
                    string(encrypted, "nonce"),
                    optionalString(encrypted, "associated_data"),
                    string(encrypted, "ciphertext"));
            X509Certificate cert;
            try {
                cert = WechatV3Crypto.loadX509Certificate(certPem);
            } catch (IllegalArgumentException e) {
                throw new BusinessException(GatewayErrorCode.WECHAT_RESPONSE_INVALID);
            }
            Instant certNotBefore = cert.getNotBefore().toInstant();
            Instant certNotAfter = cert.getNotAfter().toInstant();
            Instant effectiveStart = effectiveTime.isAfter(certNotBefore) ? effectiveTime : certNotBefore;
            Instant effectiveEnd = expireTime.isBefore(certNotAfter) ? expireTime : certNotAfter;
            if (!now.isBefore(effectiveStart) && now.isBefore(effectiveEnd)) {
                candidates.put(serialNo,
                        new CachedVerifier(new RSAVerifier(cert.getPublicKey(), serialNo), effectiveEnd));
            }
        }
        if (candidates.isEmpty()) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
        // 自举防循环验签：优先用已有有效验签器验签；若存量证书均未知/已过期，则用刚通过 APIv3Key AEAD 解密出的有效新证书反验本次 /v3/certificates 响应签名。
        String respSerial = WechatV3Crypto.headerIgnoreCase(response.headers(), "wechatpay-serial");
        CachedVerifier respVerifier = respSerial == null ? null : credentials.verifiers().get(respSerial);
        if (respVerifier == null || !respVerifier.isUsableAt(now)) {
            respVerifier = respSerial == null ? null : candidates.get(respSerial);
        }
        if (respVerifier == null || !respVerifier.isUsableAt(now)) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
        WechatV3Crypto.verifyWithVerifier(respSerial, respVerifier.verifier(), response.headers(), response.body(),
                clock);
        credentials.verifiers().entrySet().removeIf(entry -> !entry.getValue().isStatic()
                && !entry.getValue().isUsableAt(now));
        credentials.verifiers().putAll(candidates);
        credentials.lastRefreshSuccessAt = now;
    }

    private static boolean hasUsableVerifier(MerchantCredentials credentials, String serial, Instant now) {
        if (serial == null || serial.isBlank()) {
            return false;
        }
        CachedVerifier existing = credentials.verifiers().get(serial);
        return existing != null && existing.isUsableAt(now);
    }

    private static boolean isWithinCooldown(MerchantCredentials credentials, Instant now) {
        Instant lastAttempt = credentials.lastRefreshAttemptAt;
        return lastAttempt != null && now.isBefore(lastAttempt.plus(CERT_REFRESH_COOLDOWN));
    }

    private static boolean isRefreshTtlElapsed(MerchantCredentials credentials, Instant now) {
        Instant lastSuccess = credentials.lastRefreshSuccessAt;
        return lastSuccess == null || !now.isBefore(lastSuccess.plus(CERT_REFRESH_TTL));
    }
    public Prepay prepay(PayRequest request) {
        var credentials = account(request.merchantId(), request.payeeRef());
        require(request.expiresAt().isAfter(clock.instant().plusSeconds(60)), TradeErrorCode.ORDER_NOT_PAYABLE);
        var payload = parties(credentials, true);
        payload.put("description", request.description());
        payload.put("out_trade_no", token(request.outTradeNo()));
        payload.put("time_expire", DateTimeFormatter.ISO_OFFSET_DATE_TIME
                .format(request.expiresAt().truncatedTo(ChronoUnit.SECONDS).atOffset(ZoneOffset.ofHours(8))));
        payload.put("notify_url", credentials.spec().paymentNotifyUrl());
        payload.put("amount", Map.of("total", request.amountCents(), "currency", "CNY"));
        payload.put("payer",
                Map.of(credentials.spec().mode().equals("DIRECT") ? "openid" : "sub_openid", request.openId()));
        var result = call(credentials, "POST", prefix(credentials) + "/jsapi", payload);
        String prepay = string(result, "prepay_id");
        Checks.text(prepay, "PREPAY_ID", 200);
        String nonce = NonceUtil.createNonce(32),
                ts = Long.toString(clock.instant().getEpochSecond()), pack = "prepay_id=" + prepay;
        return new Prepay(ts, nonce, pack, "RSA",
                credentials.signer().sign(
                        credentials.spec().appId() + "\n" + ts + "\n" + nonce + "\n" + pack + "\n").getSign());
    }
    @Override
    public NativePrepay prepayNative(NativePayRequest request) {
        var credentials = account(request.merchantId(), request.payeeRef());
        require(request.amountCents() > 0, CommonErrorCode.INVALID_AMOUNT);
        require(request.expiresAt() != null && request.expiresAt().isAfter(clock.instant().plusSeconds(60)),
                TradeErrorCode.ORDER_NOT_PAYABLE);
        String outTradeNo = token(request.outTradeNo());
        var payload = parties(credentials, true);
        payload.put("description", request.description());
        payload.put("out_trade_no", outTradeNo);
        payload.put("time_expire", DateTimeFormatter.ISO_OFFSET_DATE_TIME
                .format(request.expiresAt().truncatedTo(ChronoUnit.SECONDS).atOffset(ZoneOffset.ofHours(8))));
        payload.put("notify_url", credentials.spec().paymentNotifyUrl());
        payload.put("amount", Map.of("total", request.amountCents(), "currency", "CNY"));
        var result = call(credentials, "POST", prefix(credentials) + "/native", payload);
        String codeUrl = Checks.text(string(result, "code_url"), "CODE_URL", 512);
        return new NativePrepay(codeUrl, outTradeNo);
    }
    public PaymentFact query(String merchant, String payee, String no) {
        var credentials = account(merchant, payee);
        return payment(credentials, call(credentials, "GET",
                prefix(credentials) + "/out-trade-no/" + token(no) + queryParties(credentials), null));
    }
    public void close(String merchant, String payee, String no) {
        var credentials = account(merchant, payee);
        call(credentials, "POST", prefix(credentials) + "/out-trade-no/" + token(no) + "/close",
                parties(credentials, false));
    }
    public RefundFact refund(RefundRequest request) {
        var credentials = account(request.merchantId(), request.payeeRef());
        var data = new LinkedHashMap<String, Object>();
        data.put("out_trade_no", token(request.outTradeNo()));
        data.put("out_refund_no", token(request.outRefundNo()));
        data.put("notify_url", credentials.spec().refundNotifyUrl());
        data.put("amount", Map.of("refund", request.refundCents(), "total", request.totalCents(), "currency", "CNY"));
        if (credentials.spec().mode().equals("PARTNER"))
            data.put("sub_mchid", credentials.spec().subMchId());
        return refundFact(credentials, call(credentials, "POST", "/v3/refund/domestic/refunds", data));
    }
    public RefundFact queryRefund(String merchant, String payee, String no) {
        var credentials = account(merchant, payee);
        String path = "/v3/refund/domestic/refunds/" + token(no)
                + (credentials.spec().mode().equals("PARTNER") ? "?sub_mchid=" + credentials.spec().subMchId() : "");
        return refundFact(credentials, call(credentials, "GET", path, null));
    }
    public Notification notification(String key, Map<String, String> headers, String body) {
        var credentials = accounts.get(key);
        require(credentials != null, PaymentErrorCode.WECHAT_ACCOUNT_NOT_CONFIGURED);
        verifyWithDynamicCertificates(credentials, headers, body);
        var envelope = map(codec.parse(body));
        String event = string(envelope, "event_type"), id = string(envelope, "id");
        var resource = map(envelope.get("resource"));
        require("AEAD_AES_256_GCM".equals(resource.get("algorithm")), GatewayErrorCode.WECHAT_ALGORITHM_UNSUPPORTED);
        var data = map(codec.parse(WechatV3Crypto.decrypt(credentials.aeadCipher(), string(resource, "nonce"),
                (String) resource.get("associated_data"), string(resource, "ciphertext"))));
        if (event.equals("TRANSACTION.SUCCESS"))
            return new Notification(id, event, payment(credentials, data), null);
        if (event.startsWith("REFUND.")) {
            if (credentials.spec().mode().equals("DIRECT"))
                require(credentials.spec().mchId().equals(data.get("mchid")), GatewayErrorCode.WECHAT_ACCOUNT_MISMATCH);
            else
                require(credentials.spec().mchId().equals(data.get("sp_mchid"))
                        && credentials.spec().subMchId().equals(data.get("sub_mchid")),
                        GatewayErrorCode.WECHAT_ACCOUNT_MISMATCH);
            return new Notification(id, event, null, refundFact(credentials, data));
        }
        throw new BusinessException(GatewayErrorCode.WECHAT_EVENT_UNSUPPORTED);
    }
    private PaymentFact payment(MerchantCredentials credentials, Map<String, Object> channelPayload) {
        var accountConfig = credentials.spec();
        if (accountConfig.mode().equals("DIRECT"))
            require(accountConfig.appId().equals(channelPayload.get("appid"))
                    && accountConfig.mchId().equals(channelPayload.get("mchid")),
                    GatewayErrorCode.WECHAT_ACCOUNT_MISMATCH);
        else
            require(accountConfig.mchId().equals(channelPayload.get("sp_mchid"))
                    && accountConfig.subMchId().equals(channelPayload.get("sub_mchid"))
                    && accountConfig.spAppId().equals(channelPayload.get("sp_appid"))
                    && accountConfig.appId().equals(channelPayload.get("sub_appid")),
                    GatewayErrorCode.WECHAT_ACCOUNT_MISMATCH);
        String state = string(channelPayload, "trade_state");
        boolean succeeded = state.equals("SUCCESS");
        Map<String, Object> amount = channelPayload.get("amount") instanceof Map<?, ?>
                ? map(channelPayload.get("amount"))
                : (succeeded ? map(channelPayload.get("amount")) : Map.of());
        long totalCents = (succeeded || amount.get("total") != null) ? number(amount, "total") : -1L;
        String currency = (succeeded || (amount.get("currency") instanceof String cs && !cs.isBlank()))
                ? string(amount, "currency")
                : "";
        var payer = channelPayload.get("payer") instanceof Map<?, ?>
                ? map(channelPayload.get("payer"))
                : Map.<String, Object>of();
        String payerKey = accountConfig.mode().equals("DIRECT") ? "openid" : "sub_openid";
        String transactionId = succeeded
                ? string(channelPayload, "transaction_id")
                : optionalString(channelPayload, "transaction_id");
        return new PaymentFact(accountConfig.merchantId(), accountConfig.payeeRef(),
                string(channelPayload, "out_trade_no"),
                transactionId,
                optionalString(payer, payerKey), totalCents,
                currency, state, resolveSuccessTime(channelPayload, succeeded));
    }
    private RefundFact refundFact(MerchantCredentials credentials, Map<String, Object> channelPayload) {
        var accountConfig = credentials.spec();
        // 退款 API 应答不保证包含 mchid；回调若包含则必须与当前受信账户一致。
        if (channelPayload.containsKey("mchid"))
            require(accountConfig.mchId().equals(channelPayload.get("mchid")),
                    GatewayErrorCode.WECHAT_ACCOUNT_MISMATCH);
        if (channelPayload.containsKey("sub_mchid"))
            require(accountConfig.subMchId().equals(channelPayload.get("sub_mchid")),
                    GatewayErrorCode.WECHAT_ACCOUNT_MISMATCH);
        var amount = map(channelPayload.get("amount"));
        String state = channelPayload.containsKey("refund_status")
                ? string(channelPayload, "refund_status")
                : string(channelPayload, "status");
        Instant refundedAt = resolveSuccessTime(channelPayload, state.equals("SUCCESS"));
        return new RefundFact(accountConfig.merchantId(), accountConfig.payeeRef(),
                string(channelPayload, "out_trade_no"), string(channelPayload, "out_refund_no"),
                string(channelPayload, "transaction_id"), string(channelPayload, "refund_id"), number(amount, "total"),
                number(amount, "refund"),
                amount.containsKey("currency")
                        ? string(amount, "currency")
                        : channelPayload.containsKey("refund_status") ? "CNY" : string(amount, "currency"),
                state, refundedAt);
    }
    private static Instant resolveSuccessTime(Map<String, Object> channelPayload, boolean succeeded) {
        Object raw = channelPayload.get("success_time");
        if (raw == null || (raw instanceof String s && s.isBlank())) {
            if (succeeded) {
                throw new BusinessException(GatewayErrorCode.WECHAT_RESPONSE_INVALID);
            }
            return null;
        }
        if (!(raw instanceof String s)) {
            throw new BusinessException(GatewayErrorCode.WECHAT_RESPONSE_INVALID);
        }
        return parseWechatTime(s);
    }
    private static Instant parseWechatTime(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(GatewayErrorCode.WECHAT_RESPONSE_INVALID);
        }
        try {
            return java.time.OffsetDateTime.parse(raw).toInstant();
        } catch (java.time.format.DateTimeParseException first) {
            try {
                return Instant.parse(raw);
            } catch (java.time.format.DateTimeParseException second) {
                throw new BusinessException(GatewayErrorCode.WECHAT_RESPONSE_INVALID);
            }
        }
    }
    private static Map<String, Object> map(Object candidate) {
        return GatewayJsonMaps.asObject(candidate, GatewayErrorCode.WECHAT_RESPONSE_INVALID);
    }
    private static String string(Map<String, Object> m, String key) {
        Object v = m.get(key);
        require(v instanceof String && !((String) v).isBlank(), GatewayErrorCode.WECHAT_RESPONSE_INVALID);
        return (String) v;
    }
    private static String optionalString(Map<String, Object> payload, String key) {
        Object rawValue = payload.get(key);
        if (rawValue == null) {
            return null;
        }
        require(rawValue instanceof String, GatewayErrorCode.WECHAT_RESPONSE_INVALID);
        return (String) rawValue;
    }
    private static long number(Map<String, Object> m, String key) {
        try {
            return new java.math.BigDecimal(m.get(key).toString()).longValueExact();
        } catch (Exception e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_RESPONSE_INVALID);
        }
    }
}
