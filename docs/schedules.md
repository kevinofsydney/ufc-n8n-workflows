# Schedules

Times below are configured wall-clock values. An explicit workflow timezone wins; otherwise n8n uses the instance default, which was not supplied in the MCP workflow snapshots. Do not infer Sydney time from workflow names or owner location. Confirm the instance timezone before converting inherited schedules to local time. Weekday numbers: 0 Sunday, 1 Monday, …, 6 Saturday. Missing weekly days default to Sunday; missing minutes default to zero.

| Workflow | Trigger | Configured rule | Timezone |
| --- | --- | --- | --- |
| [UFC \| 1. Set Active UFC Event (Sunday nights)](workflows/1-set-active-ufc-event-sunday-nights.md) | Schedule Trigger | {"field": "weeks", "triggerAtHour": 18} | instance default |
| [UFC \| 2. Extract Picker Video Transcripts](workflows/2-extract-picker-video-transcripts.md) | Schedule Trigger | {"field": "weeks", "triggerAtDay": [1, 2, 3, 4, 5, 6], "triggerAtHour": 18} | instance default |
| [UFC \| 2. Extract Picker Video Transcripts](workflows/2-extract-picker-video-transcripts.md) | Schedule Trigger | {"field": "weeks", "triggerAtDay": [1, 2, 3, 4, 5, 6], "triggerAtHour": 6} | instance default |
| [UFC \| 3. Analyse Picker Video Transcripts](workflows/3-analyse-picker-video-transcripts.md) | Schedule Trigger | {"field": "weeks", "triggerAtDay": [2, 3, 4, 5, 6], "triggerAtHour": 6, "triggerAtMinute": 30} | instance default |
| [UFC \| 3. Analyse Picker Video Transcripts](workflows/3-analyse-picker-video-transcripts.md) | Schedule Trigger | {"field": "weeks", "triggerAtDay": [2, 3, 4, 5, 6, 1], "triggerAtHour": 18, "triggerAtMinute": 30} | instance default |
| [UFC \| 3. Analyse Picker Video Transcripts](workflows/3-analyse-picker-video-transcripts.md) | Schedule Trigger | {"field": "weeks", "triggerAtDay": [0, 3, 4, 5, 6, 2], "triggerAtHour": 12, "triggerAtMinute": 30} | instance default |
| [UFC \| 4. Add New UFC Events](workflows/4-add-new-ufc-events.md) | Schedule Trigger | {"field": "days", "daysInterval": 1, "triggerAtHour": 12, "triggerAtMinute": 0} | instance default |
| [UFC \| 6. UFC Consensus Picks (weighted)](workflows/6-ufc-consensus-picks-weighted.md) | Daily Digest Check | {"field": "days", "daysInterval": 1, "triggerAtHour": 18, "triggerAtMinute": 0} | Australia/Melbourne |
| [UFC \| svc.health_sweep](workflows/svc-health-sweep.md) | Every Hour | {"field": "hours", "hoursInterval": 1, "triggerAtMinute": 5} | Australia/Sydney |

## Jobs started by the hourly health sweep

The n8n Cloud Starter plan counts only top-level executions, and sub-workflow runs are free. So instead of timers of their own, these jobs are started by [svc.health_sweep](workflows/svc-health-sweep.md) from its hourly schedule, without waiting and with continue-on-error. Hours are Sydney time. Runs of the sweep through its Run Sweep trigger do not start them.

| Workflow | When the sweep starts it | Sweep node |
| --- | --- | --- |
| [UFC \| svc.auto_resolve_incidents](workflows/svc-auto-resolve-incidents.md) | Every hour | Run Auto-Resolve |
| [UFC \| 10. Fight-Week Card Check](workflows/10-fight-week-card-check.md) | Even hours (it still acts only in the 72 hours before the event) | Run Fight-Week Card Check |
| [UFC \| 7. Grade Picks](workflows/7-grade-picks.md) | Even hours, with an empty item so it runs as a scheduled grade | Run Grade Picks |
| [UFC \| 9. OpenRouter Balance](workflows/9-openrouter-balance.md) | 09:00 and 21:00, with scheduled: true | Run OpenRouter Balance |
