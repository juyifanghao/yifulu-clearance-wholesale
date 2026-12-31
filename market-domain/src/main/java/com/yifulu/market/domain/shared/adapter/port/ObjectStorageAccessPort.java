package com.yifulu.market.domain.shared.adapter.port;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/**
 * 云无关对象存储与短时效预签名访问领域端口（公私分桶隔离）。
 *
 * <p>设计约束：
 * <ul>
 *   <li>公开媒体（仅商品实拍图 {@link StorageObjectPurpose#PRODUCT}）进入公有桶并经由 CDN / WebP 分发；</li>
 *   <li>敏感凭证（银行水单、资质证明、电子发票、售后举证、仓库入库单）一律强制进入私有桶，仅允许鉴权后签发不超过 60 秒的预签名下载 URL；</li>
 *   <li>本端口位于 {@code domain.shared}，严格保持纯领域、确定性与单向依赖（不反向依赖业务子域，不引入任何框架、网络或时钟依赖）。</li>
 * </ul>
 */
public interface ObjectStorageAccessPort {

    /** 预签名下载链接最大允许有效期（秒）。 */
    long MAX_PRESIGN_TTL_SECONDS = 60L;

    /** 预签名下载链接最大允许有效期。 */
    Duration MAX_PRESIGN_TTL = Duration.ofSeconds(MAX_PRESIGN_TTL_SECONDS);

    /**
     * 受控对象存储业务用途分类（与 {@code EvidencePurpose} 枚举名一一对齐）。
     *
     * <p>仅商品公开图 {@link #PRODUCT} 允许归属 {@link StorageVisibility#PUBLIC_MEDIA}；
     * 其余五类敏感凭证全部强制归属 {@link StorageVisibility#PRIVATE_SENSITIVE}。
     */
    enum StorageObjectPurpose {
        /** 资质证明（敏感，强制私有桶）。 */
        QUALIFICATION,
        /** 商品公开实拍图（公开，允许公有桶 + CDN + WebP）。 */
        PRODUCT,
        /** 银行转账水单（敏感，强制私有桶）。 */
        PAYMENT,
        /** 售后与盘点举证（敏感，强制私有桶）。 */
        AFTERSALES,
        /** 电子发票 PDF（敏感，强制私有桶）。 */
        INVOICE,
        /** 仓库入库单（敏感，强制私有桶）。 */
        WAREHOUSE_RECEIPT;

        /** 按标准枚举名严格解析对象用途，拒绝空值或未知用途。 */
        public static StorageObjectPurpose parse(String rawPurposeCode) {
            if (rawPurposeCode == null || rawPurposeCode.isBlank()) {
                throw new IllegalArgumentException("对象存储用途编码不能为空");
            }
            String normalized = rawPurposeCode.strip();
            for (StorageObjectPurpose candidate : values()) {
                if (candidate.name().equals(normalized)) {
                    return candidate;
                }
            }
            throw new IllegalArgumentException("未知的对象存储用途编码: " + normalized);
        }

        /** 返回该业务用途强制归属的桶可见性级别。 */
        public StorageVisibility visibility() {
            return switch (this) {
                case PRODUCT -> StorageVisibility.PUBLIC_MEDIA;
                case QUALIFICATION, PAYMENT, AFTERSALES, INVOICE, WAREHOUSE_RECEIPT ->
                    StorageVisibility.PRIVATE_SENSITIVE;
            };
        }
    }

    /** 对象可见性与公私分桶物理隔离级别。 */
    enum StorageVisibility {
        /** 公有媒体桶：仅限商品公开图等非敏感公开媒体资源。 */
        PUBLIC_MEDIA,
        /** 私有敏感桶：强制承接水单、资质、发票、售后举证、入库单等敏感凭证。 */
        PRIVATE_SENSITIVE;

        public boolean isPublic() {
            return this == PUBLIC_MEDIA;
        }

        public boolean isPrivate() {
            return this == PRIVATE_SENSITIVE;
        }

        /**
         * 按业务用途强校验并映射目标桶可见性。
         *
         * <p>仅商品公开图 {@link StorageObjectPurpose#PRODUCT} 允许进入 {@link #PUBLIC_MEDIA}；
         * 水单、资质、发票、售后举证与仓库入库单全部强制归属 {@link #PRIVATE_SENSITIVE}。
         */
        public static StorageVisibility forPurpose(StorageObjectPurpose purpose) {
            if (purpose == null) {
                throw new IllegalArgumentException("对象存储用途不能为空");
            }
            return purpose.visibility();
        }

        /** 按业务用途编码（如 {@code EvidencePurpose.name()}）强校验并映射目标桶可见性。 */
        public static StorageVisibility forPurposeCode(String purposeCode) {
            return forPurpose(StorageObjectPurpose.parse(purposeCode));
        }

        /**
         * 校验当前桶级别是否允许承接指定业务用途，严禁将敏感凭证写入或映射至公有桶。
         */
        public void requireAllowsPurpose(StorageObjectPurpose purpose) {
            StorageVisibility required = forPurpose(purpose);
            if (this == PUBLIC_MEDIA && required == PRIVATE_SENSITIVE) {
                throw new BusinessException(CommonErrorCode.FORBIDDEN);
            }
        }

        /** 按用途编码校验桶级别合法性，严禁将敏感凭证写入或映射至公有桶。 */
        public void requireAllowsPurposeCode(String purposeCode) {
            requireAllowsPurpose(StorageObjectPurpose.parse(purposeCode));
        }
    }

    /**
     * 受控短时效预签名下载链接值对象。
     *
     * @param url 签名后的目标下载 URL
     * @param expiresAt 链接绝对过期时间（UTC）
     * @param visibility 归属桶可见性级别
     * @param objectKey 受控前缀规范化后的对象键
     */
    record PresignedDownloadUrl(
            String url,
            Instant expiresAt,
            StorageVisibility visibility,
            String objectKey) {

        public PresignedDownloadUrl {
            if (url == null || url.isBlank()) {
                throw new IllegalArgumentException("预签名 URL 不能为空");
            }
            Objects.requireNonNull(expiresAt, "expiresAt");
            Objects.requireNonNull(visibility, "visibility");
            if (objectKey == null || objectKey.isBlank()) {
                throw new IllegalArgumentException("对象键不能为空");
            }
        }
    }

    /**
     * 公有桶 CDN 媒体访问链接值对象（严禁承载私有敏感对象）。
     *
     * @param url 目标公有访问或 CDN URL
     * @param expiresAt 过期时间（公有 CDN 链接长期有效，通常为 {@code null}）
     * @param visibility 桶级别，强制为 {@link StorageVisibility#PUBLIC_MEDIA}
     * @param objectKey 受控前缀规范化后的对象键
     * @param webpApplied 是否已附加 WebP 图片处理参数
     */
    record PublicMediaUrl(
            String url,
            Instant expiresAt,
            StorageVisibility visibility,
            String objectKey,
            boolean webpApplied) {

        public PublicMediaUrl {
            if (url == null || url.isBlank()) {
                throw new IllegalArgumentException("公有媒体 URL 不能为空");
            }
            Objects.requireNonNull(visibility, "visibility");
            BusinessException.require(visibility == StorageVisibility.PUBLIC_MEDIA, CommonErrorCode.FORBIDDEN);
            if (objectKey == null || objectKey.isBlank()) {
                throw new IllegalArgumentException("对象键不能为空");
            }
        }
    }

    /**
     * 校验预签名下载 URL 的有效期，严格限制在 {@code (0, 60s]} 且不少于 1 秒（S3 整数秒精度）。
     */
    static void validatePresignTtl(Duration ttl) {
        if (ttl == null || ttl.isZero() || ttl.isNegative()
                || ttl.getSeconds() < 1L
                || ttl.compareTo(MAX_PRESIGN_TTL) > 0) {
            throw new BusinessException(CommonErrorCode.INVALID_TIME_RANGE);
        }
    }

    /** 按桶可见性分类写入对象并返回受控规范化后的对象键。 */
    String putObject(StorageVisibility visibility, String logicalKey, byte[] bytes, String contentType);

    /** 校验桶级别与业务用途一致后写入对象，防止敏感用途误入公有桶。 */
    default String putObject(
            StorageVisibility visibility,
            StorageObjectPurpose purpose,
            String logicalKey,
            byte[] bytes,
            String contentType) {
        Objects.requireNonNull(visibility, "visibility");
        visibility.requireAllowsPurpose(purpose);
        return putObject(visibility, logicalKey, bytes, contentType);
    }

    /** 按业务用途自动分流公私桶并写入对象。 */
    default String putForPurpose(StorageObjectPurpose purpose, String logicalKey, byte[] bytes, String contentType) {
        return putObject(StorageVisibility.forPurpose(purpose), logicalKey, bytes, contentType);
    }

    /** 按桶可见性分类读取对象完整字节；对象不存在时抛出 {@link CommonErrorCode#NOT_FOUND}。 */
    byte[] getObject(StorageVisibility visibility, String objectKey);

    /**
     * 领域层纯 JDK 字节流抽象（不引入 {@code java.io.*} 依赖），供本地单机模式流式读取对象并确保底层句柄可确定关闭。
     */
    interface ObjectByteStream extends AutoCloseable {
        /** 读取至多 {@code length} 字节写入 {@code buffer[offset..offset+length)}，到达流尾返回 {@code -1}。 */
        int read(byte[] buffer, int offset, int length);

        @Override
        void close();
    }

    /**
     * 按桶可见性分类打开对象受控字节流并限制最大字节数，避免本地单机模式将大图整块读入 JVM 堆。
     * 默认实现回退至 {@link #getObject(StorageVisibility, String)}。
     */
    default ObjectByteStream openObjectStream(StorageVisibility visibility, String objectKey, long maxBytes) {
        if (maxBytes < 0L) {
            throw new IllegalArgumentException("maxBytes must be >= 0");
        }
        byte[] bytes = getObject(visibility, objectKey);
        if (bytes.length > maxBytes) {
            throw new IllegalStateException("Object size exceeds maxBytes limit: " + bytes.length);
        }
        return new ObjectByteStream() {
            private int pos;

            @Override
            public int read(byte[] buffer, int offset, int length) {
                Objects.checkFromIndexSize(offset, length, buffer.length);
                if (length == 0) {
                    return 0;
                }
                if (pos >= bytes.length) {
                    return -1;
                }
                int count = Math.min(length, bytes.length - pos);
                System.arraycopy(bytes, pos, buffer, offset, count);
                pos += count;
                return count;
            }

            @Override
            public void close() {
                pos = bytes.length;
            }
        };
    }

    /** 按桶可见性分类幂等删除对象（对象不存在时视为成功）。 */
    void deleteObjectIfExists(StorageVisibility visibility, String objectKey);

    /** 签发受控短时效预签名下载 URL，{@code ttl} 必须在 {@code (0, 60s]} 内。 */
    PresignedDownloadUrl presignDownload(StorageVisibility visibility, String objectKey, Duration ttl);

    /** 校验桶级别与业务用途一致后签发短时效预签名下载 URL。 */
    default PresignedDownloadUrl presignDownload(
            StorageVisibility visibility,
            StorageObjectPurpose purpose,
            String objectKey,
            Duration ttl) {
        Objects.requireNonNull(visibility, "visibility");
        visibility.requireAllowsPurpose(purpose);
        validatePresignTtl(ttl);
        return presignDownload(visibility, objectKey, ttl);
    }

    /** 按业务用途自动定位所属桶并签发短时效预签名下载 URL。 */
    default PresignedDownloadUrl presignDownloadForPurpose(
            StorageObjectPurpose purpose,
            String objectKey,
            Duration ttl) {
        validatePresignTtl(ttl);
        return presignDownload(StorageVisibility.forPurpose(purpose), objectKey, ttl);
    }

    /**
     * 生成公有桶 CDN 媒体访问链接（可选附加 WebP 图片处理参数）。
     *
     * <p>若传入 {@link StorageVisibility#PRIVATE_SENSITIVE}，实现必须立即抛出 {@link CommonErrorCode#FORBIDDEN}。
     */
    PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp);

    /**
     * 是否支持直接向浏览器下发外部对象存储 URL（公有桶 CDN 链接 / 私有桶不超过 60 秒的预签名链接）。
     *
     * <p>外部 S3/OSS 适配器默认返回 {@code true}，下载端点直接返回公有 CDN URL 或 {@code 302} 预签名重定向而不将文件字节读入 JVM 堆；
     * 仅未启用外部对象存储的本地单机/测试适配器返回 {@code false}，回退至本地受控字节流下载。
     */
    default boolean supportsExternalUrlDelivery() {
        return true;
    }

    /** 存储健康探活：需同时校验公有桶与私有桶可达。 */
    boolean healthy();
}
