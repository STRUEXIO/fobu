# Contributing to FoBu

Use Node.js 22 and pnpm 12.10.0. Run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test` and `pnpm build`. Install browser engines with `pnpm --filter @fobu/e2e exec playwright install chromium webkit`, then run `pnpm e2e`.

Use synthetic data and include a regression test. Update SOURCE.txt for new or removed source files. Keep third-party notices current. Contributions must be available under AGPL-3.0-only. Report security issues privately as described in SECURITY.md.
