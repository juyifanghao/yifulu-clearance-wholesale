> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 第二轮集成运行证据

各行记录一次独立运行。JUnit 汇总包含内嵌的业务场景；MySqlVerification 数字单列，不能与 JUnit 数量相加。所有数据库均为本机隔离的 MySQL 8.0.31 测试实例。标注的提交由对应工作树识别；保留 Maven 日志名及其内容 SHA-256。

| Git 提交 | 范围 | Maven | JUnit 测试数/失败/错误/跳过（Surefire；Failsafe） | MySqlVerification 通过数 | 原始文件 | SHA-256 |
|---|---|---|---|---:|---|---|
| `2c363b7` | 恢复、上传、JDBC 与支付组合 | 通过 | 31/0/0/0；16/0/0/0 | 21 | `ddd-r2-restore-758ba1e-integration-full.log` | `0aa2ea553c8ae6b7b31e3d92fd260cc9dabe6422e3a71a1f367d157c7838556d` |
| `d433300` | 支付、退款、履约、JDBC 组合 | 通过 | 31/0/0/0；16/0/0/0 | 22 | `ddd-r2-core-check-mysql-final.log` | `103f99d2941c4cf697b40814afdeed785b37df6a0c26afe8f6d882656497183d` |
| `114f41d` | 账单作用域及金额匹配 | 通过 | 30/0/0/0；16/0/0/0 | 20 | `ddd-r2-statement-matching-mysql-final.log` | `3c9f24e7ce852e9c60ffbfff6e78ec23a02c54696c148d652aecacba0d514e2f` |
| `dc252f3` | 运维路由与密文轮换审计 | 通过 | 31/0/0/0；16/0/0/0 | 20 | `ddd-r2-admin-maintenance-dc252f3-1795855884714059600-mysql.log` | `1691724d4f9ae42d9906de063183249fcd933a7e16e524b4718f13e54bf43baf` |
| `cb35d0b` | 账单、支付、履约、DAO、渠道适配器、运维路由 | 通过 | 32/0/0/0；16/0/0/0 | 22 | `ddd-r2-verified-core-cb35d0b-1795856179994556800-mysql.log` | `2955779095eda54599251fb9250622a6c6f278ea8f89c4493a6fa1d5b860b3e8` |
| `70afe73` | 回执、预约和密文轮换组合，浏览器期间本地端口拒绝连接 | 失败 | 53/0/0/0；16/1/0/0 | 22 | `ddd-r2-access-verification-70afe73-1795857031101282600-mysql.log` | `feadf70a420a3e273036fd923baa90bcddf953a5ab3bcc032b6903cc0d107a69` |
| `70afe73` | 同提交定点复核，21 项单测与 Spring/MySQL 浏览器 IT | 通过 | 21/0/0/0；1/0/0/0 | 未记录 | `ddd-r2-access-verification-70afe73-1795857864556598500-mysql.log` | `5e18fcdf5e37bc507ef484516515107bac0ff6111be4f6b4b4b31f6a755e4ac5` |
| `c566b9d` | Windows 工作副本换行不符合 Spotless；源码编译前停止 | 失败 | 未运行 | 未记录 | `ddd-r2-capture-eligibility-c566b9d-1795858547700471200-mysql.log` | `c1d363bdf6de35b7ef696a9fbf8f7a8f30d9f7a608a6a8551ab14b3160f6a592` |
| `c566b9d` | 工作副本执行 Spotless，Git 代码差异为零后完整复核 | 通过 | 33/0/0/0；16/0/0/0 | 22 | `ddd-r2-capture-eligibility-c566b9d-1795858710897591800-mysql.log` | `b8dd61e8425e034318e0f2b099ddecda23b3a25c449ca0c8e543dc75b5145bb4` |

## 浏览器失败与复核

#73 的旧 B008 记录为等待“商品与报价”控件 30 秒超时。该运行没有 DOM 快照。#83 改为隔离 Maven 与 Node 的标准流，以保留原有退出码和超时断言。

集成提交 `70afe73` 另有一轮 B001–B009 均失败。B008 导航返回 `ERR_CONNECTION_REFUSED`，B001 与 B002 同时记录 `ECONNREFUSED 127.0.0.1:57229`。17:12:58 系统日志记录 Windows 事件 2004（可提交虚拟内存不足）；测试宿主退出原因未捕获。失败 JSON 与日志在复核前留存。之后在同一提交定点运行，保留断言与启动流程，限制 JVM 内存并另设 JVM 错误文件路径，9/9 通过。首次完整构建的失败仍列在上表。

- 失败原件 `browser-spring-mysql-e2e-summary.json`，SHA-256 `211b71ad5ef195567d526be45dcae6b0bb4632767eb2295c15d758afcb5a0e87`。
- 失败原件 `browser-spring-mysql-e2e.log`，SHA-256 `2aa0e02e550111a856a06074852add6e26d0d44fd560396b8c88ffdc4ee2b1cf`。
