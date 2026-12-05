# OMD on DeepSeek Harness 0.2.2-rc.5

## Scheduling

Each parent session owns a graph. Configuration is captured when the graph is created. Claim checks dependencies, declared write scopes, overall parallelism, provider limits and optional per-model limits. Model IDs are case sensitive. For inherited routes OMD asks DSH for the current delegation options. Each claim retains both the requested route and the effective reservation. The native tool rechecks that reservation immediately before dispatch. An unresolved inherited route waits when the affected limit cannot be evaluated. Separate graph sessions have separate budgets.

A claim returns the native tool, a unique dispatchName and the task. The parent passes that name to omd_research or omd_worker. Explicit routes pass the claimed provider/model and any configured reasoning effort. Inherited routes omit these overrides. DSH owns model selection, approval, execution and delivery. A write scope only prevents overlapping declared edits within the graph.

OMD checks the parent session's committed Plan mode before mutating the graph or dispatching a Worker. The parent can still inspect status and routes or request standalone Research. While the graph has unfinished work, a parent message can steer a currently running assignment. Once that native run settles, a follow-up needs a new assignment.

The parent preset records an accepted `/dag-ulw` request before submitting its message and attachments to DSH. The request is correlated with the native user message and turn. Until a plan is persisted, the status view shows the observed queue or turn outcome with zero new nodes. An accepted request alone does not count as a dispatch. `/dag-status` reads the session’s request and graph without scheduling a turn.

## Execution records

The parent preset observes the admitted call and checks the local child's parent, preset, dispatch name, session ID and run ID at subagent/start. Only the corresponding subagent/end can settle that attempt. Child-authored text is retained separately from the native stop reason. A failed attempt can retry within the snapshotted budget. An undispatched reservation can be cancelled. A running child keeps its slot until DSH observes its end.

Status compares outstanding reservations against the live run and DSH's parent-owned child catalog. The pinned host's durable catalog identifies sessions but does not identify the completed run of a reused session. An ambiguous run is shown as needs-reconciliation and retains its slot. Start a fresh session for independent work after inspecting the old run. Old alpha.2 records retain their original agent-reported semantics.

## Verification

An approved verify lane can declare an exact foreground shell command and a project-relative working directory. The parent obtains the project directory from DSH. A matching Worker tool result records the actual command, cwd, child session, run ID, attempt, tool call ID, exit code, signal and timeout state. Missing or failed evidence keeps the lane from passing. Verification without a command can still collect a human-readable review.

OMD captures Git HEAD, index metadata and tracked plus non-ignored untracked file contents before and after the check. Status checks the current revision before displaying verified. Generated ignored files and external dependencies are outside this revision. An unavailable snapshot, unsupported workspace or changed worktree cannot certify a result. Each passed command covers the assertion it actually runs.

The command's working directory must belong to the same Git worktree and be included in its snapshot. A nested checkout can be opened as its own project. Changes to owner, group or other execute permissions invalidate previous evidence.

The OMD Graph conversation tab reads a projection of the current session’s ledger through the owner’s DSH Web connection. A passive refresh reports the recorded command outcome without hashing the worktree. An explicit worktree check re-evaluates that evidence against the current files. Opening an archived graph leaves the session inactive.

The ledger lives under the DSH home, keyed by a hash of the native parent session ID. Graph updates read and write synchronously and replace the ledger file atomically. Run only one host per profile/session. Research and Worker presets omit nested delegation. Native permissions and the deployment's global MCP configuration determine tool access.

## Acceptance checklist

- Pack the plugin, install it in a fresh Web profile and assert the three presets and four parent tools are active.
- Read a newly generated value through a native Research child. Match the child tool result, its native run, its delivery to the parent and the final graph status. Check the input remains unchanged.
- Run successful and failing native Worker commands and recheck after editing the verified revision.
- Run the read check separately against each real model registration. Record unmeasured routes explicitly.
- Run the paired AgentTeams pilot before publishing performance or quality comparisons. [Pilot instructions](../benchmarks/README.md)

The source references for DeepSeek Harness and Oh My Hermes are listed in [NOTICE](../NOTICE.md).

## Live model read check

The default provider adapters run offline. To exercise a specific registered Research model, set its actual DSH provider and model IDs. The parent still uses a deterministic adapter so the same delegation and result assertions apply. The runner creates a temporary Web profile. If the provider is configured through a host overlay, supply its absolute path in OMD_E2E_PROVIDER_PATCH. Supply credentials through the provider's usual environment.

```bash
OMD_E2E_CHILD_PROVIDER=your-provider-id \
OMD_E2E_CHILD_MODEL=your-model-id \
OMD_E2E_PROVIDER_PATCH=/absolute/path/to/provider.patch.yml \
npm run test:dsh
```

Repeat with each model. The 18-run pilot also measures the live parent model and is a separate experiment.
