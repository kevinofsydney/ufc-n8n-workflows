# Migration from n8n Cloud to the homelab

Handover for any agent continuing this work. Last updated 9 December 2026.

**Current state (9 December, evening): the homelab is live.** Earlier that day: the owner chose a **straight cutover** instead of the parallel run. On 7 December the owner unpublished every cloud workflow, because the Google account behind the event spreadsheets reached its storage limit. Nothing has run in the cloud since. The owner also upgraded the cloud to n8n 3.6.0 (beta track). On the homelab, n8n is not started yet; the stack is pinned to the same 3.6.0. The workflow changes below are scripted in `scripts/build-homelab-import.py`. Next steps are in [Cutover checklist](#cutover-checklist).

## Why and when

- The cloud instance is on the Starter plan: **2,500 production executions a month**. November used 2,751, and executions have been blocked since **07:47 UTC on 21 November**. The quota resets on **1 December**.
- Until 1 December the schedules alone fired about **130 times a day (around 3,900 a month)**. The two 30-minute jobs, `svc.health_sweep` and `svc.auto_resolve_incidents`, accounted for about 2,900 of those. Only top-level executions count; sub-workflow runs are free.
- **Fixed on 1 December:** `svc.health_sweep` now runs hourly and starts auto-resolve, the fight-week card check, grading and the credit check as sub-workflows. Expected use is about 900 a month plus Telegram commands. See [Stretch the cloud quota](#before-decommissioning-stretch-the-cloud-quota).
- The blocked window had these effects:
  - UFC Doha (21 November) was not graded.
  - `1. Set Active UFC Event` did not run on Sunday 23 November, so UFC Riyadh (5 December) has no spreadsheet and no captured videos.
  - After the reset, the next scheduled runs should catch up. Check this on 1 December.
- The cloud instance runs **n8n 3.6.0 on the beta track** (upgraded by the owner on 9 December, from 2.50.5).
- **Decision (owner, 24 November):** move to a dedicated homelab VM rather than upgrade the plan.
- **Decision (owner, 9 December):** straight cutover. The homelab uses the production bot, the existing Supadata, OpenRouter and Google accounts, and the latest cloud data. The cloud account stays untouched as a fallback until the plan ends on 20 January. This replaces the [parallel run](#parallel-run-superseded).
- **Blocker for go-live:** the Google account is out of storage, so new event spreadsheets cannot be created. **Decision (owner, 9 December):** move the spreadsheets to the owner's other Google account by transferring ownership of the UFC folder, the template and every event spreadsheet. A transfer keeps file IDs, so the template and folder IDs in `svc.ensure_event_spreadsheet` and the `spreadsheet_id` values in `ufc_events` stay valid. The homelab's Google credentials sign in as the new account, and new event spreadsheets count against its storage.

## Target

The infrastructure plan, security design and runbook are in the homelab repository: [kevinofsydney/homelab `compose/n8n/README.md`](https://github.com/kevinofsydney/homelab/blob/main/compose/n8n/README.md). In short:

- **VM:** VM 140, with 2 vCPU, 3 GiB RAM and 40 GiB disk. It autostarts and is in the 3-day Proxmox backup job.
- **Firewall:** the Proxmox firewall allows public egress only, with DNS to the router, NFS to the NAS, and SSH in from the operator device.
- **Access:** no public ingress. The editor, API and MCP are tailnet-only, through `tailscale serve`.
- **Telegram:** a long-polling relay container forwards owner updates to a local Webhook node, authenticated with a header secret.
- **Image:** n8n 3.6.0, matching the cloud (pinned 9 December). Before the upgrade, the cloud's v3 migration report found no affected workflows. The Code node timeout stays at the v2 value of 300 seconds.

### State on 24 November

Done:
- VM created, firewall installed and verified from inside the guest. Private ranges and IPv6 are blocked; Telegram, Google and NAS NFS are reachable.
- The staging playbook applied cleanly (`ok=36 changed=16 failed=0`).
- Docker is running, and the pinned image was pulled and checked: runs as UID 1000, Node `fetch` available, `n8n --version` 2.48.8.
- `.env` (root, 0600) was created with a generated webhook path. The relay secret file was generated on the VM. Neither value has left the VM.

Waiting on the owner:
- A second bot's token (the owner places it on the VM).
- The second Supadata account and, ideally, a separate OpenRouter key.
- An NFS export for the backup share. This is why `qnap_backup_mount` was skipped in the first run.

## Workflow changes needed for self-hosting

`scripts/build-homelab-import.py` applies items 1, 2, 3 and 7 to the private cloud exports in `.private/workflows/` and writes import-ready files to `.private/homelab-import/`. It keeps workflow IDs, so item 4 and every Execute Workflow target need no rewrite when the files are imported with `n8n import:workflow --separate`. It also rebinds credentials and data-table IDs from `.private/homelab.json`, and moves the `Send Consensus` retry settings out of `parameters`, where the live workflow has them and n8n ignores them. It refuses sanitized snapshots. `scripts/export-cloud.py` refreshes `.private/` from the cloud API (site values and keys stay in `.private/`), and `scripts/load-homelab-tables.py` creates and loads the homelab data tables over its MCP endpoint. Data-table row IDs change in the copy; `svc.resolve_incident` therefore needs the new incident IDs or the incident key. The cloud workflows stay as they are.

1. **`5. Telegram Command Router`:** replace the Telegram Trigger with a Webhook node:
   - POST, path set to `RELAY_WEBHOOK_PATH` from the VM's `.env`
   - Header Auth credential checking `x-relay-secret` against the relay secret file
   - respond immediately

   Follow it with a Set or Code node that outputs `$json.body`, so every downstream expression that reads `message` and `callback_query` keeps working. The relay already drops senders outside the allowlist; keep the router's own owner check anyway.
2. **`2. Extract Picker Video Transcripts`:** replace the one `n8n-nodes-supadata` node with an HTTP Request node (header-auth credential) calling the same Supadata endpoint. Community packages stay disabled on the homelab.
3. **Workflows that call the instance itself:**
   - `svc.read_execution` and `svc.diagnose_incident` use the n8n public API (Bearer credential) and the instance MCP server URL. Point them at `http://localhost:5678` and create a new API key on the homelab.
   - Execution links: no workflow builds them from a hard-coded cloud address (checked 9 December). n8n fills them from `N8N_EDITOR_BASE_URL`, which the Compose file sets to the tailnet address.
4. **Error workflow:** after import, set `settings.errorWorkflow` on every caller to the new ID of `svc.alert_failure`.
5. **Heartbeat:** add a final HTTP request to `svc.health_sweep` that pings an external heartbeat URL. Not scripted yet: the owner first picks the heartbeat service.
6. **Timezone:** done on 1 December. Every timed workflow sets Australia/Sydney itself, and the cloud default was confirmed as Sydney from run times. Set `N8N_TIMEZONE=Australia/Sydney` on the homelab anyway, for anything new.
7. **Execution quota count:** `svc.health_sweep` counts executions against the cloud Starter limit (see [monitoring](monitoring.md#execution-quota)). The homelab has no limit: disconnect the `Read Execution Usage` branch there, or it alerts against a quota that does not apply.

## Migration procedure

| Step | Who | Notes |
| --- | --- | --- |
| Export workflows | Agent | Use MCP `get_workflow_details` for all 29 `UFC \|` workflows into `.private/` (Git-ignored). Also download the cloud dashboard backup as a second copy; it holds 78 workflows including archived ones. |
| Export data | Agent | Copy all rows of the 10 UFC data tables through MCP. The 27 `RA \|` tables belong to an archived project: ask the owner before moving them. `RA \| secrets` contains secrets and should not be copied blindly. |
| Owner setup | Owner | Create the owner account and turn on two-step login. Save the encryption key to a password manager. Create the API key and enable MCP. |
| Credentials | Owner | Recreate only those in use: Telegram (test bot first), Google Sheets and Google Drive (own OAuth client, In production), OpenRouter, Supadata (as header auth), YouTube API key (query auth), Exa header auth, n8n Bearer (new homelab key), and the relay Header Auth. The agent never types secrets. |
| Data tables | Agent | Create the 10 tables from `inventory/data-tables.json` and load the rows. Record the new table IDs. |
| Import | Agent | Import unpublished. Rewrite workflow IDs, data-table IDs, credential IDs, `errorWorkflow`, Execute Workflow targets and IDs inside Code nodes (see [dependencies](dependencies.md)). Apply the changes listed above. Validate every workflow. |
| Agent | Agent | Recreate the first-class Agent "UFC Incident Diagnostician" if the homelab version supports Agents. Otherwise keep diagnosis in the workflow AI Agent node. |
| Test | Agent and owner | Use the test bot. Run the order in [operations](operations.md#restore-or-clone): spreadsheet and card services, capture and analysis, views and grading, then diagnostics. |
| Go live | Agent | Publish on the homelab in dependency order with the production bot (see [Cutover checklist](#cutover-checklist)). Watch the first full cycle. |
| Rollback | Agent | While both run, rollback just means unpublishing the homelab workflows. After decommissioning, and until the plan ends: stop the relay and republish the cloud router and schedules. The cloud Telegram Trigger re-registers its webhook when published. |

## Cutover checklist

| # | Step | Who | State |
| --- | --- | --- | --- |
| 1 | Pin n8n 3.6.0 to match the cloud (homelab repo) | Agent | Done |
| 2 | Re-export all 29 workflows and the 10 data tables from the cloud with `scripts/export-cloud.py` | Agent | Done 9 Dec (29 workflows; 5,229 rows, counts re-checked) |
| 3 | Production bot token in the relay secret on the VM | Owner | Done 9 Dec (Telegram `getMe` ok) |
| 4 | Start n8n (approval) | Agent | Done 9 Dec: 3.6.0 healthy, tailnet only. Relay not started |
| 5 | Owner account, two-step login, encryption key saved, MCP on | Owner | Done 9 Dec |
| 6 | Recreate credentials in the editor | Owner | Done 9 Dec (9 credentials) |
| 7 | Create the data tables and load rows with `scripts/load-homelab-tables.py` | Agent | Done 9 Dec: all 10, counts match the cloud |
| 8 | `build-homelab-import.py`, then `n8n import:workflow --separate` on the VM | Agent | Imported 9 Dec, unpublished, IDs kept, every node type present on 3.6.0. Re-run with `--strict` once credentials exist |
| 9 | Transfer the UFC folder, template and event spreadsheets to the new Google account; sign the Google credentials in as that account | Owner | Done 9 Dec; a read-only check read every template tab |
| 10 | Publish in dependency order, start the relay, test | Agent, owner | Done 9 Dec. All 29 published; relay polling with the production bot. Tested on the homelab: capture and analysis (10 UFC 335 videos), every Telegram command (`/menu`, `/status`, `/videos`, `/video`, `/consensus` and `plain`, `/leaderboard`, `/credits`, `/issues`, `/issue`, `/fixed`, `/grade`, duplicate `/addvideo` and `/retry` refused), the failure alert, diagnosis through the local MCP endpoint, the health sweep and its jobs, Add New Events and Set Active Event. Three homelab bugs fixed (PRs #13, #15, #16) |
| 11 | Backup export, backup and restore test; Uptime Kuma and heartbeat | Owner, agent | Open |

## Parallel run (superseded)

Superseded on 9 December by the straight cutover. Kept for the cost figures.

The owner chose a parallel run over a cutover. The two instances must not share anything that both write to:

| Resource | Cloud (current) | Homelab (parallel) |
| --- | --- | --- |
| Telegram | Production bot, webhook | Second bot, through the relay (one bot cannot use a webhook and polling at once). The owner mutes whichever chat is noisier. |
| Event spreadsheets | Existing Drive folder and template | **Separate Drive folder** with its own copy of the template. Point `svc.ensure_event_spreadsheet` at it. |
| Data tables | Cloud copies | Homelab copies, seeded from the cloud. Expect them to drift: grades, incidents and video state are kept per instance. |
| Supadata | Current account | **Second account** (owner provides). |
| OpenRouter | Current key | **A separate key is recommended.** The current key has a monthly limit with about $8.70 left (20 November), and a shared key would hide which instance spent it. |
| YouTube Data API | Same key is fine | Same key. |

### Cost of running twice

- **OpenRouter:** extraction costs about **1.4¢ per video**, measured on two Doha videos on 19 November (`openai/gpt-6-luna-pro`, about 60k input and 18k output tokens). At about 17 videos a card that is roughly **$0.25 a card**. The consensus explanation costs about $0.004 a card. A parallel run adds about $1 a month.
- **YouTube Data API:** every call is a 1-unit method (`channels.list`, `playlistItems.list`, `videos.list`); nothing uses the 100-unit `search.list`. One capture run costs about 15–30 units, giving about 50–100 units a day against the default 10,000-unit daily quota, so roughly 1%. Running twice is still about 1–2%. This is estimated from the workflow calls; Google Cloud's quota page has the exact figure.
- **Supadata:** one transcript per video per instance, covered by the second account.

### Decommissioning the cloud instance

Once the homelab has handled at least one full card and the owner is satisfied:
1. Unpublish the cloud schedules and router.
2. Point the production bot at the homelab relay by putting its token in the relay secret and restarting the relay. The relay clears the cloud webhook on start.
3. Point the homelab back at the production Drive folder if you want one sheet history, or keep the new folder.
4. Keep the cloud account untouched until the plan ends, as a fallback.

## Before decommissioning: stretch the cloud quota

Done on 1 December. The Starter plan counts only top-level executions, so five timers became one:

| Before | After |
| --- | --- |
| `svc.health_sweep` every 30 min (~1,440 a month) | Hourly (~720 a month) |
| `svc.auto_resolve_incidents` every 30 min (~1,440) | Started by the sweep every hour (free) |
| `10. Fight-Week Card Check` every 2 h (~360) | Started by the sweep on even hours (free) |
| `7. Grade Picks` every 2 h (~360) | Started by the sweep on even hours (free) |
| `9. OpenRouter Balance` at 09:00 and 21:00 (~60) | Started by the sweep at those hours (free) |

Capture, analysis, add-events, consensus and set-active keep their own schedules (about 190 a month). That leaves about 900 a month plus Telegram commands, enough to keep the cloud running until the plan ends on 20 January.

Since 1 December the sweep also counts top-level executions each hour and warns on Telegram when the month is on pace to pass 2,500, and at 70% and 90% (see [monitoring](monitoring.md#execution-quota)).

The trade-offs: health alerts can arrive up to an hour after a problem starts instead of 30 minutes, and a retried error is closed after up to about 1h45m instead of about 75 minutes.

The homelab import uses this repository's snapshots, so it gets the same structure. That is harmless there, and keeps the two instances alike.

## Homelab cadence (9 December)

The homelab has no execution quota, so the owner chose to run the slowed-down jobs more often. `build-homelab-import.py` applies these on top of the cloud snapshots; the schedules page still describes the cloud.

| Job | Cloud (from 1 December) | Homelab |
| --- | --- | --- |
| Health sweep | Hourly | Every 15 minutes |
| Card check | Every 2 h, only in the 72 h before an event | Hourly at any time; every 15 minutes in the 72 h before an event |
| Grading | Every 2 h | Every 15 minutes. Scheduled runs stay silent until every bout is final on ESPN (within 24 h of the start), so a card can't be graded early |
| Diagnosis | 210 minutes after an alert | 30 minutes after an alert (DeepSeek V4.1 Flash) |
| Capture | 06:00 and 18:00, Monday to Saturday | Every 2 hours at :00 |
| Analysis | 06:30, 12:30, 18:30 on set days | Every 2 hours at :30 |
| Consensus digest | Daily 18:00 check, sent 1–30 h before the event | Checked every 2 hours at :50. Sent once per event, then again ("Updated pre-event digest") only when a bout's favoured fighter changes |

Extra cost: none for the sweep, card checks and grading. Capture and analysis cost the same per video, because each video is fetched and analysed once. Diagnosis and consensus explanations add fractions of a cent.

## Quiet capture notifications (10 December)

With capture every 2 hours, the owner was getting up to 12 capture messages a day, most saying nothing changed. **Decision (owner, 10 December):** a scheduled capture run messages only when something changes. The owner also chose not to have a daily roll-up, because Shorts counts don't matter to them. `quiet_capture_notifications` in `build-homelab-import.py` applies this, using [`homelab/capture-quiet/quiet.js`](../homelab/capture-quiet/quiet.js). It is live on the homelab.

| Scheduled run | Message |
| --- | --- |
| A video captured, or given up after 3 attempts | Yes |
| A YouTube channel failed | Yes |
| A video newly unverified (no usable duration, such as a live stream or premiere) | Yes, once per video. The IDs already reported are kept for 7 days in the workflow's static data, key `unverified_seen` |
| Nothing new, Shorts excluded, or a retry still in progress | No |

When a scheduled message is sent, it leaves out the Shorts count. A retry still shows in the next message that is sent for another reason, and its final outcome (captured or given up) always gets one.

`/capture` and `/addvideo` runs always reply in full, as before. The pipeline ledger (`ufc_pipeline_runs`) records every run, quiet or not, so `/status` and the health sweep see the same as before. A new If node, `Send This Summary?`, sits before `Send Telegram Summary`. Analysis needed no change: it sends a message only for a video it has analysed. Tests: `node --test homelab/capture-quiet/quiet.test.mjs`.

## Card check retries (11 December)

On 10 December one `svc.detect_card_changes` run (out of about 100 that day) failed because the homelab could not look up ESPN's address (DNS error `EAI_AGAIN`). The next run, 15 minutes later, worked. The three web fetches in that workflow (UFC card, UFC card without region, ESPN round data) now retry up to 3 times, 5 seconds apart, so a brief DNS or network blip no longer fails the run or sends a failure alert. `retry_card_fetches` in `scripts/build-homelab-import.py` applies the same settings.

## Predictions Tracker read separately (11 December)

The UFC Predictions Tracker channel makes no picks of its own: it reports what the other YouTube prediction channels pick. **Decision (owner, 11 December):** it is no longer counted as a capper. Instead a homelab-only workflow, `UFC | svc.analyse_predictions_tracker` (ID `TrackerAnalyse01`), reads its videos with their own prompt. Its sources, builder and tests are in [`homelab/predictions-tracker/`](../homelab/predictions-tracker/).

For every bout the narrator covers, it records:

| Column group | What it is |
| --- | --- |
| `channels_*` | The fighter most YouTube prediction channels pick, with count, total and share |
| `best_*` | The fighter the best predictors pick |
| `best_fav_*`, `best_dog_*` | The fighter the best favourite and best underdog predictors pick |
| `best_mov` | How the best method-of-victory predictors see it (for example `Dyer DEC 5/6`), or a split |
| `channels_mov` | The most common method prediction across all channels |

The model only transcribes the numbers the narrator says. Code then works out which fighter each group favours: "the underdog Hill is picked by the best underdog predictors 3 of 8" becomes Dyer 5/8. Names are matched to the Fight Card. A tie is shown as a split.

- **When:** every 2 hours at :45, after capture (:00) and analysis (:30). It reads the active event's newest tracker video that has not been read by this prompt. A failed read is retried up to 3 times; one stuck in PROCESSING is retried after an hour. On demand: `{"video_id": "…"}`.
- **Output:** one row per bout in a new `Predictions Tracker` tab of the event spreadsheet, keyed by `tracker_row_id` (event and bout). A newer tracker video updates the same rows. It also sends one Telegram message per video, listing each bout's picks and the tracker's "best betting opportunities". It uses the same model and price ceiling as workflow 3; the UFC 335 read cost under 1 cent.
- **Not a capper any more:** workflow 3 skips tracker videos. Consensus, grading (and so the scorecard), the leaderboard and the expert-picks export ignore the tracker's rows. Its older capper-style rows from 17 events stay in the sheets and data tables untouched. The patches are `skip_tracker_analysis`, `skip_tracker_grading`, `skip_tracker_leaderboard` and `consensus_tracker` in `build-homelab-import.py`.
- **In the consensus:** a new node, `Read Predictions Tracker`, reads the tab, and each bout in the consensus message gets a line like `📊 Tracker: channels Dyer 88% · best Dyer 6/8 · fav Dyer 5/6 · dog Dyer 5/8 · MoV Dyer DEC 5/6`. Events without the tab are unaffected.
- **State:** the workflow owns the tracker videos' `analysis_*` fields in `ufc_videos`; `analysis_prompt_version` starts with `tracker-`.

Tests: `node --test homelab/predictions-tracker/*.test.mjs`. Live since 11 December 2026. The first read (UFC 335) found all 13 bouts.

## Follow-on: Fight Analyser expert picks

Built on 10 December 2026, at the owner's request: the Fight Analyser's Bout page shows which fighter each picker takes and a summary of what they said ("What the cappers are saying").

1. A homelab-only workflow, `UFC | svc.export_expert_picks` (ID `ExpPicksExport01`), runs every 30 minutes. It exports the active event plus events from the last 4 days. Its sources and builder are in [`homelab/export-expert-picks/`](../homelab/export-expert-picks/).
   - For each event it reads Picks, Fight Analysis, Props and Fight Card from the event spreadsheet, plus pick grades and fight results.
   - Per channel and bout the latest extraction wins and VOID rows are left out, as in the consensus. Bouts are keyed by fighter names, so a pick made before a card change stays with its bout.
   - It writes `events/<date>_<event_key>.json` to the **private** repository `ufc-expert-picks`, whose README describes the format. It commits only when the content hash changes.
   - On demand: `{"event_key": "…"}` or `{"all": true}`. Add `{"dry_run": true}` to build without GitHub.
2. The Fight Analyser reads those files at page load through the GitHub API, using a read-only token, and caches them for 10 minutes. The section is owner only, and the summaries never enter its public database release.
3. Still planned there: rate each channel on earlier cards only, and test a "model + experts" layer out of sample (history from July 2026: 19 graded cards and 1,792 graded picks).

If a read fails (for example Google's limit of about 60 sheet reads a minute during a full backfill), that event is skipped and its file on GitHub is left as it was. The run then fails, so a scheduled run records an incident. Sheet reads retry up to 5 times. A missing tab is not an error: older spreadsheets have no Fight Analysis tab.

Live since 10 December 2026, using credential `Github expert picks`. The first full export wrote 21 events. Two have no picks: UFC Oklahoma (its sheet predates the analysis) and Fight Night Allen vs Duncan (an empty spreadsheet).

It needs only outbound access to GitHub. The GitHub credential is a fine-grained token with read and write access to that one repository's contents.
