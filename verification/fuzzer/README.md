# 多角色有状态随机命令序列测试器与守恒裁判（`stateful-fuzzer`）

本目录是阶段 0 的黑盒有状态属性测试（Stateful Property-Based Fuzzing）工具，完全基于 **Python 3.11 标准库**实现（零第三方外部依赖），不依赖后端内部类结构或数据库私有表，可直接对当前系统与阶段 2 重建后的新后端施加持续交叉压测。

---

## 1. 目录结构

| 文件 | 职责 |
|---|---|
| `server_manager.py` | 隔离本地 `LocalServer` 宿主托管（默认端口 `18087`、数据目录 `runtime-data/phase0-stateful-fuzzer/`），每次启动前按源码哈希指纹自动增量 `javac` 重编译，绝不复用过期字节码；开启非生产沙箱模拟器（`LIVE_MODE=false`） |
| `http_client.py` | 纯标准库 `urllib.request` 黑盒 HTTP 客户端与可序列化 `ActionStep` 记录 |
| `scenario_setup.py` | 多角色业务世界确定性初始化（自营商家、普通合作工厂、代发供应商、2 个直营自提点、清仓整批 `TAKE_ALL`/按件 `PIECE`、多规格批发阶梯商品、代发商品、买家 A/B、平台审核员、双财务、可撤权/禁用临时账号） |
| `generator.py` | 基于种子的多角色有状态随机动作生成器与符号化（`{{order:0}}` 等）回放器；正向/边界交易动作与对抗性动作混合执行（对抗动作占比 ≥ 25%） |
| `oracle.py` | 全局守恒不变量检查器（Global Conservation Oracle）：每步通过公开/管理端 HTTP 只读接口独立核验五大守恒不变量族 |
| `shrinker.py` | 反例自动缩减器（Delta-Debugging `ddmin` 二分分块剔除 + 单步后向剪枝）与最小复现包 JSON 读写 |
| `runner.py` / `__main__.py` | 命令行入口（支持 `--seeds`、`--steps`、`--seed`、`--port`、`--base-url`、`--reproduce`） |
| `known-bugs.json` | 已知真实系统缺陷的精确豁免清单（仅允许按精确 `invariantId + actionKind + errorCode/messageContains` 豁免，严禁静默放宽不变量） |
| `test_fuzzer_selfcheck.py` | 对守恒检查器、缩减器、精确豁免过滤器与符号解析器的故障注入 `unittest` 单测 |

---

## 2. 守恒不变量清单（Global Conservation Oracle）

1. **无未捕获异常（`INV-1-NO-500`）**：任何合法、边界或对抗请求绝不返回 HTTP `500`（或连接崩溃）。
2. **资金守恒（`INV-2-*`）**：
   - 每笔订单满足 `totalCents == goodsCents + freightCents` 且金额合法；
   - 已成功退款累计额 `<= 实付金额`（订单维度、支付单维度与 `refundBudget` 三重互校）；
   - 未实付或对公水单未核验（仅 `SUBMITTED`/`REJECTED`）订单绝不进入 `ACTIVE`/`COMPLETED` 状态，绝不产生任何发货件数或包裹；
   - 同一售后单绝不产生多笔 `SUCCEEDED` 退款。
3. **库存守恒（`INV-3-*`）**：
   - 所有库存项 `onHand >= 0`、`reserved >= 0`、`sold >= 0`、`available (= onHand - reserved) >= 0`、`0 <= refundRestockQuota <= sold`；
   - `TAKE_ALL` 清仓整批最多同时被一笔非取消/非关闭有效订单占用或成交（绝不一物二卖）；
   - 预占库存严格守恒：`inventory.reserved == 所有 PENDING_PAYMENT/CLOSING 订单对应行数量之和`（订单取消/关单后预占库存必 100% 归还）。
4. **履约与售后守恒（`INV-4-*`）**：
   - 各订单行满足 `0 <= shippedQty <= quantity`、`0 <= receivedQty <= shippedQty` 且包裹发货汇总与订单一致；
   - 禁止“钱货双得”：签收前（未发/在途）退款或冻结件数 + 已确认收货件数 `<= quantity`，且单个包裹内 `received + inTransitRefunded + frozenInTransit <= shipped`。
5. **权限与幂等不变量（`INV-5-*`）**：
   - 越权读写（跨买家、跨商家）、申请人自审退款、撤权或禁用账号重放历史 `Idempotency-Key` 必须返回 `401/403/404` 且目标资源 `version` 未被推进；
   - 未付强发、在途售后冻结期间强行全量收货、已全额退款重复开售后、错误提货码必须被拒绝（非 `2xx`）且 `version` 不变；
   - 相同 `Idempotency-Key` 原样重放返回一致状态与资源 ID，且库存与退款集合零二次变动；篡改载荷重放绝不可返回 `2xx`。

---

## 3. 常用命令

在仓库根目录执行：

```powershell
# 1. 运行单测自检（故障注入测试守恒检查器与缩减器）
python -m unittest verification.fuzzer.test_fuzzer_selfcheck -v

# 2. 单一种子快速验证（默认端口 18087，自动隔离数据目录）
python -m verification.fuzzer --seed 1001 --seeds 1 --steps 60 --port 18087 --verbose

# 3. 完整基线压测（30 个随机种子 × 每个种子 65 步 = 1,950 步，输出 JSON 报告）
python -m verification.fuzzer --seed 2001 --seeds 30 --steps 65 --port 18087 `
  --output runtime-data/phase0-stateful-fuzzer/baseline-30seeds.json

# 4. 指向外部已启动的新旧后端（无需改动测试器代码）
python -m verification.fuzzer --base-url http://127.0.0.1:18087 `
  --admin-login market_admin --admin-password "<密码>" --seed 2001 --seeds 5 --steps 60

# 5. 一键回放违例最小复现包
python -m verification.fuzzer --reproduce runtime-data/phase0-stateful-fuzzer/repros/<repro>.json --port 18087
```

---

## 4. 并发与隔离注意

- 本地托管模式下，每个种子启动独立的 `LocalServer` 与独立临时数据目录（位于 `runtime-data/phase0-stateful-fuzzer/`，已被 `.gitignore` 忽略），结束自动清理；
- 绝不触碰本机 MySQL 或主检出目录，绝不连接真实微信支付/真实物流/真实资金通道；
- **关于宿主 10s 后台定时任务边界（确定性说明）**：`LocalServer.java` 在启动后第 10s 会周期触发 `reliability-jobs`（其中 `WechatCompensationJob.sweep()` 会后台自动关闭处于 `CLOSING` 态的微信支付单）。当单种子 65 步全量逐 step 快照校验（`--check-every 1`）的耗时横跨 10s 阈值时，极少数含 `CLOSING` 微信单的种子可能在跨批次间出现 1～2 步微小调度漂移；如需多批次 100% 消除该宿主墙钟边界，可使用 `--check-every 5`（单种子耗时 ~5s，稳定避开 10s 触发点，且结束前仍自动执行全量终态守恒校验）。
