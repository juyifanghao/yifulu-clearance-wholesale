# 聚合状态机与业务不变量目录（`spec/invariants`）

本目录是“易富路 B2B 重建计划”阶段 0 的机器可读业务规格，作为新旧后端实现的共同裁判依据，供状态机校验、红队反例、随机序列测试与 TLA+ 建模直接读取。

## 目录结构

```text
spec/invariants/
├── README.md                  # 本说明文档
├── aggregates/                # 全部 38 个聚合的状态机规格（1 聚合 1 文件）
│   └── <AggregateCode>.yaml
├── conservation.yaml          # 跨聚合业务守恒公式（金额、库存、权限、履约等）
└── known-gaps.yaml            # 已识别且登记在案的状态机缺失出口清单（MISSING_EXIT）
```

## 聚合规格字段说明（`aggregates/<AggregateCode>.yaml`）

| 字段 | 含义 |
|---|---|
| `code` | 聚合唯一标识，与 `@AggregateCode` 及 `AggregateTypes.ALL` 一致 |
| `context` | 所属业务子域（对应 `domain.<context>.model.aggregate`） |
| `sensitive` | 是否位于 `AggregateEnvelopeCipher.SENSITIVE_TYPES`（信封加密范围） |
| `aggregate_source` | 聚合根 Java 源码相对路径 |
| `state_enum` | 对应的 Java 状态/状态码枚举源码路径；无独立枚举时为 `null` |
| `secondary_state_enums` | 可选，附带受控状态枚举字段（如 `TradeOrder.paymentState` -> `OrderPaymentState`） |
| `owner` | `ownerId()` 字段的业务语义（无归属人语义时显式注明为空串） |
| `merchant` | `merchantId()` 字段的业务语义（无商家作用域时显式注明为空串） |
| `states` | 完整状态集合；凡存在 `state_enum`，必须与对应 Java 枚举常量集合**完全一致**；对无 `state_enum` 但 Java 聚合声明了 `boolean enabled` / `boolean revoked` 的聚合，分别强制包含 `ACTIVE`/`DISABLED` 或 `REVOKED` |
| `terminal` | 终态列表（有 Java `isTerminal()` 枚举时必须为其子集，且仅此类聚合允许声明 `terminal_exception: true` 的受控例外迁出；无 Java `isTerminal()` 的聚合禁止任何终态对外迁出，且禁止将 `ACTIVE` 或具备可变自环 `(s -> s)` 的活跃态标为终态，其余无枚举终态边界需结合人工与 TLA+ 复核） |
| `transitions` | 每条状态迁移的 `from`、`to`、`trigger_type`（`command` / `job` / `endpoint` / `channel` / `internal`）、`trigger`、`guard`、`source`（受控终态例外须附 `terminal_exception` 与 `terminal_exception_reason`；具备超时/过期/退避上限/租约到期机制的自动边须显式声明 `timeout_transition: true`，仅允许 `job`（及无状态枚举聚合的被动自然过期 `internal -> EXPIRED`，严禁被动 `channel` 回调与接收调用方 `Actor` 参数或交互式人工鉴权的入口），`from` 状态与时间/重试上限词元（不含泛词 `isBefore`）必须由触发方法写闭包（自动跳过纯 `readOnly` 计数/告警方法）、其 1 跳 `*Job*` 活跃扫描方法或被真实引用的受调协同写方法（须含持久化写信号、排除纯只读类与通用名如 `of`）佐证，禁止借跨文件 `market-domain` 片段冒充；`source` 必须指向 `market-*/src/main/java/**/*.java` 实质代码，禁止指向 `CommandId.java`、`market-types` 与纯只读 `*QueryService`/`*Hydrator`/`*View`/`*Projector`；`command` 与非 `command` 触发器均按方法级调用闭包校验同文件行区间无外溢、跨文件非领域调用链与跨文件 `market-domain` 域方法调用链（拒绝类注解/记录头/无关或纯只读域方法）均真实可达且切片耦合聚合；非 `command` 触发器仅允许 `market-case`/`market-infrastructure`/`market-trigger` 运行时写入口并含持久化写信号（仅豁免无状态枚举聚合的被动自然过期边 `-> EXPIRED`），且禁止将 `CommandId` 处理方法伪装为 `internal`） |
| `exits` | 每个**非终态**在 `success` / `failure` / `timeout` / `abandon` 四类情形下的出口；缺失出口一律显式标记 `status: MISSING_EXIT` 并绑定 `gap_id`；`timeout` 出口仅允许由标记 `timeout_transition: true` 的自动超时边支撑（Java `isTerminal()==false` 的在途工作流态禁止任何自环 `timeout`；对无 `isTerminal()` 但存在 `expiresAt`/`isExpired` 入边校验的在架态如 `Listing.PUBLISHED`，禁止声明 `stay_mode: no_timeout_semantics`）；所有在途工作流态（含无 Java `isTerminal()` 的审批/待处理/两阶段中转态如 `WaybillPending`/`APPLIED`/`PENDING_REVIEW`）均禁止在 `success`/`abandon` 指向自身或借 `stay_mode` 规避 `MISSING_EXIT`（仅 `failure` 允许保留 `stay_mode: rollback`）；凡 Java 枚举声明了资源占位谓词（如 `MerchantState.reservesPayeeRef()`）且对当前状态为真，禁止在 `abandon` 上指向自身、声明 `stay_mode: quiescent_archive`、借恢复类非退避触发器（如 `MERCHANT_RESTORE`）或迁往仍持同资源占位的活跃目标态；对存在不可达状态/终态的无 `isTerminal()` 聚合（如 `MixedBatchPolicy`），禁止在 `abandon` 上声明 `stay_mode: quiescent_archive`；正常在途工作流态（非异常冲正态）的 `success` 出口不得全部指向纯取消/关闭/拒收/死信/异常态，且与 `abandon` 重合时不得全部由纯退避触发器（`cancel`/`withdraw`/`delete`）支撑；在途态 `abandon` 出口须由具备明确退避语义且通过 Java 域守卫/资格谓词（如 `isWithdrawable()`/`cancellable()` 及 `UNKNOWN` 显式支持）的迁移边支撑，异常态不得复用与 `success` 相同的退款结算边，依赖 `refund` 触发词的内部边不得指向 `REJECTED` 或被动驳回/异常退款结算方法 |

## 守恒规格字段说明（`conservation.yaml`）

每条规则包含：
- `id`：全局唯一规则编号（如 `CONS-MONEY-01`）；
- `category`：`money` / `inventory` / `permission` / `fulfillment`；
- `description`：中文自然语言描述；
- `formula`：可计算的伪表达式公式（含 `unique_claim['<ns>', ...]` 时须命中 Java 源码动态解析出的真实命名空间，且每条声明的命名空间须至少被规则的一条 `source` 切片覆盖；须含比较/逻辑运算符，拒绝 `X == X` 等平凡同构退化式、字面 `true`/`not false`/常量真比较以及 `X >= C or X < C` / `X == C or X != C` / `X >= 0 or X != 5` / `P or not P` 等互补/重叠恒真析取，且跨聚合/多字段规则强制声明 `>= 2` 个字段并引用至少 2 个不同 `fields` 字段词元）；
- `aggregates`：涉及的聚合类型列表（必须全部在 `AggregateTypes.ALL` 中）；
- `fields`：涉及的关键字段（按 `market-domain` 类型树逐段校验）或 `unique_claim` 真实列名；
- `sources`：对应的源码文件与行号列表（与 `transitions`、`known-gaps.yaml` 统一禁止指向 `CommandId.java`、`market-types` 及纯只读 `*QueryService`/`*Hydrator`/`*View`/`*Projector`；校验器同时验证 `conservation.yaml` 与 `known-gaps.yaml` 的源码切片不得落入构造器，全部 20 条守恒规则的每条 `source` 切片必须真实命中规则实质字段、本规则声明的 `unique_claim` 命名空间或非停用公式业务词元，彻底禁止凭聚合小驼峰变量名或纯泛作用域键绕过）。

## 静态校验边界说明

`verification/python/test_invariant_catalog.py` 是纯 Python 标准库静态结构与源码耦合门禁，而非完整 Java 控制流/符号执行引擎：
- **静态门禁强校验范围**：聚合/敏感加密集合/状态枚举与次级枚举/83 个 `CommandId` 全覆盖、源码路径与方法闭包行区间、非命令写路径与只读查询隔离、`timeout_transition` 源状态与非交互式 `Actor` 约束、在途态 `success`/`abandon` 方向与域守卫、资源占位谓词与过期入边态 `stay_mode` 限制、`MISSING_EXIT ↔ known-gaps.yaml` 双向一致、以及 `conservation.yaml` 多字段非退化公式与按规则命名空间耦合。
- **静态分析固有边界（由阶段 0 可执行套件与 TLA+ 兜底）**：
  1. 同一真实写方法闭包内因条件分支静默跳过导致的部分子态无超时（例如 `WechatShippingSyncCases.prepareUpload` 对 `PENDING(uploadInProgress)` 有 300s 崩溃超时回收至 `DEAD`，但对缺失 `payerOpenId` 的普通 `PENDING` 在 L308-310 直接 `return null`，即 `GAP-WXSHIP-01`），需由阶段 0 TLA+ 模型与随机/反例测试覆核；
  2. 在不破坏多字段、命名空间与运算符约束前提下对守恒伪表达式做等价代数变形的深层运行时语义，由阶段 0 行为与属性测试套件（W2/W3/W5/W7）直接验证。

## 维护与校验

1. 任何新增/删除聚合、变更 `*State` 枚举常量、变更 `CommandId` 或补齐状态机出口时，必须同步更新本目录。
2. 禁止在未同步修复代码与 `known-gaps.yaml` 的情况下擅自删改 `MISSING_EXIT`。
3. 运行机械校验（仅依赖 Python 标准库，不要求额外安装第三方包）：

```powershell
python -m unittest discover -s verification/python -p "test_invariant_catalog.py" -v
```
