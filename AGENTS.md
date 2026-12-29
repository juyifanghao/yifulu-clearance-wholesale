# Repository rules

- Work in an isolated Git worktree (`python tools/worktree.py new <type>/<slug>`); keep primary `main` clean.
- Verify changes with `python tools/pre_pr_check.py` (or targeted `mvn -B -ntp test` / `npm --prefix clients/admin-web run test:fe-all`).
- Parallel worktree resource hygiene: when multiple agents/worktrees run on the same machine, run only targeted test files during development with capped Vitest workers (e.g. `npx vitest run <file> --maxWorkers=2`), avoid launching full `npm run test:fe-all` or unconstrained `vitest run` concurrently across parallel worktrees, and serialize final full verification runs (or pass `--maxWorkers=4`).
- Adopt mature official/mainstream starters and libraries (e.g. Spring Cache, Redisson, Spring Boot starters) for general infrastructure instead of hand-rolling custom pools, adapters, or cache orchestrators to work around outdated ArchUnit whitelists; update ArchUnit whitelists deliberately when adopting a standard Spring abstraction, and justify any non-trivial custom infrastructure before writing code.
- Never fake business success, weaken test assertions, edit applied migrations, or hand-edit generated contracts (`docs/api/openapi.json`, `clients/*/generated`).
- Report observed verification tiers honestly (coded / build / unit / mock / real MySQL / browser / real funds).
- MyBatis XML 统一路径：`market-infrastructure/src/main/resources/mybatis/mapper/{domain}/{MapperName}.xml`（`{domain}` 严格对应 `catalog / fulfillment / identity / merchant / operations / payment / pii / trade / tx`，驼峰文件名如 `CatalogQueryMapper.xml`）；严禁新增手写 `StringBuilder` 拼 SQL 的 `*SqlProvider` 或注解嵌套 `<script>`。
- 全仓 41 份 Mapper 已于 `#830` 100% 收口为标准分域 XML（`*SqlProvider` 与注解 SQL 均为 0）；新增或修改 SQL 必须编写标准分域 XML（用 `<sql>`/`<where>`/`<if>`/`<foreach>`），且所有 XML SQL 必须通过 `MyBatisExplainGate` 真实 MySQL `EXPLAIN` 校验。
