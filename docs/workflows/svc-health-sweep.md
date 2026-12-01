# UFC | svc.health_sweep

Detect silent pipeline problems and maintain health incidents every hour, count executions against the cloud quota, and start the other periodic jobs.

[Workflow catalogue](../workflows.md) · [Open in n8n](https://N8N_INSTANCE.example/workflow/oC1PuXuYb1pdeO0J) · [Sanitized snapshot](../../workflows/svc-health-sweep.json)

## Identity and version

- Workflow ID: `oC1PuXuYb1pdeO0J`
- Published: `True`
- Published version: `2ff00afa-ce52-4970-b0ea-89067b75372c`
- Draft version: `2ff00afa-ce52-4970-b0ea-89067b75372c`
- Snapshot: 2026-11-05. Published graph matched draft when read.
- Nodes: 27
- Timezone: `Australia/Sydney`

## How it works

1. Every hour at :05 (Sydney), read events, videos, Fight Card state, pipeline runs and incidents.
2. Check capture/analysis run gaps over 38 hours, running ledger entries older than two hours, and whether exactly one event is active.
3. Check missing event spreadsheets, cards not READY/PRESERVED within five days of start, NEEDS_REVIEW card changes, and changes pending more than 24 hours (6 hours within two days of the event).
4. Check card checks: two UNAVAILABLE checks in a row or a 12-hour streak within five days of start (card_check_unavailable), and no recorded check for 8 hours within 72 hours of start (card_check_stale), and a UFC bout ESPN has not listed for over 6 hours in the last two days (card_bout_held).
5. Check active-event videos PROCESSING over three hours and CARD_CHANGED re-analysis waiting over 13 hours.
6. Upsert health incidents, send new/reopened or daily reminder alerts and resolve health conditions that clear. Resolve suitable error incidents when later success/idle evidence exists; retrying incidents use the configured 45-minute no-further-failure rule.
7. Dispatch diagnose_incident without waiting to investigate eligible incidents.
8. On scheduled runs only, start svc.auto_resolve_incidents every hour, 10. Fight-Week Card Check and 7. Grade Picks on even Sydney hours, and 9. OpenRouter Balance at 09:00 and 21:00 Sydney, each without waiting and with continue-on-error.
9. On scheduled runs only, count top-level n8n executions started since the last sweep through the n8n MCP server, add them to this month's n8n_executions:YYYY-MM row in ufc_monitor_state, and alert on Telegram once when on pace to pass 2,500 (from the 7th) and at 70% and 90% used.

## Important behavior and limits

Thresholds intentionally differ from worker retry thresholds. The sweep reads the application's ledger rather than independently proving every n8n execution completed. Its retry-resolution rule infers success from no further failure, so read the recorded evidence. The scheduled jobs run as sub-workflows because the cloud Starter plan counts only top-level executions; one hourly sweep replaces five separate timers. Each started job keeps its own error workflow. Runs through Run Sweep do not start them. The execution count skips sub-workflow and manual runs and counts every other mode, so it can run slightly high; it estimates the older runs when more than 200 arrived since the last check.

## Triggers and input contract

```json
[
  {
    "name": "Every Hour",
    "type": "n8n-nodes-base.scheduleTrigger",
    "parameters": {
      "rule": {
        "interval": [
          {
            "field": "hours",
            "hoursInterval": 1,
            "triggerAtMinute": 5
          }
        ]
      }
    }
  },
  {
    "name": "Run Sweep",
    "type": "n8n-nodes-base.executeWorkflowTrigger",
    "parameters": {
      "inputSource": "passthrough"
    }
  }
]
```

Passthrough triggers accept caller JSON rather than enforcing a declared field schema. Inspect the linked validation/normalization code and caller mappings for runtime requirements. An omitted schedule field uses its n8n node default; see [schedules](../schedules.md).

## Connections to other workflows

Called by: No static caller in the exported workflows; entry may be scheduled, external, dynamic or error-driven.

- `Diagnose Unhandled Incidents` → [UFC | svc.diagnose_incident](svc-diagnose-incident.md); waitForSubWorkflow=`False`; node type `n8n-nodes-base.executeWorkflow`.
- `Run Auto-Resolve` → [UFC | svc.auto_resolve_incidents](svc-auto-resolve-incidents.md); waitForSubWorkflow=`False`; node type `n8n-nodes-base.executeWorkflow`.
- `Run Fight-Week Card Check` → [UFC | 10. Fight-Week Card Check](10-fight-week-card-check.md); waitForSubWorkflow=`False`; node type `n8n-nodes-base.executeWorkflow`.
- `Run Grade Picks` → [UFC | 7. Grade Picks](7-grade-picks.md); waitForSubWorkflow=`False`; node type `n8n-nodes-base.executeWorkflow`.
- `Run OpenRouter Balance` → [UFC | 9. OpenRouter Balance](9-openrouter-balance.md); waitForSubWorkflow=`False`; node type `n8n-nodes-base.executeWorkflow`.

Configured error handler: [UFC | svc.alert_failure](svc-alert-failure.md). See [monitoring](../monitoring.md) for production Error Trigger behavior.

## Data access and output

| Node | Table | Operation | Written fields |
| --- | --- | --- | --- |
| Read Pipeline Runs | ufc_pipeline_runs | get |  |
| Read Events | ufc_events | get |  |
| Read Card States | ufc_fight_card_state | get |  |
| Read Videos | ufc_videos | get |  |
| Read Incidents | ufc_incidents | get |  |
| Record Health Incident | ufc_incidents | upsert | incident_key, source, workflow_id, workflow_name, node_name, category, signature, last_message, status, occurrences, first_seen_at, last_seen_at, last_execution_id, last_execution_url, retry_count, last_retry_at, last_alerted_at, resolved_at, resolution |
| Read Execution Usage | ufc_monitor_state | get |  |
| Save Execution Usage | ufc_monitor_state | upsert | monitor_key, used_count, limit_count, checkpoint, status, last_checked_at, last_alerted_at |

Terminal nodes in the saved graph: `Record Health Incident`, `Send Health Alert`, `Diagnose Unhandled Incidents`, `Run Auto-Resolve`, `Run Fight-Week Card Check`, `Run Grade Picks`, `Run OpenRouter Balance`, `Save Execution Usage`, `Send Quota Alert`. Terminal nodes include notifications and parallel branches; not every terminal is the sub-workflow return contract. Caller wait settings and worker result code determine how outputs are consumed.

## Node reference

| # | Node | Type | Action / source | Execution settings |
| --- | --- | --- | --- | --- |
| 1 | Every Hour | scheduleTrigger |  |  |
| 2 | Run Sweep | executeWorkflowTrigger |  |  |
| 3 | Read Pipeline Runs | dataTable | get ufc_pipeline_runs | alwaysOutputData=True, executeOnce=True |
| 4 | Read Events | dataTable | get ufc_events | alwaysOutputData=True, executeOnce=True |
| 5 | Read Card States | dataTable | get ufc_fight_card_state | alwaysOutputData=True, executeOnce=True |
| 6 | Read Videos | dataTable | get ufc_videos | alwaysOutputData=True, executeOnce=True |
| 7 | Read Incidents | dataTable | get ufc_incidents | alwaysOutputData=True, executeOnce=True |
| 8 | Sweep Pipeline Health | code | [JavaScript](../../source/svc-health-sweep/08-sweep-pipeline-health.js) |  |
| 9 | Split Incident Updates | code | [JavaScript](../../source/svc-health-sweep/09-split-incident-updates.js) |  |
| 10 | Any Updates? | if |  |  |
| 11 | Record Health Incident | dataTable | upsert ufc_incidents |  |
| 12 | Send Health Alert? | if |  |  |
| 13 | Send Health Alert | telegram | Telegram sendMessage |  |
| 14 | Diagnose Unhandled Incidents | executeWorkflow | UB711gFJFn9OuZwb | onError=continueRegularOutput, executeOnce=True |
| 15 | Run Auto-Resolve | executeWorkflow | gfR9qKH6xCTJXzcg | onError=continueRegularOutput |
| 16 | Card Check and Grading Due | code | [JavaScript](../../source/svc-health-sweep/16-card-check-and-grading-due.js) |  |
| 17 | Run Fight-Week Card Check | executeWorkflow | ID44VEOFRj2lKTuv | onError=continueRegularOutput |
| 18 | Run Grade Picks | executeWorkflow | PulwhLsIZhfvCGxl | onError=continueRegularOutput |
| 19 | Credit Check Due | code | [JavaScript](../../source/svc-health-sweep/19-credit-check-due.js) |  |
| 20 | Run OpenRouter Balance | executeWorkflow | f2CKNtQUpZ5Rm80Z | onError=continueRegularOutput |
| 21 | Read Execution Usage | dataTable | get ufc_monitor_state | alwaysOutputData=True, executeOnce=True |
| 22 | Prepare Usage Query | code | [JavaScript](../../source/svc-health-sweep/22-prepare-usage-query.js) |  |
| 23 | List Recent Executions | httpRequest | https://N8N_INSTANCE.example/mcp-server/http |  |
| 24 | Count Executions | code | [JavaScript](../../source/svc-health-sweep/24-count-executions.js) |  |
| 25 | Save Execution Usage | dataTable | upsert ufc_monitor_state |  |
| 26 | Quota Alert? | if |  |  |
| 27 | Send Quota Alert | telegram | Telegram sendMessage |  |

## Exact graph edges

Main output indexes are zero-based. If outputs 0/1 mean true/false for an If node; Switch indexes follow the rule order in the snapshot. AI model/tool/parser edges configure the Agent rather than executing as the next main step.

| From | Connection | Output | To | Input |
| --- | --- | --- | --- | --- |
| Run Sweep | main | 0 | Read Pipeline Runs | 0 |
| Read Pipeline Runs | main | 0 | Read Events | 0 |
| Read Events | main | 0 | Read Card States | 0 |
| Read Card States | main | 0 | Read Videos | 0 |
| Read Videos | main | 0 | Read Incidents | 0 |
| Read Incidents | main | 0 | Sweep Pipeline Health | 0 |
| Sweep Pipeline Health | main | 0 | Split Incident Updates | 0 |
| Sweep Pipeline Health | main | 0 | Send Health Alert? | 0 |
| Sweep Pipeline Health | main | 0 | Diagnose Unhandled Incidents | 0 |
| Split Incident Updates | main | 0 | Any Updates? | 0 |
| Any Updates? | main | 0 | Record Health Incident | 0 |
| Send Health Alert? | main | 0 | Send Health Alert | 0 |
| Every Hour | main | 0 | Read Pipeline Runs | 0 |
| Every Hour | main | 0 | Run Auto-Resolve | 0 |
| Every Hour | main | 0 | Card Check and Grading Due | 0 |
| Every Hour | main | 0 | Credit Check Due | 0 |
| Every Hour | main | 0 | Read Execution Usage | 0 |
| Card Check and Grading Due | main | 0 | Run Fight-Week Card Check | 0 |
| Card Check and Grading Due | main | 0 | Run Grade Picks | 0 |
| Credit Check Due | main | 0 | Run OpenRouter Balance | 0 |
| Read Execution Usage | main | 0 | Prepare Usage Query | 0 |
| Prepare Usage Query | main | 0 | List Recent Executions | 0 |
| List Recent Executions | main | 0 | Count Executions | 0 |
| Count Executions | main | 0 | Save Execution Usage | 0 |
| Count Executions | main | 0 | Quota Alert? | 0 |
| Quota Alert? | main | 0 | Send Quota Alert | 0 |

## Code and configuration

- `Sweep Pipeline Health`: [source](../../source/svc-health-sweep/08-sweep-pipeline-health.js)
- `Split Incident Updates`: [source](../../source/svc-health-sweep/09-split-incident-updates.js)
- `Card Check and Grading Due`: [source](../../source/svc-health-sweep/16-card-check-and-grading-due.js)
- `Credit Check Due`: [source](../../source/svc-health-sweep/19-credit-check-due.js)
- `Prepare Usage Query`: [source](../../source/svc-health-sweep/22-prepare-usage-query.js)
- `Count Executions`: [source](../../source/svc-health-sweep/24-count-executions.js)

Full parameter expressions, sheet ranges, table filters, prompt/schema definitions and credential names are in the sanitized JSON snapshot. Credential IDs and values, webhook IDs, execution data and pinned data are excluded. Rebind credentials and environment-specific resources before importing. [Restore procedure](../operations.md#restore-or-clone).
