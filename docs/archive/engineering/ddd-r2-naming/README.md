> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 第二轮源码命名与领域依赖审查

比较基线为 `e25b22d`。七个 Java 模块、Spring 接入、测试、verification 和分析工具均进入编译器盘点。客户端、脚本、模板、样式和数据库迁移另用各自的语法分析器读取。首轮改名集中在 Case 层，后续处理覆盖领域、基础设施和 HTTP 入口。

## 主线重放（36e51c6）

以包含 #76、#81、#82、#84、#87、#88、#90 的主线业务实现为起点，重新解析构造器、字段、局部声明和实际引用，重放 181 项。供应商派单付款、退款方法中的 `s/a` 分别对应 `caseSupport/recordingActor`。对账、微信补偿、发货登记及供应商派单的实现保留各自已合并的拆分。另经独立复核，门禁纳入异常参数，微信支付查询与退款提交的两个跨段落异常分别命名为 `paymentQueryFailure` 和 `refundSubmissionFailure`。下文的旧位置和数量描述原切片。

订单聚合按状态和支付时刻判定是否可收款，库存预留聚合判定是否仍为 RESERVED。用例在原事务中锁定预留并组合两个判定，门禁禁止支付领域重新引入对 trade 和 inventory 的依赖。

## 生产 Java 剩余项

`1fa2c3d` 是可交付基线。它以 `087961a` 为父提交，通过原有 `tools/check_delivery.py` 调用命名门禁。已在本地重跑旧提交 `0435034` 和替代基线的离线 Maven、全量扫描与纯改名契约比对，两者均复现下表的 16 项 P2 和 47 项 P3。

[63 项处理记录](../../../engineering/ddd-r2-naming/remaining-decisions.tsv) 按基线路径、声明行、最远使用行及严重度，逐项给出所属方法或类型、改名后行号、名称、引用数和业务或算法用途。此次共改 16 个生产文件、875 处显式引用。JSON 构造器的 `componentIndex` 同时对应组件、签名和参数数组，IPv4 的 `octetIndex` 对应每段地址的输出位置。三条目录投影语句各自绑定不同列，分别命名为 `updateLotProjection`、`updateOfferProjection` 和 `upsertListingProjection`。

同一分析器在改名前以非零退出并报告 63 条，格式化后复跑为 0。CI 继续通过既有交付入口执行门禁，检查所有生产 Java 的候选，沿用原跨度与严重度规则。扫描失败、命名违规或新增跨域依赖均导致失败。命名检查逐条应用于当前源码。

## #86 合并后的主线落地

在 #86 主线提交 `58c2752` 上重放后，随 #92、#91 更新至 `eb28845`，按此业务树的 javac 声明及源码摘要重新生成计划。#85、#94 合入后在 `8de0e03` 重扫，52 个声明的文件摘要、位置及引用数均一致，新增回执鉴权和预约回复代码没有触发此规则。保留 #91 中由对账与平台维护用例执行的鉴权、轮换及审计，HTTP 路由继续调用这些用例。原 63 项中，微信网关的 10 项和拆分后 JDBC 的 6 项已在主线获得业务名，保留主线实现。其余 47 项按当前绑定重放。#86 的异常参数规则在扩大到生产 Java 后，另识别 5 项，分别属于文件后端初始化、JDBC 事务失败、上传预检、对账预检和请求处理。逐项基线行号、类型、目标名称及显式引用数见 [实际主线重放记录](../../../engineering/ddd-r2-naming/main-replay.tsv)。

## JDBC、支付与 API 试合并

独立临时检出合并了 JDBC `364e726`、支付 `3926004` 和 API `e347345`，得到 `78506c2`。这三个功能头的组合单独执行了 Maven test 和全生产 Java 门禁。该组合源于 `e25b22d`，没有包含两个命名切片。正式集成时需按下节在实际 HEAD 上重扫。

[新增生产文件覆盖表](../../../engineering/ddd-r2-naming/merge-preview-coverage.tsv) 登记了 20 个新增 Java 文件的声明数和改名前 P2/P3 数量。10 项在 `JdbcQueries`、`JdbcRepository`、`JdbcCatalogProjection`，4 项在 `SupplierDispatchSettlement`。支付领域服务、其仓储接口和适配器，以及新 API DTO、请求/响应映射与历史快照类在本规则下均为 0。结算辅助类的两个 `recordingActor` 分别随付款创建、退款同步的代发事件落款。

[14 项试合并改名计划](../../../engineering/ddd-r2-naming/merge-preview-plan.tsv) 绑定完整文件摘要、所属声明、类型和 ordinal，附原始行号、严重度和引用数。已在试合并树实跑该计划，核对 4 个文件的绑定和受保护契约，并在格式化后确认这 20 个新增文件的候选归零。这份计划对应上述三个功能头。集成其他版本时，从实际业务树重新生成模板并核对声明。

同次试合并另检出两条新增领域边。首处均位于 `market-domain/src/main/java/com/yifulu/market/domain/payment/service/PaymentCapture.java:12`，参数 `StockReservation` 引入 `payment → inventory`，参数 `TradeOrder` 引入 `payment → trade`。新增边保持门禁失败，交由领域变更评审。

### #82、#88 已改名后的重放

以 #86 `08a8dda` 为起点，依次试合并 #88 `9aa4752`、#82 `d1e1735`、#80 `e347345`，使用后继分支 `eef278e` 的分析器。在此业务树上直接合并后继提交时，`git merge-tree` 报告微信网关、`JdbcUnitOfWork`、`ApiRouter` 三个文件冲突。排练从业务实现重新生成声明模板，按当前文件摘要、声明及引用重放改名。[47 项重放记录](../../../engineering/ddd-r2-naming/merge-replay-82-88.tsv) 含业务树上的路径、行号、类型、声明者、命名依据对应的原名与新名、严重度及引用数。

| 位置 | 对原 63 项的处置 |
|---|---|
| #82 `gateway/wechat/WechatV3Gateway.java:39` 等 | 10 个旧声明随配置、凭据和渠道报文的拆分已获业务名，完整保留业务树文件。迁入 `adapter/port/wechat` 的模拟支付和发货适配器另有 6 个声明，分别按各自绑定重放。 |
| #77 / #88 JDBC | 原 `Tx.c` 由拆分类的 `connection` 承担。原 `syncProjection` 的 5 个短名在现有投影协调器和 DAO 中已经消失。保留 #88 的协调器、DAO 和 PO 原文件；在 `JdbcQueries:80/122/206`、`JdbcRepository:29/37` 及 `JdbcUnitOfWork:151` 重放余下 6 项。 |
| #80 `ApiRouter.java:60/129/187/325/840` | 按新路由器的字段、构造器和三个方法参数重放 5 项；保留新增 handler 和 DTO。 |

共重放 17 个文件的 47 项。Spotless 后，`audit.py --java-only --check --compare` 返回 0，候选从 47 降到 0。两侧绑定摘要均为 `5aae93096f241e4f57e6f35046799612926f24c2fc60da69da8ce47631309cc2`，受保护契约摘要均为 `a32378c6d53cfddf266d41999530fcff7653614f5a72480d29f66cd980115617`。

将 #80 更新至 `211953f` 后，新增变更均在测试、验证和文档中。对带有上述重放的组合树串行执行离线 `mvn clean verify`，35 个测试全部通过，随后生产 Java 命名和领域依赖门禁通过。

#78 `a17855b` 将清仓批次、发货单和批发报价移入各自的 `model/aggregate` 包，#87 `a64ea4c` 的 `SupplierDispatchSettlement.onPayment/onRefund` 仍含 `CaseSupport s` 和 `Actor a`。这是另外两个分支的源码核对，合入时须再用新路径生成模板。

## 首轮快照（0435034 与替代基线）

| 交付物 | 如何使用 |
|---|---|
| [逐源文件索引](../../../engineering/ddd-r2-naming/source-counts.tsv) | 332 个源文件，逐文件给出解析器、条目数、命名候选数和语法恢复节点数。 |
| [改名记录](../../../engineering/ddd-r2-naming/renames.tsv) | 212 个声明、1,691 处已解析引用，含基线行号、最终行号、声明者、解析类型、名称和基线优先级。 |
| [首轮剩余 Java 命名候选](../../../engineering/ddd-r2-naming/findings.tsv) | 生产 Java 剩余 16 项 P2、47 项 P3，含起止行、声明种类及使用次数。Case 的长跨度单字母变量由 114 项降至 0。 |
| [领域图](../../../engineering/ddd-r2-naming/domain.mmd) · [逐边证据](../../../engineering/ddd-r2-naming/domain-edges.tsv) | 14 个领域包，17 条跨域依赖。每条边可追到源码行和解析后的目标类型。 |

P2/P3 是**命名审查优先级**。对生产 Java 中有使用点的单字母变量，声明与本文件最远一次使用相距至少 8 行时列入报告。字段或跨度至少 30 行列 P2，其他列 P3。基线的 114 项中有 84 项名为 `a/s/p/o/r/m/q`。改名清单也包含同一业务流程里的短作用域变量及经过授权路径核对的 `actor`。未达阈值的主动改名标为 `reviewed`。

- **支付凭证复核**用 `voucherReviewer` 表示持有银行核验权限的操作人。下单入口使用 `buyer`，微信回调和人工确认共用的落款参数使用 `recordingActor`。[PaymentCases.java，第 151 行](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L151)
- **对账匹配**中的 `p` 是字符串 `payeeRef`，超时关单中的 `p` 是可能缺席的 `existingPayment`。两者的声明、引用和作用域独立核对。[ReconciliationCases.java，第 430 行](../../../../market-case/src/main/java/com/yifulu/market/cases/ReconciliationCases.java#L430) · [ReliabilityJobs.java，第 96 行](../../../../market-case/src/main/java/com/yifulu/market/cases/ReliabilityJobs.java#L96)
- **领域边**来自正式领域源码内已解析的类型或成员使用，忽略 import 以及域内自环。例如定价实现使 `trade → catalog` 和 `trade → wholesale` 均成立。14 个节点包括只有入边的 `shared`。[CheckoutPricing.java，第 13 行](../../../../market-domain/src/main/java/com/yifulu/market/domain/trade/service/CheckoutPricing.java#L13) · [CheckoutPricing.java，第 34 行](../../../../market-domain/src/main/java/com/yifulu/market/domain/trade/service/CheckoutPricing.java#L34)

## 在合并后的工作树重跑

在目标树根目录使用 JDK 17、Maven 和 Python 3.10+。全仓分析从该树的 Git 文件列表及未忽略的新文件发现源码。已有 Maven 测试结果时复用该树的 Surefire classpath。干净检出直接执行 `python tools/check_delivery.py`；命名检查自动调用 Maven 的 `compile` 和 `dependency:build-classpath` 解析测试作用域依赖，然后用 javac 重新解析源码。该路径不执行 Maven 测试或 verify。已缓存依赖和插件时可通过 Maven 离线配置运行。Java 分析进程的堆上限为 320 MiB。

```sh
mvn -B -ntp clean verify
python -m pip install --target .build/naming-parser -r tools/naming/requirements.txt
python tools/naming/audit.py --check
```

输出目录默认是 `.build/naming`。以下表格均随当前树重新生成。

| 输出 | 范围 |
|---|---|
| `files.tsv`、`source-counts.tsv` | 文件覆盖情况及逐源文件计数。配置、图片、文档等资源在 files 表登记。 |
| `symbols.tsv` | javac 声明种类、所属类型或方法、声明行、静态类型、已解析的显式引用计数、本文件最后使用行。文件内 ordinal 区分同名声明。 |
| `findings.tsv`、`other-names.tsv` | Java 严重度证据；其他语言的单字符语法条目供人工复核，标明生成代码。 |
| `other-symbols.tsv` | TS/TSX/JS 声明、参数及属性，Python 声明和赋值点，HTML/WXML 命名与事件绑定，CSS/WXSS 选择器和属性，MySQL DDL 对象（含迁移中的字面量动态 DDL）。条目可含同一名称的多次出现。 |
| `domain.mmd`、`domain-edges.tsv`、`domain-uses.tsv` | 当前领域图、每条边的首个证据、逐位置和目标类型的证据。覆盖静态引用；运行时反射或字符串路由需另行审查。 |

CI 在 Maven 完成后通过已有交付入口 `python tools/check_delivery.py` 执行 `python tools/naming/audit.py --java-only --check`。解析错误、生产 Java 中命中规则的长跨度单字母声明、或未审查的新跨域边会使门禁失败。新增依赖确有业务依据时，核对 `domain-uses.tsv` 并审查 `tools/naming/domain-edges.allow` 的变更。

## 在最新树应用新的改名

先在合并提交执行 Maven 并记下 `git rev-parse HEAD`，再保存改名前的报告，从**当前**源码生成 TSV 计划。先检查新 JDBC 类、支付领域与 API DTO、mapper 的 `findings.tsv` 和 `domain-uses.tsv` 后再决定改名及每条新领域边的归属。模板使用独占创建。填写所选行的 `new` 列，空白行会跳过。源码发生变化时重新生成并复核该计划。

```sh
python tools/naming/audit.py --java-only --out .build/before-rename
python tools/naming/rename.py --template .build/review-plan.tsv
# 填写并核对 new 列，再执行以下命令
python tools/naming/rename.py --apply .build/review-plan.tsv
mvn -B -ntp spotless:apply
python tools/naming/audit.py --check --compare .build/before-rename
mvn -B -ntp clean verify
```

模板列出生产 Java 中可定位的短名（至多 5 个字符），开放私有字段、私有类型内的字段、方法参数及局部绑定。record 构造参数不进入改写计划。record 组件、类型、方法名及字符串不参与替换。工具在写入前核对文件摘要、声明者、类型、声明序号、名称和 UTF-16 源码位置；按 javac Element 收集引用，写入后重新编译分析。遇到名称遮蔽、编译错误或绑定变化会拒绝结果并恢复本次已写且未被他人改动的文件。请在独立工作树中运行。

`--compare` 适用于纯改名批次。它比较项目内显式引用指向的声明序列、record 组件和枚举常量、正式 Java 字符串字面量以及迁移 SQL 内容。请对有业务变更的合并结果重新建立比较起点。基线行号用于追溯；当前树的路径行号以重跑结果为准。
