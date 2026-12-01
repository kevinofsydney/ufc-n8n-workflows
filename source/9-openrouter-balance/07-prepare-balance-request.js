// A run from the router is an explicit request. The schedule, or svc.health_sweep passing scheduled: true,
// is a scheduled check.
let request={};let scheduled=true;try {request=$('When Called').first().json||{};scheduled=request.scheduled===true;}catch{}
if(scheduled)request={};
const state=$input.all().map(item=>item.json).find(row=>row.monitor_key==='openrouter')||{};
return [{json:{...request,is_scheduled:scheduled,monitor_state:state,threshold_usd:Number(state.threshold_usd??5)}}];
