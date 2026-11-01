# AGENTS.md — Aegora Backend

Follow the shared coding-agent rules in [`aegora-frontend/AGENTS.md`](https://github.com/bcd-Aegora/aegora-frontend/blob/main/AGENTS.md) and the product/architecture source of truth in [`aegora-docs`](https://github.com/bcd-Aegora/aegora-docs).

## Explain after coding

Whenever you finish writing or changing code (or project structure/docs that affect how the system works), end with a short teaching-style recap the user can reuse in interviews or reviews:

1. **What changed** — files/folders touched, in plain language.
2. **Why** — the problem or goal this solves.
3. **Logic / how it works** — the important control flow, data flow, or design decision (not a line-by-line dump).
4. **Key terms** — briefly define anything non-obvious (e.g. ABI, `.gitkeep`, registry) if introduced in that change.

Keep it clear and exam-friendly. Prefer concrete examples from the change over generic theory. Do this even for small cleanups when they affect understanding of the project.
