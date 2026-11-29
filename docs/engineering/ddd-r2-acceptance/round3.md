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
