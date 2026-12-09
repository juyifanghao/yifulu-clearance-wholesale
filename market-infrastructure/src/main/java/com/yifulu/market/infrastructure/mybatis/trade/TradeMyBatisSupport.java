package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.function.Function;
import org.apache.ibatis.session.SqlSession;

/** 交易与下单前链路 MyBatis 仓储公共辅助（Mapper 注册清单、UTC 毫秒换算、交付字段加解密与分页校验）。 */
public final class TradeMyBatisSupport {
    public static final int MAX_PAGE_LIMIT = 1000;

    private TradeMyBatisSupport() {
    }

    /** 返回本业务域全部 5 个受控原生 MyBatis Mapper 接口清单，便于构造受控 SqlSessionFactory。 */
    public static List<Class<?>> allMappers() {
        return List.of(
                CartMapper.class,
                QuotationMapper.class,
                AppointmentMapper.class,
                CheckoutQuoteMapper.class,
                TradeOrderMapper.class);
    }

    static <T> T inReadSnapshot(SpringMyBatisTx tx, Function<SqlSession, T> work) {
        try {
            return tx.inReadSnapshot(work);
        } catch (RuntimeException ex) {
            throw TradeSqlExceptionTranslator.translate(ex);
        }
    }

    static <T> T inWriteSession(SpringMyBatisTx tx, Function<SqlSession, T> work) {
        try {
            return tx.inWriteTransaction(work);
        } catch (RuntimeException ex) {
            throw TradeSqlExceptionTranslator.translate(ex);
        }
    }

    static <T> T inActiveWriteSession(SpringMyBatisTx tx, Function<SqlSession, T> work) {
        try {
            return tx.inActiveWriteSession(work);
        } catch (RuntimeException ex) {
            throw TradeSqlExceptionTranslator.translate(ex);
        }
    }

    /** 将 Instant 按 UTC 截断至毫秒精度并转为 DATETIME(3) 对应的 LocalDateTime。 */
    public static LocalDateTime toUtcDateTime(Instant instant) {
        return instant == null
                ? null
                : LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    /** 获取当前 UTC 毫秒精度时间。 */
    public static LocalDateTime nowUtc(Clock clock) {
        return toUtcDateTime(clock.instant());
    }

    /** 将数据库 UTC DATETIME(3) 还原为 Instant。 */
    public static Instant toInstant(LocalDateTime dateTime) {
        return dateTime == null ? null : dateTime.toInstant(ZoneOffset.UTC);
    }

    /** 校验分页或批量查询条数上限，避免非法参数或无界查询。 */
    public static int validateLimit(int limit) {
        if (limit <= 0 || limit > MAX_PAGE_LIMIT) {
            throw new BusinessException(CommonErrorCode.INVALID_QUANTITY);
        }
        return limit;
    }

    /** 校验游标分页锚点：首页时两项皆空，续页时两项皆非空。 */
    public static boolean hasCursor(Instant beforeCreatedAt, String beforeId) {
        boolean hasTime = beforeCreatedAt != null;
        boolean hasId = beforeId != null && !beforeId.isBlank();
        if (hasTime != hasId) {
            throw new BusinessException(CommonErrorCode.INVALID_TIME_RANGE);
        }
        return hasTime;
    }

    /** 判断字符串是否为空或纯空白。 */
    public static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    /** 将可空字符串规整为非空字符串（null -> ""）。 */
    public static String nonNull(String value) {
        return value == null ? "" : value;
    }

    /** 将空字符串转为 null，供可空加密列落库使用。 */
    public static String emptyToNull(String value) {
        return value == null || value.isEmpty() ? null : value;
    }

    /** 校验期望乐观锁版本号非负。 */
    public static void requireValidExpectedVersion(long expectedVersion) {
        if (expectedVersion < 0) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
    }

    /** 对交付信息与收款主体执行绑定 (tableName, primaryKey, columnName) AAD 的字段级加密。 */
    public static EncryptedDeliveryPayload encryptDeliveryAndPayee(
            FieldCryptoSupport crypto,
            String tableName,
            String primaryKey,
            Delivery delivery,
            String payeeRef) {
        String receiverEnc = crypto.encryptField(tableName, primaryKey, "receiver_enc", delivery.receiver());
        String phoneEnc = crypto.encryptField(tableName, primaryKey, "phone_enc", delivery.phone());
        String addressEnc = crypto.encryptField(tableName, primaryKey, "address_enc", delivery.address());
        String pickupPhoneEnc = crypto.encryptNullableField(
                tableName, primaryKey, "pickup_point_phone_enc", emptyToNull(delivery.pickupPointPhone()));
        String payeeRefEnc = crypto.encryptField(tableName, primaryKey, "payee_ref_enc", nonNull(payeeRef));
        return new EncryptedDeliveryPayload(receiverEnc, phoneEnc, addressEnc, pickupPhoneEnc, payeeRefEnc);
    }

    /** 对交付信息执行绑定 (tableName, primaryKey, columnName) AAD 的字段级解密并重建 Delivery 值对象。 */
    public static Delivery decryptDelivery(
            FieldCryptoSupport crypto,
            String tableName,
            String primaryKey,
            String deliveryMethod,
            String receiverEnc,
            String phoneEnc,
            String addressEnc,
            String pickupPointId,
            String pickupPointName,
            String pickupPointPhoneEnc,
            String pickupPointHours) {
        String receiver = crypto.decryptField(tableName, primaryKey, "receiver_enc", receiverEnc);
        String phone = crypto.decryptField(tableName, primaryKey, "phone_enc", phoneEnc);
        String address = crypto.decryptField(tableName, primaryKey, "address_enc", addressEnc);
        String pickupPhone = crypto.decryptNullableField(
                tableName, primaryKey, "pickup_point_phone_enc", pickupPointPhoneEnc);
        return new Delivery(
                deliveryMethod,
                receiver,
                phone,
                address,
                pickupPointId,
                pickupPointName,
                pickupPhone,
                pickupPointHours);
    }

    /** 交付与收款主体 5 个加密列的不可变打包结果。 */
    public record EncryptedDeliveryPayload(
            String receiverEnc,
            String phoneEnc,
            String addressEnc,
            String pickupPointPhoneEnc,
            String payeeRefEnc) {}
}
