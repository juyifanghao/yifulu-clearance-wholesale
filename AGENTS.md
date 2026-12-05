# Repository rules

- Work in an isolated Git worktree (`python tools/worktree.py new <type>/<slug>`); keep primary `main` clean.
- Verify changes with `python tools/pre_pr_check.py` (or targeted `mvn -B -ntp test` / `npm --prefix clients/admin-web run test:fe-all`).
- Never fake business success, weaken test assertions, edit applied migrations, or hand-edit generated contracts (`docs/api/openapi.json`, `clients/*/generated`).
- Report observed verification tiers honestly (coded / build / unit / mock / real MySQL / browser / real funds).
