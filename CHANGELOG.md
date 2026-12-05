# Changelog

## 0.1.0-alpha.7

- Record accepted `/dag-ulw` requests before handing them to the model. The graph tab and `/dag-status` show when a request is queued, awaiting a plan, or ended before a graph was created.
- Check for a plan before the parent uses task tools on a new slash request. DSH Plan mode keeps its approval flow.
- Exercise a skipped graph initialization, a failed turn, ordinary chat after failure, and a fresh request in the pinned DSH Web host.

## 0.1.0-alpha.6

- Start a graph task from the parent session with `/dag-ulw <task>`. Use `/dag-status` to inspect progress without an additional model turn.
- Add the OMD Graph conversation tab with a dependency diagram and per-task model, attempt and verification details. The view can inspect a saved graph after reopening its session.

## 0.1.0-alpha.5

- Add a read-only `omd_pe_info` Research tool for changes involving Windows executables. It reads at most 64 MiB and reports file size, SHA-256 and basic PE headers.
- Wait for preset registration during plugin startup so a registration error reaches the host. Unregister any presets added before the error.
- Honor active Plan mode on graph mutations and worker dispatch. During a graph, parent messages can steer the current child but cannot restart a settled child outside the concurrency limit.
- Recheck the actual verification working directory and executable permissions before reporting a passing result. Re-run older checks on worktrees with executables to refresh their evidence.
- Preserve linked model configuration files on save and surface ambiguous model IDs even when a provider's catalog is temporarily unavailable.
- Exercise the Research-to-edit-to-test handoff in the pinned Web host with a real regression that fails on the original CLI and passes after the Worker edit.

## 0.1.0-alpha.4

- Choose models for REA, coding and other categories in DSH Web settings. Changes apply to new graphs and preserve independent category settings.
- Configure Qwen4 and Flash by editing two model IDs in the REA and coding example. Resolve their providers from the delegation routes allowed in the parent session.
- Exercise model-setting persistence and delegated routes against the packed plugin in a fresh DSH Web profile.

## 0.1.0-alpha.3 (candidate)

- Enforce graph, provider and optional per-model limits across inherited and explicit routes.
- Bind each dispatch to its native DSH child session, run ID and graph attempt. Preserve alpha.2 report history.
- Verify declared shell checks against the native result, working directory and Git worktree revision.
- Exercise real native delegation and provide paired fixtures for comparison with NanmiCoder AgentTeams.

## 0.1.0-alpha.2

- Register the shared `list_subagent_models` tool once so the main DeepSeek Harness preset mounts. Both delegation tools still support model selection.
- Require Node.js 24.9.0 or newer, matching the DSH 0.2.2-rc.5 CLI.
- Check the packed plugin against the real Web preset registry in CI.

## 0.1.0-alpha.1

- Independent DSH-native orchestrator and two worker preset declarations.
- Configurable category routes, provider concurrency limits and bounded fallback selection.
- Persisted task graph with cycle detection, dependency gates, declared write-scope conflict avoidance, child handles, and evidence ledger.
- Native host delegates actual execution; reported outcomes never become verified automatically.
- Core tests, sample plans, local doctor and package checks. DSH live compatibility remains unverified.
