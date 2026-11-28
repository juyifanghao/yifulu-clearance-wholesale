# 第二轮源码命名与领域依赖审查

## 主线重放（36e51c6）

以包含 #76、#81、#82、#84、#87、#88、#90 的主线业务实现为起点，重新解析构造器、字段、局部声明和实际引用，重放 181 项。供应商派单付款、退款方法中的 `s/a` 分别对应 `caseSupport/recordingActor`。对账、微信补偿、发货登记及供应商派单的实现保留各自已合并的拆分。另经独立复核，门禁纳入异常参数，微信支付查询与退款提交的两个跨段落异常分别命名为 `paymentQueryFailure` 和 `refundSubmissionFailure`。下文的旧位置和数量描述原切片。

#76 已合入的 `PaymentCapture.canConfirmReservation(TradeOrder, StockReservation, Instant)` 同时核对订单与库存预留。主线改名前扫描已经包含 `payment -> trade` 和 `payment -> inventory`；两条有向边列入门禁基线，其余新增边仍须评审。


比较基线为 `e25b22d`。七个 Java 模块、Spring 接入、测试、verification 和分析工具均进入编译器盘点。客户端、脚本、模板、样式和数据库迁移另用各自的语法分析器读取。此次改名集中在 Case 层。

## 已核对的证据

| 交付物 | 如何使用 |
|---|---|
| [逐源文件索引](source-counts.tsv) | 332 个源文件，逐文件给出解析器、条目数、命名候选数和语法恢复节点数。 |
| [改名记录](renames.tsv) | 212 个声明、1,691 处已解析引用，含基线行号、最终行号、声明者、解析类型、名称和基线优先级。 |
| [剩余 Java 命名候选](findings.tsv) | 生产 Java 剩余 16 项 P2、47 项 P3，含起止行、声明种类及使用次数。Case 的长跨度单字母变量由 114 项降至 0。 |
| [领域图](domain.mmd) · [逐边证据](domain-edges.tsv) | 14 个领域包，17 条跨域依赖。每条边可追到源码行和解析后的目标类型。 |

P2/P3 是**命名审查优先级**。对生产 Java 中有使用点的单字母变量，声明与本文件最远一次使用相距至少 8 行时列入报告。字段或跨度至少 30 行列 P2，其他列 P3。基线的 114 项中有 84 项名为 `a/s/p/o/r/m/q`。改名清单也包含同一业务流程里的短作用域变量及经过授权路径核对的 `actor`。未达阈值的主动改名标为 `reviewed`。

- **支付凭证复核**用 `voucherReviewer` 表示持有银行核验权限的操作人。下单入口使用 `buyer`，微信回调和人工确认共用的落款参数使用 `recordingActor`。[PaymentCases.java，第 151 行](../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L151)
- **对账匹配**中的 `p` 是字符串 `payeeRef`，超时关单中的 `p` 是可能缺席的 `existingPayment`。两者的声明、引用和作用域独立核对。[ReconciliationCases.java，第 430 行](../../../market-case/src/main/java/com/yifulu/market/cases/ReconciliationCases.java#L430) · [ReliabilityJobs.java，第 96 行](../../../market-case/src/main/java/com/yifulu/market/cases/ReliabilityJobs.java#L96)
- **领域边**来自正式领域源码内已解析的类型或成员使用，忽略 import 以及域内自环。例如定价实现使 `trade → catalog` 和 `trade → wholesale` 均成立。14 个节点包括只有入边的 `shared`。[CheckoutPricing.java，第 13 行](../../../market-domain/src/main/java/com/yifulu/market/domain/trade/service/CheckoutPricing.java#L13) · [CheckoutPricing.java，第 34 行](../../../market-domain/src/main/java/com/yifulu/market/domain/trade/service/CheckoutPricing.java#L34)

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

CI 在 Maven 完成后通过已有交付入口 `python tools/check_delivery.py` 执行 `python tools/naming/audit.py --java-only --check`。解析错误、有长跨度单字母名的可改 Case 声明、或未审查的新跨域边会使门禁失败。新增依赖确有业务依据时，核对 `domain-uses.tsv` 并审查 `tools/naming/domain-edges.allow` 的变更。

## 在最新树应用新的改名

先保存改名前的报告，再从**当前**源码生成 TSV 计划。模板使用独占创建。填写所选行的 `new` 列，空白行会跳过。源码发生变化时重新生成并复核该计划。

```sh
python tools/naming/audit.py --java-only --out .build/before-rename
python tools/naming/rename.py --template .build/review-plan.tsv
# 填写并核对 new 列，再执行以下命令
python tools/naming/rename.py --apply .build/review-plan.tsv
mvn -B -ntp spotless:apply
python tools/naming/audit.py --check --compare .build/before-rename
mvn -B -ntp clean verify
```

模板列出 Case 中可定位的短名（至多 5 个字符），仅开放私有字段、方法参数及局部绑定。record 组件、类型、方法名及字符串不参与替换。工具在写入前核对文件摘要、声明者、类型、声明序号、名称和 UTF-16 源码位置；按 javac Element 收集引用，写入后重新编译分析。遇到名称遮蔽、编译错误或绑定变化会拒绝结果并恢复本次已写且未被他人改动的文件。请在独立工作树中运行。

`--compare` 适用于纯改名批次。它比较项目内显式引用指向的声明序列、record 组件和枚举常量、正式 Java 字符串字面量以及迁移 SQL 内容。请对有业务变更的合并结果重新建立比较起点。基线行号用于追溯；当前树的路径行号以重跑结果为准。
