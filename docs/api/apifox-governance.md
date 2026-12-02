# API 契约与接口文档治理规范（OpenAPI 3.0.3 → Apifox 同步与验收边界）

本仓库所有 HTTP 接口文档与客户端类型契约均以 **Java 真实路由与 Record 模型为唯一结构权威**，辅以验证层文档目录自动导出，**严禁在 Apifox 手工改名、移动文件夹或手改 `docs/api/openapi.json`**。

---

## 1. 治理前后量化指标对比（基准：`main@3d659e6`）

| 维度 | 治理前现状 | 治理后实际达成 | 门禁保障 |
| --- | :---: | :---: | --- |
| **接口中文名称覆盖率（`summary`）** | 7.9%（9 / 114） | **100%（114 / 114）** | 禁止为空或回退为 `order.place` 等内部命令名 |
| **业务目录分类覆盖率（`tags` + `x-apifox-folder`）** | 70.2%（80 / 114 仅英文前缀） | **100%（114 / 114）** | 统一映射至 `01`～`17` 业务子域及多级子目录 |
| **接口详细业务说明覆盖率（`description`）** | 0.9%（1 / 114） | **100%（114 / 114）** | 强制包含业务语义、鉴权作用域、幂等规则、前置约束与响应说明 |
| **模型及字段中文说明覆盖率** | 0.0%（0 / 1,162） | **100%（162 模型 + 全量属性 + 全量内联响应与参数）** | 内置反敷衍（Anti-Slop）校验，金额字段强制注明“分”单位 |
| **OpenAPI 3.0.3 `$ref` 标准兼容性** | 存在 `$ref` 同级属性被忽略风险 | **100% 零 `$ref` 同级扩展违规** | 非空引用使用 `allOf: [{ $ref }]`，可空引用使用 `anyOf: [{ $ref }, { type: object, nullable: true, enum: [null] }]` |
| **枚举业务语义覆盖率** | 0.0%（0 / 4） | **100%（4 / 4）** | 同时输出 Markdown 说明与原生 `x-apifox-enum` 标签 |
| **错误码源码绑定与 HTTP 状态码校验** | 仅一行纯文本说明 | **100%（114 接口错误表逐行绑定接口可达调用链与生产 `ApiRouter.httpStatus`）** | 编造错误码、跨接口误归属、混淆状态常量或写错 HTTP 状态码立即阻断 CI |
| **客户端生成物兼容性** | 基线 | **100% 零破坏** | `contracts.ts`、小程序 `commands.js` 与 `legacy-operator` 完全兼容 |

---

## 2. 权威源码与生成链路

```text
CommandCatalog (80 个写命令) + ApiRouter / SpecialContract / ReadContracts (34 个专用与查询路由)
        +
ApiDocumentationCatalog / ApiOperationDocs / ApiSchemaDocs (业务中文语义、目录、约束、错误码、字段字典)
        │
        ▼  运行 python tools/verify.py
ApiSchemaExporter ──► docs/api/openapi.json (严格兼容 OpenAPI 3.0.3，含 x-apifox-folder / x-apifox-enum)
                  ──► docs/api/command-registry.json
                  ──► tools/generate_client_contracts.py ──► Web TS / 小程序 JS / Legacy 契约
                  ──► tools/check_response_coverage.py (保留 properties 下的真实 title/description 字段结构比对)
                  ──► tools/check_api_docs.py + ApiDocumentationGateTest (OAS30Validator 独立校验 + jsonschema + 负向防退化门禁)
```

- **零生产运行时污染**：所有文档元数据类均位于 `verification/java/com/yifulu/market/verification/`，不进入生产 Spring Boot jar 的业务执行链路，也不引入 Swagger/SpringDoc 等额外运行时依赖。
- **OpenAPI 3.0.3 `$ref` 与 `nullable` 标准兼容**：根据 OpenAPI 3.0.3 规范，Reference Object（`{ "$ref": "..." }`）同级附加的 `description`/`nullable` 会被忽略，且 `nullable: true` 仅在同一 Schema Object 显式声明 `type` 时生效（在 `allOf` 外层标注 `nullable: true` 既无 `type` 又无法绕过非空被引用子模型）。因此，导出器对非空引用输出 `allOf: [{ "$ref": "#/components/schemas/..." }]`，对可空引用（含可空枚举与可空对象）输出 `anyOf: [{ "$ref": "#/components/schemas/..." }, { "type": "object", "nullable": true, "enum": [null] }]`，并由独立 `openapi-schema-validator`（`OAS30Validator`）与 `check_api_docs.py` 双重校验。
- **示例边界说明**：契约中内置的请求/响应示例已通过独立 `OAS30Validator`、`jsonschema`（含 `oneOf`/`allOf`/`anyOf`/`nullable`/范围/正则/`date-time`）及请求 DTO 真实 `RecordJsonCodec` 构造反序列化校验，用于证明**契约结构与值对象规则一致**，但不等同于线上真实业务流量的端到端抓包录制。

---

## 3. 17 大业务子域目录规范（`tags` & `x-apifox-folder`）

目录严格按**业务子域**划分，不按客户端端别重复复制接口，也不反向篡改后端 URL 或命令命名：

| 一级目录（`tags[0]`） | 典型二级目录示例（`x-apifox-folder`） | 覆盖范围 |
| --- | --- | --- |
| `01 认证与账户管理` | `01 认证与账户管理/账号与会话`、`账户安全` | 注册、密码/微信登录、登出、`/api/me`、个人自助注销 |
| `02 企业与商户管理` | `02 企业与商户管理/商家准入`、`商家治理`、`店铺与自提网点` | 入驻申请/重提/审核、卖家类型、暂停/恢复、店铺与门店自提点 |
| `03 角色与权限管理` | `03 角色与权限管理/角色定义`、`成员与角色绑定`、`平台账号治理` | 平台/商家自定义角色、成员授权绑定、平台账号角色与启停 |
| `04 商品与类目管理` | `04 商品与类目管理/类目配置`、`商品审核与上下架` | 平台类目字典、挂牌提审、独立审核、上下架 |
| `05 批发交易` | `05 批发交易/批发商品管理`、`混批策略` | 批发 SKU 创建/修订/阶梯改价、同店混批策略 |
| `06 企业清仓` | `06 企业清仓/清仓批次管理`、`清仓议价`、`现场看货预约` | 清仓批次发布/修订、议价询单/报价/接受/撤回、看货预约 |
| `07 库存管理` | `07 库存管理/日常库存管理`、`历史库存与返仓核实` | 本地库存手工调整、历史清仓实盘与返仓单件核销 |
| `08 购物车与结算` | `08 购物车与结算/批发进货车`、`结算预览` | 进货车单品与多规格原子批变更、服务端权威计价结算预览 |
| `09 订单管理` | `09 订单管理/采购订单` | 依据有效结算预览锁库成单、未付订单主动取消 |
| `10 支付与退款` | `10 支付与退款/支付指令`、`微信支付`、`对公转账`、`退款管理` | 支付单、微信 JSAPI 预付/查单/关单/回调/沙箱、银行水单核验认领、双人复核退款 |
| `11 履约与物流` | `11 履约与物流/商家发货与自提`、`代发协同履约`、`电子面单与微信发货同步`、`签收与物流追踪` | 自有仓发货、代发发货、改单号、8 位提货码核查核销、面单取号、物流轨迹、微信发货同步 |
| `12 售后与争议` | `12 售后与争议/售后申请与流转`、`退货与验货`、`历史售后归属治理` | 仅退款/退货退款、初审、平台仲裁、退货回填、收货验货、历史来源核定 |
| `13 财务与发票` | `13 财务与发票/资金与供应商对账`、`电子发票管理` | 银行/微信流水窗口对账、供应商代发对账单（JSON/CSV）、发票抬头、蓝票开具与红冲 |
| `14 供应商开放接口` | `14 供应商开放接口/供应商档案与成员`、`开放回调与密钥管理` | 供应商档案、门户成员绑定、API 密钥签发轮换吊销、外部 ERP 发货回调 |
| `15 文件与凭证` | `15 文件与凭证/凭证上传与受控下载`、`商品与订单快照媒体` | 受控凭证上传、关联鉴权下载、公开商品图与历史订单快照图读取 |
| `16 系统运维与安全` | `16 系统运维与安全/健康探针与调度`、`PII 数据加密治理` | `/api/health` 探针、后台补偿作业触发、敏感聚合信封加密巡检与在线重加密 |
| `17 通用查询与资源` | `17 通用查询与资源/公开商城与店铺`、`进货车与看板`、`统一视图与资源查询` | 公开类目/目录/详情/店铺、实时进货车分组、运营财务看板、29 类通用分页与详情查询 |

---

## 4. Apifox 导入、持续同步方式与运行前置条件

### 4.1 关键导入规则配置

在 Apifox 项目中进入 **项目设置 → 导入数据 / 自动导入 → OpenAPI / Swagger**：

- **接口目录生成规则**：选择按 **`x-apifox-folder`（优先）/ 标签（Tags）** 生成多级目录；
- **匹配相同接口标准**：选择 **相同 `Method + Path`**（或稳定 `operationId`）；
- **已存在接口处理策略**：选择 **覆盖模式（以代码导出契约为准更新名称、目录、参数与返回模型）**。

### 4.2 CI 自动推送同步（已落地，推荐默认方案）

本仓库已提供门禁后自动同步任务（集成于 `.github/workflows/quality-gate.yml` 的 `sync-apifox` 下游 Job）、手动同步工作流 `.github/workflows/apifox-sync.yml` 与零第三方依赖同步脚本 `tools/sync_apifox.py`：

- **触发时机**：
  1. `main` 分支合入并变更 `docs/api/openapi.json` 时，先等待 `Quality Gate` 全量通过后再由下游 `sync-apifox` Job 串行推送同一已验证 Commit SHA，避免未过检契约被提前同步；
  2. 支持在 GitHub Actions 页面通过 `.github/workflows/apifox-sync.yml` 的 **Run workflow（`workflow_dispatch`）** 手动一键重推（可选 `dry_run` 预演或 `delete_unmatched` 清理未匹配接口）。
- **同步策略**：调用 Apifox 开放 API `POST {APIFOX_API_BASE}/v1/projects/{projectId}/import-openapi?locale=zh-CN`（请求头 `X-Apifox-Api-Version: 2024-03-28`），默认使用 `endpointOverwriteBehavior: "OVERWRITE_EXISTING"`、`schemaOverwriteBehavior: "OVERWRITE_EXISTING"`、`updateFolderOfChangedEndpoint: true`、`prependBasePath: false`、`deleteUnmatchedResources: false`（既保证代码契约与多级 `x-apifox-folder` 始终为唯一真相源，也不误删团队在 Apifox 内维护的独立文档/用例）。
- **一次性配置（GitHub 仓库 Settings → Secrets and variables → Actions）**：
  1. **Repository Secrets** 新增 `APIFOX_ACCESS_TOKEN`（Apifox 账号设置 → API 访问令牌）；
  2. **Repository Secrets** 新增 `APIFOX_PROJECT_ID`（目标 Apifox 项目设置 → 基本设置中的项目 ID）；
  3. **Repository Variables（可选）**：`APIFOX_API_BASE`，默认 `https://api.apifox.com`（仅私有化部署或特殊域名需覆盖）。
- **未配置 Secret 时的安全降级**：仅当 `APIFOX_ACCESS_TOKEN` 与 `APIFOX_PROJECT_ID` **均未配置**时，`push` 触发才会输出清晰配置提示并安全跳过；若仅配置其中一项（半配/误删），或手动点击 `workflow_dispatch`，均会严格 fail-closed 报错提示补齐 Secret。
- **同步通道补充限制与待人工实机验收项（未伪造已完成证据）**：
  - Apifox 内置定时 URL 导入依赖常驻桌面客户端或 Self-Hosted Runner，且 GitHub 私有仓库裸链接无法免鉴权拉取，因此主推上述 CI 主动推送方案（本地亦可随时使用桌面端手动导入 `docs/api/openapi.json`）。
  - 完成上述 2 个 GitHub Secret 配置后，请触发一次 `Apifox OpenAPI Sync`（或合入一次 `openapi.json` 变更），并在目标 Apifox 项目中人工抽检多级 `x-apifox-folder`、`allOf` 引用字段中文说明、`x-apifox-enum` 渲染效果，以及配置环境变量与 `Bearer` 登录前置脚本。

---

## 5. 新增或变更接口时的开发者维护清单

1. 在 `ApiOperationDocs.java` 中为新增命令或路由补充中文 `summary`、所属 `F01`–`F17` 目录、鉴权、业务约束与真实源码业务错误码；
2. 在 `ApiSchemaDocs.java` 中为新增请求/响应 Record 补充模型中文 `title`、`description`，并为新增字段补充具体业务含义（金额字段必须写明**人民币整数分**，禁止写 `xxx字段`）；
3. 执行以下命令一键重新生成并跑通防退化门禁（`tools/verify.py` 现已内置 `check_api_docs.py` 即时校验；若命令/路径/Schema/迁移/页面总数有变动，同步运行 `generate_baseline.py --write`）：

```bash
python tools/verify.py
python tools/generate_baseline.py --check
python tools/check_delivery.py
```
