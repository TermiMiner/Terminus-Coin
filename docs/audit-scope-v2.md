# Audit scope v2 (superseded)

`audit-scope-v2` was replaced by `audit-scope-v3` on 2026-12-03. The current scope statement is [`audit-scope-v3.md`](audit-scope-v3.md).

The two differ in one place in the program's logic: under v3, `claim_yield` also refuses while the program is paused (#15). v2's build was 630,544 bytes, sha256 `3679aaf2494298916a7fed98725d10096a4bcfec01d90dc1a74f3a0e2c852985`. Devnet ran it from 2026-11-17 until its upgrade to v3.
