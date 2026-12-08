# 前端视觉基线与像素回归工具（`verification/visual/`）

本目录用于**阶段 0（`visual-baseline`）**的前端视觉锁定：在前端架构重构开始前，为现有 PC 买家商城、商家工作台、代发供应商门户与平台运营后台录制“标准照”基线，并在后续每次前端改造后执行逐像素回归比对，确保改造后**界面外观保持完全不变**。

> **零产品改动约束**：本工具仅位于 `verification/visual/`，复用 `clients/admin-web` 已安装的 `playwright-core` 与仓库现有 `tools/seed_demo.py` 演示种子脚本，不修改任何前后端生产源码、样式表或依赖清单。

---

## 1. 覆盖范围（49 场景 × 多视口 = 112 张基线）

| 工作台 | 视口 | 页面与状态覆盖 |
| :--- | :--- | :--- |
| **PC 买家商城**（`/console/`） | `1440×900`、`1280×800`、`390×844` | 免登录首页（全部货源）、源头批发商品列表、清仓捡漏商品列表、商品列表（空数据 / 加载中 / 出错）、商品详情页（多规格批发）、店铺主页（自营含 3 门店自提点）、进货车抽屉（有数据 / 已登录空进货单 / 未登录引导）、结算弹窗、买家采购中心（有数据 / 未登录占位） |
| **商家工作台**（`#merchant`） | `1440×900`、`1280×800` | 经营看板、商品与报价（有数据 / 空数据 / 表格骨架屏加载态）、清仓批次、客户询盘、订单发货、售后服务（工厂商家实有工单）、库存与预警、代发与对账（供应商）、成员与权限（含已授权员工绑定）、店铺与门店设置；外加数据加载异常（出错）、无商家权限入驻引导（`merchant-onboarding-guard`） |
| **代发供应商门户**（`#supplier`） | `1440×900`、`1280×800` | 待发派单（有数据）、空数据、表格骨架屏加载态（`.supplier-table-skeleton`）、数据加载出错 |
| **平台运营后台**（`#platform`） | `1440×900`、`1280×800` | 经营概览看板、商家管理、类目与商品、企业清仓审核、批发商品审核、订单监管（有数据 / 空数据）、售后与纠纷、角色与权限、财务与对账、系统设置（定长前 10 条审计日志 / 页内加载中态）；外加工作台全局初始化加载态（`WorkspaceLoadingFallback`）、库存模块未授权占位、客服角色访问财务无权限态、数据加载出错、未登录门禁页 |

> 说明：平台侧 `SECTION_PERMISSIONS.platform` 当前未授予 `inventory` 模块，访问 `#platform/inventory` 呈现“暂无该模块访问权限”占位页（已录制为 `platform-inventory-forbidden`）；实际库存管理页面 `InventoryPage` 位于商家工作台 `#merchant/inventory`（已录制为 `merchant-inventory-data`）。

---

## 2. 目录结构

- `visual-baseline.cjs`：CLI 主入口，支持 `record`（录制）与 `compare`（比对）两种模式；
- `scenarios.cjs`：声明式场景与状态注册表（含路由拦截构造空/加载/出错态）；
- `server-harness.cjs`：专属端口（默认 `18084`）本地 `LocalServer` 启停、`seed-snapshot` 只读快照克隆与多角色自动登录；
- `png-diff.cjs`：零外部依赖纯 Node PNG 编解码与 NTSC YIQ 感知色差逐像素比对引擎；
- `png-diff.test.cjs`：比对引擎单元测试（`node --test verification/visual/png-diff.test.cjs`）；
- `time-alignment.test.cjs`：跨自然日 AES-256-GCM 信封时间戳平移与 API 响应回调单元测试（`node --test verification/visual/time-alignment.test.cjs`）；
- `manifest.json`：基线清单（记录每张截图的场景、页面、状态、视口、尺寸、字节数与 SHA-256）；
- `fixtures/seed-snapshot/`：受控只读离线演示数据库快照夹具（固定测试夹具凭据，仅供 `LIVE_MODE=false` 本地 `LocalServer` 使用，确保任意全新克隆或 CI 环境首次跑 `compare` 即可 100% 确定性通过）；
- `baselines/`：基线 PNG 目录（当总量 ≤ 40 MB 时直接提交入库；超过 40 MB 时仅提交 `manifest.json` 与哈希，PNG 放于被 `.gitignore` 忽略的目录）。

---

## 3. 稳定性与门禁保障措施

1. **固定系统时钟与跨日全链路对齐**：通过 `context.addInitScript` 将浏览器 `Date` / `Date.now()` 固定为 `2026-12-05T02:00:00.000Z`（北京时间 `2026-12-05 10:00:00`）；当在任意未来自然日（含次日、第 8 天及更远日期或凌晨时段）运行 `compare` 时，`server-harness.cjs` 会按 `AggregateEnvelopeCipher` 标准协议（`HMAC-SHA256(pickupSecret, "market-pii-envelope-v1")` + AAD `${type}:${id}`）解密 `live-run/local-database.json` 中全部 `AES-256-GCM` 密文聚合（含 `PaymentOrder`/`TradeOrder`/`Shipment`/`Quotation`/`AfterSalesCase` 等）与明文聚合及 `wechat-pay-simulator.json`，将其整体平移至当前自然日且严格早于 `LocalServer` 实时时钟后再重加密写回，确保 7 天统计窗口、自提码、清仓批次与待付款订单均不过期；同时在 Playwright 拦截层统一回调 `/api/*` JSON 响应中的 ISO 时间戳（含 `/api/dashboard` 的 `generatedAt`/`windowStart` 与 `paidByDay` 键、清仓/付款倒计时等）至基线时间坐标，保证跨自然日 0 差异。
2. **关闭动画与光标闪烁**：Playwright 截屏强制 `animations: "disabled"`、`reducedMotion: "reduce"`，并注入 `caret-color: transparent` 与 `scroll-behavior: auto`；同时指定 Chromium 确定性光栅化参数（`--font-render-hinting=none`、`--disable-lcd-text`、`--force-color-profile=srgb`）。
3. **等待渲染收敛与异常拦截**：每个页面均等待专属业务内容选择器（非泛化壳层）及网络空闲、`document.fonts.ready`、全部可见 `<img>` 解码与双 `requestAnimationFrame`，并监听 `pageerror` 捕获未处理前端异常即失败。
4. **防越界动态区域遮罩（mask）**：仅对经过祖先链 `overflow` 裁切可视性校验的动态节点施加遮罩（避免被 `overflow: hidden` 裁切的 `.copy-id-pill` 越界覆盖邻列真实金额/状态），覆盖全部 24 类后端下划线/连字符随机主键、订单短号（`.sf-order-no b`）、自提核销码（`.sf-pickup-digits strong`）、采购商短码（`/#[0-9A-F]{6}\b/`）、看板日期坐标轴（`.chart-x-labels`、`.chart-labels`）、`<time>`、时间戳与运单号。
   > 约束说明：`merchant-suppliers-data` 中现系统 `SupplierDirectoryTab.tsx` 的授权门户账号 `<small>`（36 字符 `usr_<32hex>`）因产品样式未截断而横向溢出布局盒 `+65px` 至相邻“未签发”列下方，Playwright 元素 `mask` 仅覆盖元素布局盒以免遮盖邻列，因此默认回归依赖仓库提交的确定性离线夹具 `fixtures/seed-snapshot/`（不可混用 `--fresh-data` 对比旧基线）。
5. **不可变夹具快照隔离**：默认直接克隆受控 `verification/visual/fixtures/seed-snapshot/` 到 `<data-dir>/live-run/` 启动服务，既防止 `checkout.preview` 跨轮污染审计日志，又保证干净克隆与新数据目录零差异通过。
6. **严苛双阈值、AA 过滤分级统计与 Fail-closed 清单门禁**：默认同时启用绝对像素上限 `maxDiffPixels = 16`、相对比例上限 `maxDiffRatio = 0.00005`（`0.005%`）及 Vysniauskas/pixelmatch 3×3 孤立 1px 抗锯齿边缘过滤（吸收 Skia 圆角亚像素微抖；若需执行严格 1px 亮暗边框或关闭 AA 过滤检测，可追加 `--include-aa`）。`summary.json` 分别统计 `effectiveZeroDiff`（过滤 AA 后 0 有效差异）、`exactZeroDiff`（0 有效差异且 `aaPixels === 0` 的完全像素一致）与 `byteIdentical`（PNG 字节完全一致）。`compare` 强制校验 `manifest.totalFiles`、`manifest.entries` 与 `scenarios.cjs` 的严格双射、全部条目元数据（`id/workspace/page/state/viewport/width/height/fullPage`）及 64 位十六进制 `sha256` 完整性，任何缺失、漏项或篡改一律 fail-closed 退出码 `1`。

---

## 4. 常用命令

### 4.1 运行像素比对引擎与跨日对齐单元测试

```powershell
node --test verification/visual/png-diff.test.cjs verification/visual/time-alignment.test.cjs
```

### 4.2 视觉回归比对（前端改动后必跑）

```powershell
# 全量比对（默认端口 18084，输出差异图与 summary.json 到 verification/results/visual-diff/）
node verification/visual/visual-baseline.cjs compare

# 仅比对匹配正则的局部场景（例如仅比对 PC 商城或某个页面）
node verification/visual/visual-baseline.cjs compare --filter "sf-home|platform-finance"

# 自定义端口、数据目录或比对阈值
node verification/visual/visual-baseline.cjs compare `
  --port 18084 `
  --data-dir runtime-data/phase0-visual-baseline `
  --pixel-threshold 0.08 `
  --max-diff-ratio 0.00005 `
  --max-diff-pixels 16 `
  --output-dir verification/results/visual-diff
```

比对结果说明：
- 全部通过：退出码 `0`，摘要位于 `verification/results/visual-diff/summary.json`；
- 任一截图超出阈值、尺寸变化或基线 SHA-256 失配：退出码 `1`，差异图输出至 `verification/results/visual-diff/diff/<文件名>`（一致区域淡化为浅灰，差异像素高亮为玫红，尺寸溢出高亮为品红）。

### 4.3 故障检测自证（临时注入 CSS）

```powershell
# 临时注入改变按钮背景色的样式，验证比对工具必然报差异并返回退出码 1
node verification/visual/visual-baseline.cjs compare `
  --filter "sf-home-data__1440x900|platform-dashboard-data__1440x900" `
  --inject-css "button, .sf-btn-primary, .sf-search-btn { background: #16a34a !important; border-color: #16a34a !important; }" `
  --output-dir verification/results/visual-diff-inject-proof
```

---

## 5. 如何重新录制基线（严格审批纪律）

> **硬性规定：只有经过人工确认的“有意视觉改动”才允许重新录制基线。严禁为了消除回归报错而擅自重录基线！**

确认属于经审批的有意视觉变更后，按以下步骤更新基线：

1. 先构建最新前端产物并确认当前界面符合预期：
   ```powershell
   python tools/build_console.py --skip-install
   ```
2. 执行全量录制（如需同时重新灌库并同步更新 `fixtures/seed-snapshot/`，追加 `--fresh-data`；如需仅重录单个已变更场景并保留其余清单条目，可加 `--filter <正则>` 执行安全合并更新）：
   ```powershell
   node verification/visual/visual-baseline.cjs record
   ```
3. 检查产物大小与稳定性：
   - 确认 `manifest.json` 中 `withinCommitLimit` 为 `true`（总大小 ≤ 40 MB）；若超过 40 MB，请勿将超大 PNG 提交入库，仅提交 `manifest.json` 并在 PR 描述中说明原因与外置存储路径；
   - 紧接着执行一次 `node verification/visual/visual-baseline.cjs compare`，确认 **0 差异**通过；
4. 在 PR 描述中逐条说明哪些页面发生了有意视觉变更、附上修改前后对比图或差异图，并由审阅人人工确认后再合并。
