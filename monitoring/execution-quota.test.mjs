// svc.health_sweep `Prepare Usage Query` and `Count Executions`: the monthly n8n Cloud execution count and its alerts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const dir=new URL('../source/svc-health-sweep/',import.meta.url);
const read=suffix=>readFileSync(new URL(readdirSync(dir).find(f=>f.endsWith(suffix)),dir),'utf8');
const prepareCode=read('-prepare-usage-query.js'),countCode=read('-count-executions.js');

function prepare(rows,now){
 const $input={all:()=>rows.map(json=>({json}))};
 return new Function('$input','$now',prepareCode)($input,{toJSDate:()=>new Date(now)})[0].json;
}
function count(prep,executions,{nextCursor=null,total}={}){
 const text=JSON.stringify({data:executions,count:total??executions.length,estimated:false,nextCursor});
 const body='event: message\ndata: '+JSON.stringify({jsonrpc:'2.0',id:1,result:{content:[{type:'text',text}]}})+'\n';
 const $=()=>({first:()=>({json:prep})});
 const $input={first:()=>({json:{data:body}})};
 return new Function('$','$input',countCode)($,$input).map(i=>i.json);
}
let nextId=1000;
const run=(startedAt,mode='trigger')=>({id:String(nextId++),workflowId:'w',status:'success',mode,startedAt});
const key='n8n_executions:2026-12';

test('with no history, counts from the start of the UTC month',()=>{
 const p=prepare([{monitor_key:'openrouter',threshold_usd:5}],'2026-12-01T12:05:00Z');
 assert.equal(p.started_after,'2026-12-01T00:00:00.000Z');
 assert.equal(p.checkpoint_id,0);
});

test('counts top-level runs only and moves the checkpoint',()=>{
 const p=prepare([],'2026-12-01T12:05:00Z');
 const list=[run('2026-12-01T12:05:00Z','integrated'),run('2026-12-01T12:00:00Z','webhook'),run('2026-12-01T11:05:00Z','trigger'),run('2026-12-01T10:00:00Z','manual')];
 const [r]=count(p,list);
 assert.equal(r.monitor_key,key);assert.equal(r.used_count,2);assert.equal(r.limit_count,2500);
 assert.equal(r.checkpoint,String(Math.max(...list.map(e=>Number(e.id)))));
 assert.equal(r.alert_message,'');
});

test('runs already counted are not counted again',()=>{
 const old=run('2026-12-01T11:58:00Z');
 const rows=[{monitor_key:key,used_count:10,checkpoint:old.id,status:'',last_checked_at:'2026-12-01T12:05:00Z'}];
 const p=prepare(rows,'2026-12-01T13:05:00Z');
 assert.equal(p.started_after,'2026-12-01T11:50:00.000Z','looks back 15 minutes');
 const [r]=count(p,[run('2026-12-01T13:05:00Z'),old]);
 assert.equal(r.used_count,11);
});

test('alerts once at 70% and again at 90%',()=>{
 const rows=[{monitor_key:key,used_count:1749,checkpoint:'1',status:'',last_checked_at:'2026-12-20T00:05:00Z'}];
 let [r]=count(prepare(rows,'2026-12-20T01:05:00Z'),[run('2026-12-20T01:05:00Z')]);
 assert.equal(r.status,'70');assert.match(r.alert_message,/1,750 of 2,500 used \(70%\)/);assert.match(r.alert_message,/1 January/);
 [r]=count(prepare([{...rows[0],used_count:1800,status:'70'}],'2026-12-20T02:05:00Z'),[run('2026-12-20T02:05:00Z')]);
 assert.equal(r.alert_message,'','no repeat at the same level');
 [r]=count(prepare([{...rows[0],used_count:2249,status:'70'}],'2026-12-25T02:05:00Z'),[run('2026-12-25T02:05:00Z')]);
 assert.equal(r.status,'90');assert.match(r.alert_message,/stops every schedule/);
});

test('warns when on pace to run out, but not in the first week',()=>{
 const rows=[{monitor_key:key,used_count:400,checkpoint:'1',status:'',last_checked_at:'2026-12-05T00:00:00Z'}];
 assert.equal(count(prepare(rows,'2026-12-05T00:05:00Z'),[])[0].alert_message,'','day 5 is too early to judge');
 const [r]=count(prepare([{...rows[0],used_count:700}],'2026-12-08T00:05:00Z'),[]);
 assert.equal(r.status,'pace');assert.match(r.alert_message,/On pace for about/);
});

test('a new month starts a new row and finishes the old one',()=>{
 const rows=[{monitor_key:key,used_count:900,checkpoint:'1',status:'',last_checked_at:'2026-12-31T23:05:00Z'}];
 const out=count(prepare(rows,'2027-01-01T00:05:00Z'),[run('2027-01-01T00:05:00Z'),run('2026-12-31T23:30:00Z','webhook')]);
 assert.deepEqual(out.map(r=>[r.monitor_key,r.used_count]).sort(),[['n8n_executions:2026-12',901],['n8n_executions:2027-01',1]]);
});

test('a full page after missed sweeps estimates the older runs',()=>{
 const rows=[{monitor_key:key,used_count:100,checkpoint:'1',status:'',last_checked_at:'2026-12-10T00:00:00Z'}];
 const list=[run('2026-12-10T20:00:00Z'),run('2026-12-10T19:00:00Z','integrated')];
 const [r]=count(prepare(rows,'2026-12-10T20:05:00Z'),list,{nextCursor:'x',total:12});
 assert.equal(r.estimated,5);assert.equal(r.used_count,106);
});
