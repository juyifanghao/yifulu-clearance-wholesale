# 第三轮集成验收

## 起点及统计口径

2026-11-29 从远端核对到主线 `4b6b0b2598348d7756136edab5a59ffe4bda2d41`，Git tree 为 `f85c4bb964d0da2038f5c1edda6e1d183f729306`。从 PR-00 前的 `750b967` 算起，第一父链增加 27 个提交。从第二轮起点 `e25b22d` 算起增加 19 个提交。前两轮真实运行另见 [分支集成记录](integration.md)。

## #80 的两个不同集成树

| 提交 | 父提交 | 去重入口 | 五个验证维度 | 测试源码中的两处旧引用 |
|---|---|---:|---|---:|
| `cff88fb` | `0364b77`、`8de0e03` | 163 | 78 个 GAP，涉及 26 个入口；11 格含 STATUS，其中 7 格只有 STATUS | 0 |
| `d146e8d` | `cff88fb` | 163 | 690 格有 PASS 见证、125 格 NA | 2 |
| `b982ea5` | `d146e8d` | 163 | 同上，增加执行证据门禁 | 2 |
| `a219182` | `f5b043a` | 163 | 同上 | 0 |
| `f6359e0` | `0b089b1` | 163 | 690 格有 PASS 见证、125 格有 NA 理由；11 格保留旧 STATUS 见证并补有独立 PASS | 0 |

在 `b982ea5` 的 tree `d36cd5a6f3d4a2d736c533555873e365f5733697`，专用 HTTP 路由夹具导入旧版物流工厂，微信验证夹具引用旧版账户嵌套类。该树的 MySQL profile 停在测试编译。远端 `a219182` 更新上述两行，`0b089b1` 合入命名治理所在的主线。远端 `f6359e0` 的 tree 为 `ff2ce4b71303f6653715a32576567aeaa2205815`。对跟踪的 Java、Python、JS/TS、shell、PowerShell、YAML 重新搜索两种旧类型名，均为零匹配。持续验证使用 `tools/check_response_coverage.py` 和 `tools/check_command_http_matrix.py` 核对真实 Surefire XML。

## 独立检出 f6359e0 的 Windows 本地记录

在干净工作树上依次执行 Maven `clean test-compile`、前端构建、Maven `clean verify`、隔离 MySQL 8.0.31 的 `-Pmysql-it clean verify`。各阶段成功。MySQL profile 中的 Spring fat-jar + Chrome 场景 B001 至 B009 全部通过，文件库宿主另行通过 B001 至 B009。JDK 17.0.12、Maven 3.8.8、Node 22.16.0、Python 3.11.9，单 JVM 最大堆 224 MiB。微信与物流使用测试渠道。

本机首轮 `python tools/http_acceptance.py --spawn` 前 72 项成功。H073 中服务日志记录 `REQUEST_TOO_LARGE`，Python 已收到 413 响应头，在读取错误响应体时遇到 Windows 10054。该进程退出 1。一次受控复核给测试 JVM 加 `-Dsun.net.httpserver.nodelay=true` 后，相同 73 项通过。这个观察保留了两次运行各自的结果，TCP 调度与复位的因果关系尚未证实。它发生在独立 JDK 宿主，历史的 B008 导航超时与 Spring 宿主拒连另见 [分支集成记录](integration.md)。

上述运行固定在分支提交；最终主线验收另行固定提交和工作树，对应日志包含 SHA、tree、命令、运行环境、退出码及日志内容摘要。

H073 随后在 `037fffc` 的 Windows JDK 17.0.12 独立宿主上再次出现。保持原 300,030 字节请求和完整错误体断言，仅启用 TCP_NODELAY 的一组 32 次请求中仍有两次失败。JDK 会在关闭 exchange 时丢弃部分未读请求体。`a78e00c` 将独立宿主的默认丢弃预算设为 512 KiB，接收入站请求的默认时限设为 60 秒，保留显式 JVM 配置。候选 64 次均收到完整 413 并匹配正文长度、错误码与 requestId；同一候选将预算调回 64 KiB 后仅 46 次收到完整响应。未提供会话的上传、对账请求，仅发送请求头即可收到 401，两条路由各自超限一字节时均收到 413。挂起正文的单连接在收到完整错误后 60.843 秒关闭。原 HTTP 重启套件在候选上连续两次 73/73。该设置影响 JDK File 宿主的所有入站请求。对超过丢弃预算且仍在发送的客户端，完整错误体仍取决于传输情况。

已从 GitHub Actions 下载两次 B008 导航超时的完整 job 日志。job `140872699013` 的 SHA-256 为 `649cd410e218ec04635a252e73c4adb52c4863fc28c4df119efaa345d8ffe66b`；job `140880545337` 为 `6cb60ce7e0f4960ca6c5eeaaf91b2dd1311bbb5c5d57f21c4298ca4c1f0a6f29`。两者均等待首个“商品与报价”控件点击，30 秒超时。另一次本地运行的连接拒绝摘要 SHA-256 为 `211b71ad5ef195567d526be45dcae6b0bb4632767eb2295c15d758afcb5a0e87`。三个现场分别保留原件。

## 已合入的响应契约与付款事务

#80 于主线提交 `037fffc6c9c2c573be829824322934c65925659a` 合入。PR 头 `341aaf5` 与主线 tree 同为 `d3473f03f2c54263d055d04994d5cdd2e152f2cb`；远端 quality-gate job 为 `141187356759`。该候选上默认 HTTP 宿主 73/73，包括完整读取 H073 响应体。全部 815 格响应矩阵中，690 格有执行见证，125 格适用有理由的协议例外；六个错误例外样本均被拒绝。Surefire 100/100、Failsafe 16/16、MySQL 内部检查 22/22、两种宿主 Chrome 各 9/9。写命令矩阵含 88 个场景的 704 条观察。

#95 以 `0032a8b708b662e36e46b7171988407d7bab4013` 合入。PR 头 `3039074`、独立检出的候选 `f204596` 及主线 squash 的 tree 均为 `04146d70e516e601f0f6431b8859d2d545e56b8e`。远端 quality-gate job 为 `141181526112`。订单负责付款窗口和状态，库存预留负责是否为 RESERVED，原付款用例继续在同一工作单元中认领渠道流水、保存支付、划转库存并创建供应商派单。

独立 MySQL 8.0.31 测试对 PENDING_PAYMENT、CLOSING 分别在截止前 1ns、截止时刻、截止后 1ns 入账。两种订单的前两种时刻都转已付；晚 1ns 即使库存预留延长一小时也进入到账异常。已确认、已释放的预留均未重复扣库。代发订单在末笔审计写入时，事务内可见已付、已售与唯一派单，第二连接仍见旧值；注入失败并回滚后恢复旧值。原键重试后只有一张派单和一条渠道流水认领。将待支付订单的付款状态预置为 PAID 后，原用例仍返回 ORDER_NOT_PAYABLE 并回滚。这些付款事实均来自 TEST 渠道。

## 公共请求与历史回执

#89 于 `0aff7d6cc4218a086fce68d580ee37a818f5e927` 合入，主线、候选合并提交 `8d47bbb` 与 PR 头 `a236748` 的 tree 均为 `e2736975e734b36d46e660865ffd58b10989857b`。远端 quality-gate job 为 `141190351674`。独立复核逐字段核对九种展开请求，执行 54 个包含多处错误的请求，以及标量和专用请求的 1,012 个对照。旧文件库 73 份回执中，72 份成功回放，注销会话返回 401。五份已发布制品与主线基线相同。HTTP 请求、生成客户端和 javaType 元数据按发布契约检验；直接链接旧 Case 内部标量 Java 类型的 JVM 调用方需要迁移。[请求矩阵与历史数据来源](../../api/request-contracts.md)

## PR-00 十三项的复核入口

下表列出在最终提交上需要执行或核对的实现与证据。跨版本比较使用实际迁包前后的两个提交，运行态证据保留各自的提交和 tree。

| 原发现 | 相关交付 | 可独立核对的证据 |
|---|---|---|
| 01 买家成本 | #66、#80 | CheckoutHttpContractTest、CommandActorMatrixTest 中买家／财务订单行，首响和回放均检查明细 |
| 02 HTTP 字段授权 | #80、#85、#89 | 写、专用路由、列表与详情矩阵；ReadViewIdentityContractTest、SpecialRouteContractTest、历史请求回放 |
| 03 持久化类型编码 | #68、#78 | AggregateCodeCompatibilityTest、StableReceiptTypeTest；跨版本读取固定类型码 |
| 04 幂等、审计和事件 | #68、#85、#89、#78 | ReceiptRecoveryAuthorizationTest、九种历史请求的固定回执、MySQL 双向回放 |
| 05 快照与密文 AAD | #68、#77、#78 | JdbcSnapshotMapperTest、PiiEncryptionAndBackupIT、跨版轮换、备份与恢复 |
| 06 清仓、混批定价与运费 | #69 | CheckoutPricingRulesTest、T033、T108、T110、T148 |
| 07 退款分配及守恒 | #71、#76、#87 | RefundFulfillmentAllocationTest、T078、R403、R410 和 M 系列真实事务 |
| 08 证据授权与对账 | #72、#74、#75、#79、#90 | EvidencePublicationIT、LocalBlobStoreTest、ext4 写限额／拒绝删除、M017、M018 |
| 09 收款、派单与补偿 | #76、#81、#87、#90、#95 | 微信补偿 W 系列、MySQL 预留回滚及本节 #95 独立入账验证 |
| 10 通用写仓储 | #70、#76、#84、#87、#96 | 结算、预留与发货沿用原事务；目录查询并发冻结场景、目录读回调的编译边界 |
| 11 JDBC 事务与投影 | #77、#88、#91、#96 | JdbcSnapshotMapperTest、MySqlIT 中 CAS、唯一认领、目录局部更新、分页游标和读快照 |
| 12 长作用域命名 | #86、#93、#78 | 实际源码树的 javac 声明／引用、findings.tsv、领域依赖图、其他语言声明清单 |
| 13 发票红冲浏览器验收 | #67、#73、#83 | B005 回读目标发票，B008 由卖家导航进入并验证刷新及返回。保留原失败及本轮生命周期诊断 |

## 领域命名与运行边界的取舍

小傅哥 xfg-ddd-skills 2.2.4 的 `references/naming.md` 示例对聚合、实体和值使用 Aggregate、Entity、VO 后缀。这里沿用业务词 TradeOrder、OrderLine、Delivery，由子域包、持久化编码、身份及生命周期共同表达职责。订单行有独立 lineId，发货和退款按行引用它，位于订单聚合内；金额和数量保留已发布的 Cents 与整数件数语义。Record 的生成相等性不决定业务身份。把已有类统一改后缀会扩大 Java 调用迁移范围，冻结编码、嵌套 JSON 和生成客户端还有各自独立的兼容责任。验收同时检查实际包路径、源码声明与引用、冻结字段和双版本回放。

公共请求有嵌套领域值时，由 Trigger 将 HTTP 请求转成内部命令并执行原规范化逻辑。HTTP 与 Case 使用相同标量结构时复用 market-api 的请求。响应字段由用途及主体授权决定，例如买家订单行隐藏供应成本，获授权的财务查账保留该字段。加密 AAD、审计与幂等指纹保留各自业务编码。

跨域事务由 Case 持有。库存确认、释放和派单操作在原工作单元内完成；回执异常回查在读取回执的同一事务内重新授权。JDBC 的事务控制、编解码、投影、密钥轮换保留共享连接的技术实现。#96 在 `4c19e53a62222053a0cae491f9b33ff340eba589` 合入，远端 quality-gate job 为 `141184678540`。读目录时同一快照覆盖搜索和商品组装，冻结商家后的下一次查询重新读取权限与可见性，见[目录读契约 ADR](../adr/catalog-read-snapshot.md)。物理数据库结构、真实渠道联调、商业上线及业务签收另有验收范围。
