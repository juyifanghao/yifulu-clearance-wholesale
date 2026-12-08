# 黄金场景库与黑盒差分裁判（`verification/oracle`）

## 1. 目标与定位

本目录实现阶段 0 的**不依赖实现的黑盒裁判（Golden Oracle）**：
- 使用声明式 YAML HTTP 场景驱动当前系统（`LocalServer`，`STORE_BACKEND=file`，`LIVE_MODE=false`，沙箱支付开启），从完全干净的数据目录运行并录下归一化后的黄金标准答案（`golden/*.json`）。
- 在阶段 2 后端重建过程中，新后端针对同一批 YAML 场景运行 `replay` 模式，与黄金标准答案逐条做 JSON 路径级差分比对；任何不一致要么证明是旧系统的缺陷（登记进 `known-bugs.yaml`），要么判为本次重建的行为回归。

## 2. 为什么选择 Python 3 作为 Runner

运行器选用 **Python 3（标准库 + 仓库既有环境已安装的 PyYAML）**，原因如下：
1. 与仓库现有工程工具链（`tools/verify.py`、`tools/http_acceptance.py`、`tools/run_local.py`、`tools/pre_pr_check.py`）语言一致，零额外 npm 依赖安装，也不触碰冻结的 `clients/admin-web/package.json`。
2. `urllib.request`、`subprocess`、`socket`、`json`、`re`、`pathlib` 在 Windows 环境下进程清理与 UTF-8 编码行为清晰可控，便于精确隔离专属端口（`18083`）与专属数据目录（`runtime-data/phase0-golden-oracle/`）。
3. 原生支持 `python verification/oracle/runner <subcommand>` 包入口直接执行，无需额外构建步骤。

## 3. 目录结构

```text
verification/oracle/
├── README.md                  # 本说明文档
├── known-bugs.yaml            # 录制中发现的疑似缺陷登记表（golden 严禁将明显错误当成标准答案）
├── test_runner.py             # 归一化、差分、断言引擎与外部模式守卫离线单元测试
├── runner/                    # 黑盒裁判 Python 包
│   ├── __init__.py
│   ├── __main__.py            # CLI 入口（record / replay / verify-stability / list）
│   ├── server.py              # LocalServer 专属端口、干净数据目录与源码新鲜度自动重编译管理
│   ├── normalization.py       # 集中式归一化规则（唯一权威文件）
│   ├── diff.py                # JSON 路径级差分比对器
│   ├── engine.py              # YAML 加载、模板变量渲染、HTTP 请求、断言与录制/回放引擎
│   └── fixtures.py            # 确定性 PNG/PDF 媒体夹具与相对时间变量
├── scenarios/                 # 10 条声明式 YAML 业务场景（覆盖主链路与失败分支）
└── golden/                    # record 模式产出的归一化标准答案 JSON（统一 LF 行尾）
```

## 4. 集中归一化规则（`runner/normalization.py`）

全部非确定字段的替换规则集中在 `verification/oracle/runner/normalization.py`：
- **聚合 ID 与跨步骤引用保持**：所有 `<prefix>_<32hex>`（含 `usr`、`mer`、`off`、`lot`、`ord`、`ship`、`as`、`file`、`checkout`、`voucher`、`pp`、`sup`、`disp`、`invp`、`mix`、`quote`、`apt`、`role`、`audit`、`recon`、`unit`、`retry`）在单场景内映射为稳定占位符（如 `<ORD_1>`、`<OFF_1>`），同时作用于 JSON 键与字符串值，因此复合 ID 与文案引用可自动保真（如 `pay_<ORD_1>`、`inv_<ORD_1>`、`refund_<AS_1>`、`merchant:<MER_1>`、`quantities["<OFF_1>"]`）。
- **时间与非空协议字段**：ISO-8601/RFC 3339 时间戳统一替换为 `<TIMESTAMP>`；预支付秒级时间戳 `timeStamp` 替换为 `<EPOCH_SECONDS>`；`requestId` / `nonceStr` **仅在非空白且长度 ≥ 8 时**替换为 `<REQUEST_ID>` / `<NONCE_STR>`（空字符串原样保留以便差分检出协议回归）。
- **确定性文件摘要与随机凭据分离**：
  - `evidence.upload` 返回的 `data.sha256` 与 `binary: true` 下载响应计算的 `sha256` 均为确定性内容摘要，**原样保留在 golden 中不做擦除**，确保能检出哈希计算错误或文件正文损坏；
  - `token`、`apiKey`、8 位数字提货码（`code`/`pickupCode`，不误伤大写英文错误码）、`pickupCodeHash`、含随机 ID 哈希的 `inboxId`/`id` 以及 `SIMULATED_TX_*` / `SIMULATED_REFUND_*` / `SIMULATED_<32hex>` / `SIM_WXS_*` 按场景内首次出现顺序做稳定映射。
- **集合与列表规范化**：对 Java `Set` 序列化的无序标量数组（`categories`、`deliveryMethods`、`roles` 等）、确知按随机 UUID 排序的局部对象列表（`lines`、`pricingBreakdown`、`siblingSkus`、`merchantGroups` 等）以及内嵌 JSON 字符串 `disclosureSnapshot` 做规范排序；通用查询分页列表 `items` **默认保留服务端返回顺序**（如需排序由场景步骤显式配置 `sortListFields`）。

## 5. 命令行用法

所有命令均在仓库根目录（worktree 根目录）下运行。本地隔离模式默认自动比对 `market-*/src/main/java/**/*.java` 源码指纹与 `.build` 字节码，任一源码变更均会自动触发 `javac --release 17` 增量重编译（不会复用过期字节码产生假绿）：

```powershell
# 1. 查看全部声明式场景与状态
python verification/oracle/runner list

# 2. 录制全部活跃场景的黄金标准答案（自动在 18083 端口与干净数据目录启动 LocalServer）
python verification/oracle/runner record

# 3. 仅录制单个场景
python verification/oracle/runner record --scenario 02-buyer-wechat-sandbox-fulfillment

# 4. 回放全部活跃场景并与 golden/*.json 逐条做 JSON 路径级差分比对
python verification/oracle/runner replay

# 5. 仅回放单个场景
python verification/oracle/runner replay --scenario 04-bank-transfer-voucher-verify

# 6. 连续两次从干净数据录制到临时目录，逐字节验证归一化稳定性
python verification/oracle/runner verify-stability

# 7a. 针对已启动的干净外部候选新后端执行单场景回放（阶段 2 单场景验收）
python verification/oracle/runner replay --base-url http://127.0.0.1:18083 --admin-login oracle_admin --admin-password "<密码>" --scenario 01-merchant-and-wholesale-listing

# 7b. 针对外部候选新后端执行全量/多场景回放（必须提供 --reset-cmd 在每条场景前清库/重启，避免账号与目录互污染）
python verification/oracle/runner replay --base-url http://127.0.0.1:18083 --admin-login oracle_admin --admin-password "<密码>" --reset-cmd "<清库或重启外部服务命令>"
```

常用可选参数：
- `--port <端口>`：指定本地启动端口（阶段 0 本切片专属默认端口为 `18083`）。
- `--host <地址>`：默认 `127.0.0.1`。
- `--scenario <场景ID>`：可重复传参以运行指定子集。
- `--golden-dir <目录>`：指定自定义 golden 目录。
- `--reset-cmd <命令>`：外部 `--base-url` 模式下每条场景启动前执行的重置钩子（环境变量自动注入 `ORACLE_SCENARIO_ID` 与 `ORACLE_BASE_URL`）；运行多条活跃场景且未提供 `--reset-cmd` 时，CLI 会直接以退出码 2 拒绝启动并提示原因。
- `--no-rebuild`：显式跳过 Java 源码新鲜度检测与自动重编译（仅限确认字节码已最新时加速调试）。

## 6. 已知缺陷标注机制（`known-bugs.yaml`）

若录制时发现现系统存在明显错误行为：
1. 在 `verification/oracle/known-bugs.yaml` 的 `bugs` 列表中登记缺陷（含 `id`、`scenario`、`step`、`expected`、`actual`、`codeLocation`）。
2. 在对应 YAML 场景步骤中标注 `knownBug: <id>`。
3. 录制结果会以 `"normative": false` 与 `"observedResponse"` 记录当前现象而非标准答案；`record`/`replay` 均不会因该步骤状态码或断言差异阻塞，但 `replay` 仍强制校验 `stepId` 顺序对齐。

## 7. 场景 10（`SKIPPED_NEEDS_CLOCK`）说明

`10-order-payment-timeout-expire.yaml` 标记为 `SKIPPED_NEEDS_CLOCK`：当前后端 `RuntimeWiring.java:103` 硬编码 `Clock.systemUTC()`，`Settings.java:35` 限制 `reservationTtl` 必须为正整数分钟且未提供时钟推进测试接口。阶段 0 严格禁止修改生产代码，因此该场景留待阶段 2 后端提供非生产可控时钟后启用。
