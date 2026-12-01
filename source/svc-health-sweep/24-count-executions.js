// Adds the executions started since the last sweep to this month's count, so the total survives n8n pruning
// old executions. n8n Cloud counts only top-level runs: sub-workflow ('integrated') and manual runs are skipped.
// Every other mode is counted, which may slightly overcount (for example error-workflow runs).
// Alerts once per level each month: on pace to pass the limit (from the 7th), then 70% and 90% used.
const LIMIT=2500;
const RANK={'':0,pace:1,'70':2,'90':3};
const prep=$('Prepare Usage Query').first().json;
const raw=String($input.first().json.data??$input.first().json.body??'');
const line=raw.split('\n').find(l=>l.startsWith('data: '));
if(!line)throw new Error('The n8n MCP server returned no data.');
const rpc=JSON.parse(line.slice(6));
if(rpc.error)throw new Error('n8n MCP error: '+JSON.stringify(rpc.error).slice(0,300));
const text=(rpc.result?.content||[]).map(c=>c.text||'').join('');
if(rpc.result?.isError)throw new Error('n8n MCP error: '+text.slice(0,300));
const page=JSON.parse(text);
const listed=page.data||[];
const fresh=listed.filter(e=>Number(e.id)>prep.checkpoint_id);
const counted=fresh.filter(e=>!['integrated','manual'].includes(e.mode));
const now=new Date(prep.now);
const month=prep.now.slice(0,7);
const byMonth={[month]:0};
for(const e of counted){const m=String(e.startedAt||prep.now).slice(0,7);byMonth[m]=(byMonth[m]||0)+1;}
// More than one page since the last check (the sweep missed many hours): the page holds the newest runs, so
// estimate the older ones from this page's mix and add them to the month of the oldest run listed.
let estimated=0;
if(page.nextCursor&&Number(page.count)>listed.length){
 estimated=Math.round((Number(page.count)-listed.length)*(fresh.length?counted.length/fresh.length:1));
 const m=String(listed.at(-1)?.startedAt||prep.now).slice(0,7);
 byMonth[m]=(byMonth[m]||0)+estimated;
}
const checkpoint=String(Math.max(prep.checkpoint_id,...fresh.map(e=>Number(e.id))));
const monthStart=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1);
const monthEnd=Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1);
const resetLabel=new Date(monthEnd).toLocaleDateString('en-AU',{day:'numeric',month:'long',timeZone:'UTC'});
const fmt=n=>n.toLocaleString('en-US');
return Object.entries(byMonth).map(([m,added])=>{
 const key='n8n_executions:'+m;
 const row=prep.rows.find(r=>r.monitor_key===key)||{};
 const used=(Number(row.used_count)||0)+added;
 const out={monitor_key:key,used_count:used,limit_count:LIMIT,checkpoint,status:row.status||'',
  last_checked_at:prep.now,last_alerted_at:row.last_alerted_at||null,added,estimated:m===month?estimated:0,alert_message:''};
 if(m!==month)return {json:out};
 const elapsed=(now.getTime()-monthStart)/(monthEnd-monthStart);
 const projected=elapsed>0?Math.round(used/elapsed):used;
 const level=used>=LIMIT*0.9?'90':used>=LIMIT*0.7?'70':now.getUTCDate()>=7&&projected>=LIMIT?'pace':'';
 out.projected=projected;
 if(RANK[level]>RANK[out.status]){
  const pct=Math.round(used/LIMIT*100);
  out.alert_message=`<b>n8n executions: ${fmt(used)} of ${fmt(LIMIT)} used (${pct}%)</b>\n`+
   `On pace for about ${fmt(projected)} by the end of the month. The count resets on ${resetLabel} (UTC).\n`+
   (level==='pace'?'Nothing is blocked yet; check what is running more often than expected.':
    `At ${fmt(LIMIT)} n8n stops every schedule and Telegram command until the reset.`)+
   (estimated?`\n(${fmt(estimated)} of these are estimated: the sweep missed several hours.)`:'');
  out.status=level;out.last_alerted_at=prep.now;
 }
 return {json:out};
});
