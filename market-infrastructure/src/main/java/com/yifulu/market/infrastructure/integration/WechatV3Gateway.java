package com.yifulu.market.infrastructure.integration;
import com.yifulu.market.domain.payment.WechatPayPort;
import com.yifulu.market.types.*;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/**
 * 直连商户/普通服务商 APIv3 候选适配器；不实现电商收付通/自动分账。
 * 每个卖方必须有显式获批账户映射；不能把平台普通商户号默认替代所有商家收款。
 * 外部请求不放在数据库事务里。超时不创建新的支付/退款号，交给原号查单与补偿。
 */
public final class WechatV3Gateway implements WechatPayPort {
    public record Account(String key, String merchantId, String payeeRef, String mode, String appId, String spAppId,
            String mchId, String subMchId, String merchantSerial, String privateKeyFile,
            String apiV3KeyEnv, Map<String, String> trustedPublicKeyFiles,
            String paymentNotifyUrl, String refundNotifyUrl, String approvalReference) {}
    public record WireResponse(int status, Map<String, String> headers, String body) {}
    @FunctionalInterface
    public interface Wire {
        WireResponse send(String method, String path, Map<String, String> headers, String body);
    }
    private record Loaded(Account spec, PrivateKey privateKey, String apiKey, Map<String, PublicKey> trusted) {}
    private final Map<String, Loaded> accounts = new HashMap<>();
    private final Codec codec;
    private final Clock clock;
    private final Wire wire;
    public WechatV3Gateway(List<Account> specs, Map<String, String> env, Codec codec, Clock clock, Wire wire) {
        this.codec = codec;
        this.clock = clock;
        this.wire = wire;
        var parties = new HashSet<String>();
        for (Account accountSpec : specs) {
            require(Set.of("DIRECT", "PARTNER").contains(accountSpec.mode()), "UNSUPPORTED_WECHAT_MODE");
            Checks.text(accountSpec.approvalReference(), "FUNDS_APPROVAL_REFERENCE", 300);
            Checks.text(accountSpec.key(), "ACCOUNT_KEY", 80);
            require(accountSpec.key().matches("[A-Za-z0-9_-]+"), "INVALID_ACCOUNT_KEY");
            Checks.text(accountSpec.merchantId(), "MERCHANT_ID", 80);
            Checks.text(accountSpec.payeeRef(), "PAYEE", 120);
            require(accountSpec.appId().equals(env.get("WECHAT_APP_ID")), "WECHAT_APPID_MISMATCH");
            require(accountSpec.mchId().matches("[0-9]+"), "INVALID_MCHID");
            if (accountSpec.mode().equals("PARTNER")) {
                Checks.text(accountSpec.spAppId(), "SP_APPID", 80);
                require(accountSpec.subMchId() != null && accountSpec.subMchId().matches("[0-9]+"), "INVALID_SUBMCHID");
            }
            for (String url : List.of(accountSpec.paymentNotifyUrl(), accountSpec.refundNotifyUrl())) {
                URI u = URI.create(url);
                require(u.getScheme().equals("https") && u.getHost() != null && u.getUserInfo() == null,
                        "HTTPS_NOTIFY_URL_REQUIRED");
            }
            require(accountSpec.paymentNotifyUrl().endsWith("/api/wechat/notify/" + accountSpec.key())
                    && accountSpec.refundNotifyUrl().endsWith("/api/wechat/notify/" + accountSpec.key()),
                    "WECHAT_NOTIFY_PATH_MISMATCH");
            String apiKey = env.get(accountSpec.apiV3KeyEnv());
            require(apiKey != null && apiKey.getBytes(StandardCharsets.UTF_8).length == 32,
                    "WECHAT_API_KEY_NOT_CONFIGURED");
            try {
                var trusted = new HashMap<String, PublicKey>();
                for (var e : accountSpec.trustedPublicKeyFiles().entrySet())
                    trusted.put(e.getKey(), WechatV3Crypto.publicKey(Files.readString(Path.of(e.getValue()))));
                require(!trusted.isEmpty(), "WECHAT_PUBLIC_KEY_NOT_CONFIGURED");
                Loaded loaded = new Loaded(accountSpec,
                        WechatV3Crypto.privateKey(Files.readString(Path.of(accountSpec.privateKeyFile()))),
                        apiKey, Map.copyOf(trusted));
                require(accounts.putIfAbsent(accountSpec.key(), loaded) == null
                        && parties.add(accountSpec.merchantId() + ":" + accountSpec.payeeRef()),
                        "DUPLICATE_ACCOUNT_MAPPING");
            } catch (java.io.IOException e) {
                throw new IllegalArgumentException("Cannot read configured WeChat key files", e);
            }
        }
    }
    public static WechatV3Gateway fromEnvironment(Map<String, String> env, Codec codec, Clock clock) {
        if (!Boolean.parseBoolean(env.getOrDefault("WECHAT_PAY_ENABLED", "false")))
            return new WechatV3Gateway(List.of(), env, codec, clock, httpWire());
        require(env.get("FUNDS_APPROVAL_REF") != null && !env.get("FUNDS_APPROVAL_REF").isBlank(),
                "FUNDS_APPROVAL_REQUIRED");
        try {
            Object raw = codec.parse(Files.readString(Path.of(env.get("WECHAT_PAY_ACCOUNTS_FILE"))));
            if (!(raw instanceof List<?> list))
                throw new IllegalArgumentException("Accounts JSON must be an array");
            var accounts = list.stream().map(x -> codec.convert(x, Account.class)).toList();
            require(!accounts.isEmpty(), "WECHAT_PAY_NOT_CONFIGURED");
            return new WechatV3Gateway(accounts, env, codec, clock, httpWire());
        } catch (java.io.IOException e) {
            throw new IllegalArgumentException("Cannot load WeChat account configuration", e);
        }
    }
    public static Wire httpWire() {
        HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8))
                .followRedirects(HttpClient.Redirect.NEVER).build();
        return (method, path, headers, body) -> {
            try {
                var b = HttpRequest.newBuilder(URI.create("https://api.mch.weixin.qq.com" + path))
                        .timeout(Duration.ofSeconds(20));
                headers.forEach(b::header);
                b.method(method,
                        body.isEmpty()
                                ? HttpRequest.BodyPublishers.noBody()
                                : HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
                var response = client.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
                require(response.body().length() <= 2_000_000, "WECHAT_RESPONSE_TOO_LARGE");
                var h = new HashMap<String, String>();
                response.headers().map().forEach((k, v) -> h.put(k.toLowerCase(Locale.ROOT), v.get(0)));
                return new WireResponse(response.statusCode(), h, response.body());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new BusinessException("WECHAT_RESULT_UNKNOWN");
            } catch (java.io.IOException e) {
                throw new BusinessException("WECHAT_RESULT_UNKNOWN");
            }
        };
    }
    public boolean configured(String merchant, String payee) {
        return accounts.values().stream()
                .anyMatch(x -> x.spec().merchantId().equals(merchant) && x.spec().payeeRef().equals(payee));
    }
    private Loaded account(String merchant, String payee) {
        return accounts.values().stream()
                .filter(x -> x.spec().merchantId().equals(merchant) && x.spec().payeeRef().equals(payee)).findFirst()
                .orElseThrow(() -> new BusinessException("WECHAT_PAY_NOT_CONFIGURED"));
    }
    private String prefix(Loaded a) {
        return a.spec().mode().equals("PARTNER") ? "/v3/pay/partner/transactions" : "/v3/pay/transactions";
    }
    private Map<String, Object> parties(Loaded a, boolean app) {
        var accountSpec = a.spec();
        var out = new LinkedHashMap<String, Object>();
        if (accountSpec.mode().equals("DIRECT")) {
            out.put("mchid", accountSpec.mchId());
            if (app)
                out.put("appid", accountSpec.appId());
        } else {
            out.put("sp_mchid", accountSpec.mchId());
            out.put("sub_mchid", accountSpec.subMchId());
            if (app) {
                out.put("sp_appid", accountSpec.spAppId());
                out.put("sub_appid", accountSpec.appId());
            }
        }
        return out;
    }
    private String queryParties(Loaded a) {
        var c = a.spec();
        return c.mode().equals("DIRECT")
                ? "?mchid=" + c.mchId()
                : "?sp_mchid=" + c.mchId() + "&sub_mchid=" + c.subMchId();
    }
    private static String token(String input) {
        require(input != null && input.matches("[A-Za-z0-9_-]{1,64}"), "INVALID_PROVIDER_ORDER_NO");
        return input;
    }
    private Map<String, Object> call(Loaded signingAccount, String method, String path, Map<String, Object> payload) {
        String body = payload == null ? "" : codec.encode(payload),
                nonce = UUID.randomUUID().toString().replace("-", ""),
                ts = Long.toString(clock.instant().getEpochSecond());
        String sig = WechatV3Crypto.sign(signingAccount.privateKey(),
                method + "\n" + path + "\n" + ts + "\n" + nonce + "\n" + body + "\n");
        String auth = "WECHATPAY2-SHA256-RSA2048 mchid=\"" + signingAccount.spec().mchId() + "\",nonce_str=\"" + nonce
                + "\",signature=\"" + sig + "\",timestamp=\"" + ts + "\",serial_no=\""
                + signingAccount.spec().merchantSerial()
                + "\"";
        WireResponse response = wire.send(method, path, Map.of("Authorization", auth, "Accept", "application/json",
                "Content-Type", "application/json", "User-Agent", "YifuluMarket/2.0"), body);
        if (response.status() >= 500)
            throw new BusinessException("WECHAT_HTTP_" + response.status());
        WechatV3Crypto.verify(signingAccount.trusted(), response.headers(), response.body(), clock);
        if (response.status() < 200 || response.status() >= 300)
            throw new BusinessException("WECHAT_HTTP_" + response.status());
        return response.body().isBlank() ? Map.of() : map(codec.parse(response.body()));
    }
    public Prepay prepay(PayRequest request) {
        var paymentAccount = account(request.merchantId(), request.payeeRef());
        require(request.expiresAt().isAfter(clock.instant().plusSeconds(60)), "ORDER_NOT_PAYABLE");
        var payload = parties(paymentAccount, true);
        payload.put("description", request.description());
        payload.put("out_trade_no", token(request.outTradeNo()));
        payload.put("time_expire", DateTimeFormatter.ISO_OFFSET_DATE_TIME
                .format(request.expiresAt().truncatedTo(ChronoUnit.SECONDS).atOffset(ZoneOffset.ofHours(8))));
        payload.put("notify_url", paymentAccount.spec().paymentNotifyUrl());
        payload.put("amount", Map.of("total", request.amountCents(), "currency", "CNY"));
        payload.put("payer",
                Map.of(paymentAccount.spec().mode().equals("DIRECT") ? "openid" : "sub_openid", request.openId()));
        var result = call(paymentAccount, "POST", prefix(paymentAccount) + "/jsapi", payload);
        String prepay = string(result, "prepay_id");
        Checks.text(prepay, "PREPAY_ID", 200);
        String nonce = UUID.randomUUID().toString().replace("-", ""),
                ts = Long.toString(clock.instant().getEpochSecond()), pack = "prepay_id=" + prepay;
        return new Prepay(ts, nonce, pack, "RSA",
                WechatV3Crypto.sign(paymentAccount.privateKey(),
                        paymentAccount.spec().appId() + "\n" + ts + "\n" + nonce + "\n" + pack + "\n"));
    }
    public PaymentFact query(String merchant, String payee, String no) {
        var a = account(merchant, payee);
        return payment(a, call(a, "GET", prefix(a) + "/out-trade-no/" + token(no) + queryParties(a), null));
    }
    public void close(String merchant, String payee, String no) {
        var a = account(merchant, payee);
        call(a, "POST", prefix(a) + "/out-trade-no/" + token(no) + "/close", parties(a, false));
    }
    public RefundFact refund(RefundRequest request) {
        var refundAccount = account(request.merchantId(), request.payeeRef());
        var data = new LinkedHashMap<String, Object>();
        data.put("out_trade_no", token(request.outTradeNo()));
        data.put("out_refund_no", token(request.outRefundNo()));
        data.put("notify_url", refundAccount.spec().refundNotifyUrl());
        data.put("amount", Map.of("refund", request.refundCents(), "total", request.totalCents(), "currency", "CNY"));
        if (refundAccount.spec().mode().equals("PARTNER"))
            data.put("sub_mchid", refundAccount.spec().subMchId());
        return refundFact(refundAccount, call(refundAccount, "POST", "/v3/refund/domestic/refunds", data));
    }
    public RefundFact queryRefund(String merchant, String payee, String no) {
        var a = account(merchant, payee);
        String path = "/v3/refund/domestic/refunds/" + token(no)
                + (a.spec().mode().equals("PARTNER") ? "?sub_mchid=" + a.spec().subMchId() : "");
        return refundFact(a, call(a, "GET", path, null));
    }
    public Notification notification(String key, Map<String, String> headers, String body) {
        var notificationAccount = accounts.get(key);
        require(notificationAccount != null, "WECHAT_ACCOUNT_NOT_CONFIGURED");
        WechatV3Crypto.verify(notificationAccount.trusted(), headers, body, clock);
        var envelope = map(codec.parse(body));
        String event = string(envelope, "event_type"), id = string(envelope, "id");
        var resource = map(envelope.get("resource"));
        require("AEAD_AES_256_GCM".equals(resource.get("algorithm")), "WECHAT_ALGORITHM_UNSUPPORTED");
        var data = map(codec.parse(WechatV3Crypto.decrypt(notificationAccount.apiKey(), string(resource, "nonce"),
                (String) resource.get("associated_data"), string(resource, "ciphertext"))));
        if (event.equals("TRANSACTION.SUCCESS"))
            return new Notification(id, event, payment(notificationAccount, data), null);
        if (event.startsWith("REFUND.")) {
            if (notificationAccount.spec().mode().equals("DIRECT"))
                require(notificationAccount.spec().mchId().equals(data.get("mchid")), "WECHAT_ACCOUNT_MISMATCH");
            else
                require(notificationAccount.spec().mchId().equals(data.get("sp_mchid"))
                        && notificationAccount.spec().subMchId().equals(data.get("sub_mchid")),
                        "WECHAT_ACCOUNT_MISMATCH");
            return new Notification(id, event, null, refundFact(notificationAccount, data));
        }
        throw new BusinessException("WECHAT_EVENT_UNSUPPORTED");
    }
    private PaymentFact payment(Loaded a, Map<String, Object> paymentPayload) {
        var accountSpec = a.spec();
        if (accountSpec.mode().equals("DIRECT"))
            require(accountSpec.appId().equals(paymentPayload.get("appid"))
                    && accountSpec.mchId().equals(paymentPayload.get("mchid")), "WECHAT_ACCOUNT_MISMATCH");
        else
            require(accountSpec.mchId().equals(paymentPayload.get("sp_mchid"))
                    && accountSpec.subMchId().equals(paymentPayload.get("sub_mchid"))
                    && accountSpec.appId().equals(paymentPayload.get("sub_appid")), "WECHAT_ACCOUNT_MISMATCH");
        String state = string(paymentPayload, "trade_state");
        boolean succeeded = state.equals("SUCCESS");
        Map<String, Object> amount = paymentPayload.get("amount") instanceof Map<?, ?>
                ? map(paymentPayload.get("amount"))
                : (succeeded ? map(paymentPayload.get("amount")) : Map.of());
        long totalCents = (succeeded || amount.get("total") != null) ? number(amount, "total") : -1L;
        String currency = (succeeded || (amount.get("currency") instanceof String cs && !cs.isBlank()))
                ? string(amount, "currency")
                : "";
        var payer = paymentPayload.get("payer") instanceof Map<?, ?>
                ? map(paymentPayload.get("payer"))
                : Map.<String, Object>of();
        return new PaymentFact(accountSpec.merchantId(), accountSpec.payeeRef(), string(paymentPayload, "out_trade_no"),
                (String) paymentPayload.get("transaction_id"),
                (String) payer.get(accountSpec.mode().equals("DIRECT") ? "openid" : "sub_openid"), totalCents,
                currency, state, resolveSuccessTime(paymentPayload, succeeded));
    }
    private RefundFact refundFact(Loaded a, Map<String, Object> refundPayload) {
        var accountSpec = a.spec();
        // 退款 API 应答不保证包含 mchid；回调若包含则必须与当前受信账户一致。
        if (refundPayload.containsKey("mchid"))
            require(accountSpec.mchId().equals(refundPayload.get("mchid")), "WECHAT_ACCOUNT_MISMATCH");
        if (refundPayload.containsKey("sub_mchid"))
            require(accountSpec.subMchId().equals(refundPayload.get("sub_mchid")), "WECHAT_ACCOUNT_MISMATCH");
        var amount = map(refundPayload.get("amount"));
        String state = refundPayload.containsKey("refund_status")
                ? string(refundPayload, "refund_status")
                : string(refundPayload, "status");
        Instant refundedAt = resolveSuccessTime(refundPayload, state.equals("SUCCESS"));
        return new RefundFact(accountSpec.merchantId(), accountSpec.payeeRef(), string(refundPayload, "out_trade_no"),
                string(refundPayload, "out_refund_no"),
                string(refundPayload, "transaction_id"), string(refundPayload, "refund_id"), number(amount, "total"),
                number(amount, "refund"),
                amount.containsKey("currency")
                        ? string(amount, "currency")
                        : refundPayload.containsKey("refund_status") ? "CNY" : string(amount, "currency"),
                state, refundedAt);
    }
    private static Instant resolveSuccessTime(Map<String, Object> d, boolean succeeded) {
        Object raw = d.get("success_time");
        if (raw == null || (raw instanceof String s && s.isBlank())) {
            if (succeeded) {
                throw new BusinessException("WECHAT_RESPONSE_INVALID");
            }
            return null;
        }
        if (!(raw instanceof String s)) {
            throw new BusinessException("WECHAT_RESPONSE_INVALID");
        }
        return parseWechatTime(s);
    }
    private static Instant parseWechatTime(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException("WECHAT_RESPONSE_INVALID");
        }
        try {
            return java.time.OffsetDateTime.parse(raw).toInstant();
        } catch (java.time.format.DateTimeParseException first) {
            try {
                return Instant.parse(raw);
            } catch (java.time.format.DateTimeParseException second) {
                throw new BusinessException("WECHAT_RESPONSE_INVALID");
            }
        }
    }
    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object v) {
        require(v instanceof Map<?, ?>, "WECHAT_RESPONSE_INVALID");
        return (Map<String, Object>) v;
    }
    private static String string(Map<String, Object> m, String key) {
        Object v = m.get(key);
        require(v instanceof String && !((String) v).isBlank(), "WECHAT_RESPONSE_INVALID");
        return (String) v;
    }
    private static long number(Map<String, Object> m, String key) {
        try {
            return new java.math.BigDecimal(m.get(key).toString()).longValueExact();
        } catch (Exception e) {
            throw new BusinessException("WECHAT_RESPONSE_INVALID");
        }
    }
}
