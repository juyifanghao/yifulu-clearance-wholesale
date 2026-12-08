> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 模块和领域依赖

第一张图取自子 POM 直接依赖。第二张图取自 Java 17 的 jdeps 类依赖，按子域折叠。箭头从引用方指向被引用方。

~~~mermaid
graph LR
  market_api[market-api]
  market_api --> market_types
  market_app[market-app]
  market_app --> market_trigger
  market_app --> market_infrastructure
  market_case[market-case]
  market_case --> market_domain
  market_domain[market-domain]
  market_domain --> market_types
  market_infrastructure[market-infrastructure]
  market_infrastructure --> market_domain
  market_trigger[market-trigger]
  market_trigger --> market_case
  market_trigger --> market_api
  market_types[market-types]
~~~

~~~mermaid
graph LR
  aftersales --> shared
  aftersales --> trade
  cart --> shared
  catalog --> shared
  fulfillment --> shared
  identity --> shared
  inventory --> shared
  invoice --> shared
  merchant --> identity
  merchant --> shared
  operations --> shared
  payment --> shared
  quotation --> shared
  trade --> shared
  wholesale --> shared
~~~
