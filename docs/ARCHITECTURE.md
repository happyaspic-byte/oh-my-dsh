# Architecture / v0.1 alpha

## Decisions

1. Use DSH native AgentPreset registry and defineTool, resolving built-ins from the host loader rather than bringing another copy of Cordis or DSH.
2. Do not create provider credentials or change selected defaults. Unconfigured category routes inherit the main session; explicit routes are candidate advice for native authorized model selection. Failure never authorizes a new model silently.
3. Graph engine is pure deterministic JS except timestamps. It validates node IDs, edges, cycles, scopes and downstream verification coverage; claim respects global and provider caps and conflicting literal declared paths. `retry` is explicit, bounded, and advances a chain only for a reported provider failure.
4. Session identity comes from `exec.agent.id`, not a model argument. Store by SHA-256 key, atomic file replacement, 0700/0600 creation modes. In-process synchronous operations serialize mutation; cross-host concurrency is not supported. No cross-session reads or arbitrary process execution in the ledger.
5. Read-oriented and worker presets do not mount the OMD graph tool or further native spawn tools. This is a lean surface, not a security sandbox: global MCP and plugins may still expose additional capabilities.

## State machine

planned -> running (claim) -> reported | failed (settled report). failed -> planned (bounded explicit retry, configured fallback on provider failure). planned -> cancelled. A planned node with unsatisfied deps is shown as blocked. Running remains reserved until a report that asserts native settlement; cancel never releases running lanes. All reported is reported-complete, never verified. A verification lane depends on every write lane it covers. A separate lane is useful but its reports alone are not execution evidence.

## Source / API references

- https://github.com/rlaope/oh-my-hermes — design reference, not copied implementation.
- https://github.com/ninipa/oh-my-dsh-slim/blob/v0.8.10/README.md — host preset lifecycle and role delegation reference.
- https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/preset/agent-preset — registry declarations.
- https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/core/tools — defineTool contract.
- https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/subagent/tool-subagent — native subagent preset selection and model selection. Public master docs can differ from the pinned host. Validate installed source before expanding support.

## Acceptance checklist (live, not yet run)

- [ ] Target CLI reports 0.2.2-rc.5 and compatible Node version. Install in isolated profile with no forced exemptions.
- [ ] New presets appear and existing default remains unchanged. Confirm startup diagnostics contain no OMD mount errors.
- [ ] Open Oh My DSH; graph tool visible; two independent read tasks produce distinct native child handles and settlement notices. No files modified by read test.
- [ ] Verify provider routing using real allowed model IDs; unsupported route yields explicit failure; configured fallback only after retry.
- [ ] Use disposable repo with independent write scopes, overlapping scope, a deliberate failing test, and cancellation. Confirm graph never claims overlapping declared writes and never claims verified solely from a report.
- [ ] Restart after a finished session, read ledger, inspect native child state before retry; test uninstall and baseline recovery.
- [ ] Compare same task/model with and without DSH Ops, Billion Context, Mnemon, and global REA; report token schema, TTFT, cache, wall time and correctness. No performance claims until measured.

## Roadmap

v0.2: installed-host API contract probes; native lifecycle event evidence and automatic dispatch; robust persistent locks and cancellation recovery; actual sandbox/worktree isolation for write scopes.

v0.3: native settings UI (ko/en), per-category capability validation, model-catalog discovery, configurable evidence gate, optional independent multi-model council.

v0.4: integration measurements with DSH Ops/Billion Context; role-local MCP allowlists and token budgets; optional external coding agent delegation only through authorized native providers.
