package com.yifulu.market.trigger;

/** 运行期健康探测端口：向 {@code /api/health} 与 Spring Actuator 暴露存储、磁盘与后台调度状态。 */
public interface HealthProbe {
    boolean storageHealthy();

    boolean diskHealthy();

    boolean schedulerHealthy();

    HealthProbe ALWAYS_UP = new HealthProbe() {
        @Override
        public boolean storageHealthy() {
            return true;
        }

        @Override
        public boolean diskHealthy() {
            return true;
        }

        @Override
        public boolean schedulerHealthy() {
            return true;
        }
    };
}
