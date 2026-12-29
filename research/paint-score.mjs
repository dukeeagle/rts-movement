import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { reader, layout, border } from "./paint-pixels.mjs";

const round=x=>Math.round(x*1000)/1000;
const intervals=times=>times.slice(1).map((t,i)=>t-times[i]);
export function dist(ns){
  const a=ns.filter(Number.isFinite).sort((a,b)=>a-b);
  const pick=p=>round(a[Math.ceil(a.length*p)-1]);
  const i=Math.floor(a.length/2);
  return a.length ? {n:a.length,mean:round(a.reduce((n,v)=>n+v,0)/a.length),
    median:round((a[i]+a[a.length-i-1])/2),p95:pick(.95),max:pick(1)} : {n:0};
}

export function score(trial,device,data,save){
  const {scenario,frames,observed,selected,before,after,cleanup,problems}=data;
  const {n,goal}=scenario, {to}=layout(scenario.alternate);
  const issues=[...problems];
  const {events,hud,raf,start,end}=observed;
  const press=events.find(e=>e.type==="pointerdown" && e.button===2);
  const preview=events.find(e=>e.type==="pointermove" && e.buttons===1);
  const release=button=>events.find(e=>e.type==="pointerup" && e.button===button);
  const confirm=release(0),order=release(2);
  if (!preview||!confirm||!press||!order||!events.every(e=>e.trusted && e.time>0))
    return {...trial,observed,issues:[...issues,"Incomplete or untrusted pointer sequence"]};
  if (!events.every(e=>e.id===confirm.id) || !(preview.time<confirm.time&&confirm.time<press.time&&press.time<order.time))
    issues.push("Pointer identity or event sequence changed");
  for (const [e,[x,y]] of [[preview,to],[confirm,to],[press,goal],[order,goal]])
    if(e.x!==x || e.y!==y)issues.push("Unexpected event coordinates");
  if (scenario.alternate && (observed.camera.length!==border(layout(true)).length ||
      observed.camera.some(v=>!Number.isInteger(v)||v<0||v>90)))
    issues.push("Camera border mismatch");
  if (observed.hidden)issues.push("Hidden document");
  if (selected.label!=="selected" || selected.displayed!==n || selected.ids.length!==n ||
      selected.ids.some((id,i)=>id!==i+1))issues.push("Wrong confirmed roster");
  if (observed.ink<12) issues.push("No destination marker at the end of the sample");
  if (!Number.isFinite(observed.mapCenter) || !Number.isFinite(selected.mapCenter) ||
      (trial.paused ? Math.abs(observed.mapCenter-selected.mapCenter)>0.01 :
        observed.mapCenter-selected.mapCenter<0.8)) issues.push("Unexpected terminal map displacement");
  const skew=[start,end].map(t=>t.wall-(device.origin+t.now));
  // The page and CDP independently date the end of the same load. Reject
  // a wrong navigation, missing timebase or observation outside its bounds.
  const nav=before.NavigationStart, elapsed=t=>(t-nav)*1000;
  const clock={nav,afterNav:after.NavigationStart,cleanupNav:cleanup.NavigationStart,loadErrorMs:elapsed(device.loadStamp)-device.loadEnd,
    before:elapsed(before.Timestamp),after:elapsed(after.Timestamp),cleanup:elapsed(cleanup.Timestamp)};
  if(![nav,device.loadStamp,device.loadEnd,device.origin,start.now,end.now,start.wall,end.wall,
      before.Timestamp,after.Timestamp,cleanup.Timestamp].every(x=>Number.isFinite(x)&&x>0) ||
      [start,end].some(s=>s.origin!==device.origin || !Number.isFinite(s.until) ||
        s.until<s.now || s.until-s.now>0.5) ||
      nav!==after.NavigationStart || nav!==cleanup.NavigationStart || Math.abs(clock.loadErrorMs)>0.5 ||
      clock.before>start.now+0.2 || start.now>=end.now || end.now>clock.after+0.2 || clock.after>clock.cleanup)
    issues.push("Navigation and document clocks disagree");
  if(!skew.every(Number.isFinite)||Math.abs(skew[0]-skew[1])>2)
    issues.push("Wall clock stepped during observation");
  const confirmed=hud.find(e=>e.label==="selected" && e.n===n && e.time>=confirm.time);
  if(!confirmed || !hud.some(e=>e.label==="preview"&&e.n===n&&e.time>=preview.time&&e.time<confirm.time))
    issues.push("Missing full HUD update");
  const periods=intervals(raf), cadence=dist(periods).median;
  if(!cadence)issues.push("Missing animation callbacks");
  const work={
    hold:order.time-press.time,
    releaseToLabel:confirmed?.time-confirm.time,
    orderToCallback:order.callback-order.time,
    releaseQueue:confirm.enter-confirm.time,
    orderQueue:order.enter-order.time,
    releaseHandler:confirm.exit-confirm.enter,
    orderHandler:order.exit-order.enter,
    script:(after.ScriptDuration-before.ScriptDuration)*1000,
    task:(after.TaskDuration-before.TaskDuration)*1000,
    window:end.now-start.now,
    heapBytesAfter:cleanup.JSHeapUsedSize,
    taskThroughStop:(cleanup.TaskDuration-before.TaskDuration)*1000,
    raf:dist(periods),longRafGaps:periods.filter(t=>t>1.5*cadence).length,
  };
  const counters={before,after,cleanup};
  const result={...trial,scenario,observed,selected,skew,clock,work,counters,issues};
  if(!trial.capture)return result;

  const pixels=reader(scenario,device.map);
  let last=-Infinity, outOfOrder=0;
  const samples=frames.map(({metadata:m,received,data},index)=>{
    if(![m.timestamp,m.monotonicTimestamp].every(t=>Number.isFinite(t)&&t>0))
      throw Error("Missing paired frame timestamps");
    const at=elapsed(m.monotonicTimestamp);
    if(!(at>=0 && at<=clock.cleanup))throw Error("Swap outside navigation");
    const wallSkew=m.timestamp*1000-device.origin-at;
    if(at<last)outOfOrder++;
    last=Math.max(last,at);
    return {index,at,timestamp:m.timestamp,wallSkew,deliveryMs:received-m.timestamp*1000,monotonic:m.monotonicTimestamp,data};
  }).sort((a,b)=>a.at-b.at);
  const raw=[],witnesses={};
  for(const {data,...sample} of samples){
    const evidence=pixels(Buffer.from(data,"base64"),sample.at<order.time);
    raw.push({...sample,...evidence});
  }
  const zero=raw.find(f=>f.at<preview.time && f.ids.idle===n);
  if(!zero)issues.push("No neutral pre-gesture frame");
  else witnesses.idle=zero.index;
  const checkpoint=(name,event,key,limit,expected=true)=>{
    const hit=raw.find(f=>f.at>=event.time && f.at<limit && f[key]);
    if (!expected){
      if(hit)issues.push("Motion detector fired on a paused order");
      return;
    }
    if(!hit){issues.push("No visible "+name+" in observation window");return}
    const prior=raw.findLast(f=>f.at<hit.at&&!f[key]);
    witnesses[name]=hit.index;
    // These bounds apply to samples. A transient between captures cannot
    // be reconstructed. A static surface may not generate a frame at all.
    const lower=Math.max(0,(prior?.at??event.time)-event.time);
    const upper=hit.at-event.time;
    return {index:hit.index,ms:round(upper),lastNegativeMs:round(lower),
      sampleWindowMs:round(upper-lower),previousIndex:prior?.index};
  };
  const visible={
    preview:checkpoint("preview",preview,"preview",confirm.time),
    selection:checkpoint("selection",confirm,"confirmed",press.time),
    acknowledgement:checkpoint("acknowledgement",order,"acknowledged",end.now),
    motion:checkpoint("motion",order,"motion",end.now,!trial.paused)
  };
  const post=raw.filter(f=>f.at>order.time && f.at<end.now);
  if(!post.length)issues.push("No order frames in observation window");
  if(trial.paused && (!post.length || post.at(-1).at-order.time<130))
    issues.push("Incomplete paused control");
  if(visible.acknowledgement)visible.pressToAcknowledgementMs=round(visible.acknowledgement.ms+work.hold);
  if(raw.some(f=>f.at<order.time && (f.motion||f.acknowledged)))issues.push("Early motion or acknowledgement");
  // Do not subtract the monotonic stamp from its own projection. Compare
  // the independent wall residual on every swap with both document samples.
  // Date.now() truncates to milliseconds. Bracket that read with the two
  // performance samples and allow 0.5 ms for precision and short-term drift.
  const drift=raw.map(f=>f.wallSkew);
  if(drift.some(v=>!Number.isFinite(v)||[start,end].some(s=>
      v<s.wall-device.origin-s.until-0.5 || v>s.wall-device.origin-s.now+1.5)))
    issues.push("Frame and document wall offsets disagree");
  const clockDriftMs=drift.length?Math.max(...drift)-Math.min(...drift):null;
  if(clockDriftMs>2)issues.push("Unstable compositor clock offset");
  const evidence={};
  if(save)for(const index of new Set(Object.values(witnesses))){
    const name=trial.id+"-"+index+".png";
    writeFileSync(join(save,name),Buffer.from(frames[index].data,"base64"));
    evidence[index]=name;
  }
  const orderFrames=post.map(f=>f.at);
  return {...result,visible,raw,witnesses,evidence,outOfOrder,clockDriftMs,
    orderFrames:orderFrames.length,orderGaps:dist(intervals(orderFrames)),
    deliveryMs:dist(raw.map(f=>f.deliveryMs))};
}

export function summary(trials,n){
  const attempts=trials.filter(a=>a.n===n);
  const measured=attempts.filter(a=>a.kind==="measured");
  const arm=capture=>{
    const rows=measured.filter(a=>a.capture===capture), scored=rows.filter(a=>!a.issues.length);
    const work={};
    for(const key of ["releaseToLabel","orderToCallback","releaseHandler","orderHandler","releaseQueue","orderQueue","hold","script","task","taskThroughStop","window","longRafGaps","heapBytesAfter"])
      work[key]=dist(scored.map(r=>r.work[key]));
    return {attempted:rows.length,scored:scored.length,work,
      rafPeriodMs:dist(scored.flatMap(r=>intervals(r.observed.raf)))};
  };
  const films=measured.filter(a=>a.capture&&!a.issues.length);
  const timing={};
  for (const key of ["preview","selection","acknowledgement","motion"]) {
    timing[key]={swapMs:dist(films.map(a=>a.visible[key].ms)),
      sampleWindowMs:dist(films.map(a=>a.visible[key].sampleWindowMs))};
  }
  const paired=films.flatMap(a=>{
    const b=measured.find(b=>!b.capture&&b.block===a.block&&b.round===a.round&&!b.issues.length);
    return b?[{a,b}]:[];
  });
  const delta={};
  for(const key of ["releaseToLabel","orderToCallback","task","taskThroughStop","script","longRafGaps"])
    delta[key]=dist(paired.map(({a,b})=>a.work[key]-b.work[key]));
  return {n, allAttempts:attempts.length, failed:attempts.filter(t=>t.issues.length).map(t=>t.id),
    pausedControls:attempts.filter(a=>a.paused&&!a.issues.length).length,
    timedWithCapture:arm(true), pairedWithoutCapture:arm(false),
    timing,pressToAcknowledgementMs:dist(films.map(a=>a.visible.pressToAcknowledgementMs)),
    captureMinusNoCapture:delta,
    frameDeliveryMs:dist(films.flatMap(a=>a.raw.map(f=>f.deliveryMs))),
    reorderedFrames:films.reduce((n,a)=>n+a.outOfOrder,0),
    observedOrderGapsMs:dist(films.flatMap(a=>intervals(a.raw.filter(f=>f.at>=a.observed.events.at(-1).time).map(f=>f.at))))};
}
