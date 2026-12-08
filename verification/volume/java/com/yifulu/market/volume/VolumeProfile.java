package com.yifulu.market.volume;

import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Map;

/**
 * 生产规模基线数据分布配置模型。
 *
 * <p>从 {@code verification/volume/profiles.json} 解析固定随机种子、基准时间及各聚合规模参数，
 * 保证同一档位在重建前后的多次复测中生成完全可复现的数据分布。
 */
public final class VolumeProfile {

    public record Config(
            long seed,
            String baseTimeUtc,
            String searchCategory,
            String searchKeyword,
            Map<String, Profile> profiles) {}

    public record Profile(
            String description,
            int threads,
            int batchSize,
            int users,
            int merchants,
            int multiMerchantCount,
            int megaMerchantPickupPoints,
            int normalMerchantPickupPoints,
            int suppliers,
            int listings,
            int orders,
            int payments,
            int vouchers,
            int refunds,
            int afterSales,
            int shipments,
            int dispatches,
            int invoices,
            int legacyInvoices,
            int commandReceipts,
            int auditEntries,
            int outboxEvents,
            int sessions,
            int reconciliations,
            int quotations,
            int appointments) {}

    public record LoadedProfile(
            String name,
            long seed,
            Instant baseTime,
            String searchCategory,
            String searchKeyword,
            Profile profile) {}

    private VolumeProfile() {
    }

    public static LoadedProfile load(Path configPath, String profileName) throws IOException {
        String raw = Files.readString(configPath, StandardCharsets.UTF_8);
        var codec = new RecordJsonCodec();
        Config config = codec.decode(raw, Config.class);
        if (config == null || config.profiles() == null) {
            throw new IllegalArgumentException("配置文件缺少 profiles 节点: " + configPath);
        }
        Profile profile = config.profiles().get(profileName);
        if (profile == null) {
            throw new IllegalArgumentException(
                    "未知数据档位: " + profileName + "，可选档位: " + config.profiles().keySet());
        }
        return new LoadedProfile(
                profileName,
                config.seed(),
                Instant.parse(config.baseTimeUtc()),
                config.searchCategory(),
                config.searchKeyword(),
                profile);
    }
}
