package com.yifulu.market.cases.kernel.port;

/** 业务同事务追加操作审计日志端口。 */
public interface KernelAuditPort {
    void append(KernelAuditRecord auditRecord);
}
