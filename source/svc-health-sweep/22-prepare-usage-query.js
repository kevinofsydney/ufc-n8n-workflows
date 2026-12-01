// Finds where the last execution count stopped. One ufc_monitor_state row per UTC month (the n8n Cloud quota
// resets on the 1st), keyed n8n_executions:YYYY-MM. checkpoint holds the newest execution id already counted.
const rows=$input.all().map(item=>item.json).filter(row=>String(row.monitor_key||'').startsWith('n8n_executions:'));
const now=$now.toJSDate();
const monthStart=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
const checkpointId=Math.max(0,...rows.map(row=>Number(row.checkpoint)||0));
const lastChecked=rows.map(row=>row.last_checked_at?new Date(row.last_checked_at).getTime():0).reduce((a,b)=>Math.max(a,b),0);
// Ask from 15 minutes before the last check, so a run that started just before it is not missed. The id filter
// in Count Executions stops anything being counted twice. With no history, count from the start of the month.
const startedAfter=checkpointId&&lastChecked?new Date(lastChecked-15*60000):monthStart;
return [{json:{rows,checkpoint_id:checkpointId,started_after:startedAfter.toISOString(),now:now.toISOString()}}];
