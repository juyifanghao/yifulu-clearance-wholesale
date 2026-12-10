package com.yifulu.market.cases.shared;

import java.util.Objects;

/**
 * 分布式后台任务租约失锁围栏异常：
 * 当 {@link JobLeaseCoordinator} 续租校验发现当前实例不再持有租约时立即抛出，
 * 强制中止当前批次剩余条目执行，阻断多实例失锁双跑。
 */
public final class LeaseLostException extends RuntimeException {
    private final String leaseName;
    private final String holderToken;

    public LeaseLostException(String leaseName, String holderToken) {
        super("Scheduler lease lost: lease=" + Objects.requireNonNull(leaseName, "leaseName")
                + ", holder=" + Objects.requireNonNull(holderToken, "holderToken"));
        this.leaseName = leaseName;
        this.holderToken = holderToken;
    }

    public String leaseName() {
        return leaseName;
    }

    public String holderToken() {
        return holderToken;
    }
}
