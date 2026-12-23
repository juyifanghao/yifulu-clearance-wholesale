# 聚方好货双板块统一 Web 前端（`clients/admin-web`）

这是聚方好货独立交易平台的唯一 Web 前端源码（React 19 + TypeScript + Vite + `oxlint`），通过单一 SPA 按 URL Hash 与 `/api/me` 权限承载 **4 个独立业务工作空间**：

- **PC 买家采购商城**（`/` 或 `#market`）：免登录直逛 1688 风格批发与清仓双板块、多规格 SKU 与阶梯价、原子批量加购进货车、结算预览与变价二次确认、买家中心（订单 / 报价与约看 / 售后 / 自营电子发票 / 本地地址簿）。
- **商家工作台**（`#merchant`）：经营概览、清仓与批发多规格发布调价、客户询盘、快递发货与 8 位自提码单步核查、库存管理、合作代发供应商管理与对账 CSV 导出、售后与店铺/成员权限设置。
- **合作代发供应商门户**（`#supplier`）：面向自营一件代发合作厂的隔离工作台，仅见分配给自身的脱敏派单（隐藏买家售价与内部成本），支持分批录单发货、签收前一次运单号更正与对账 CSV 导出。
- **平台运营与财务后台**（`#platform`）：经营大盘、商家入驻与卖家身份核定、清仓/批发商品与类目审核、订单监管、争议售后仲裁、**财务与对账工作台**（银行水单核验、异常单关闭/迟付冲正、退款处理、渠道对账、自营 PDF 电子发票开具与红冲、微信发货同步重试）、动态 RBAC 权限管理与系统审计。

## 本地运行与一键演示

### 日常开发（推荐：Docker 依赖 + IDEA 后端 + Vite 热更新）

1. 在仓库根目录执行 `python tools/dev_init.py`（自动生成本地 `.env` 与 `application-local.yml`，并启动 Docker `mysql:8.4` + `redis:7.4`）；
2. 在 IDEA 中运行共享配置 `MarketApplication (local)`（监听 `http://127.0.0.1:8080`）；
3. 启动前端开发服务器（监听 `http://127.0.0.1:4173`，自动将 `/api` 代理至 `http://127.0.0.1:8080`）：

```powershell
npm --prefix clients/admin-web run dev
```

默认打开 `/`（自动进入 PC 买家商城 `#market`），可通过 `#merchant`、`#supplier`、`#platform` 切换对应后台工作空间。如需演示多角色完整业务数据，可在后端启动后执行 `python tools/seed_demo.py`，或改用 `python tools/run_demo.py` 一键起演示宿主。

## 静态检查、构建与浏览器 E2E

在 `clients/admin-web/` 目录执行代码规范与类型构建检查：

```bash
npm run lint     # oxlint --deny-warnings
npm run build    # tsc -b && vite build
```

后端同源发布时，从仓库根目录执行（自动以 `VITE_LIVE_MODE=true` 构建并同步到 `market-app/src/main/resources/static/console/`）：

```bash
python tools/build_console.py
```

`dist/`、`static/console/` 与 `src/generated/contracts.ts` 均为生成物（`contracts.ts` 由 `python tools/generate_client_contracts.py` 从 OpenAPI 导出，切勿手改）。

运行针对多角色核心主链路的无头浏览器 Playwright 黄金冒烟套件（指向已启动的 `BASE_URL` 实盘服务或使用 `--simulate` 契约沙箱）：

```bash
BASE_URL=http://127.0.0.1:8080 npm --prefix clients/admin-web run test:e2e
```

## 与后端连接与设计约束

- 生产构建（`build_console.py`）强制设置 `VITE_LIVE_MODE=true`，关闭静态 Mock 预览并同源调用 `/api/*`；未设置 `VITE_LIVE_MODE=true` 时仅用于本地离线页面调试。
- 所有写命令经 `src/services/httpClient.ts` 携带 `Idempotency-Key` 调用 `POST /api/commands/{command}` 并基于 OpenAPI 自动生成契约推导强类型载荷与响应，列表批量读取支持 `GET /api/query?...&enrich=true` 与游标分页。
- 前端按 `/api/me` 动态权限码与职责分离（Maker-Checker）辅助显隐菜单与按钮，最终授权、资源归属与业务不变量全部由后端 DDD Case 强制复核。
