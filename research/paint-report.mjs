// Offline, aggregate-only audit of completed paint-v4 receipt directories.
// For v2/v3 provide --sources PATH to the matching frozen project root.
// bun research/paint-report.mjs FIRST SECOND > summary.json
// bun research/paint-report.mjs --smoke DIR [--file PATH]   # single-run audit only
// --diagnostic summarizes measured marker misses and wide clock brackets.
// The run remains failed and the CLI still exits 1.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pairedClock, matchesClock, width, clockLimit, stepLimit } from "./paint-clock.mjs";
import { createHash } from "node:crypto";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { dist, summary } from "./paint-score.mjs";
import { fixtures, layout, size, reader, border } from "./paint-pixels.mjs";

class Invalid extends Error {}
const check = (ok, what) => { if (!ok) throw new Invalid(what); };
const same = (a, b, what) => check(isDeepStrictEqual(a, b), what);
const finite = (...xs) => xs.every(Number.isFinite);
const round = x => Math.round(x*1000)/1000;
const gaps = xs => xs.slice(1).map((v,i)=>v-xs[i]);
const digest = f => createHash("sha256").update(readFileSync(f)).digest("hex");
const hashSources = (root,version) => Object.fromEntries([
  "paint.mjs","paint-capture.mjs","paint-pixels.mjs","paint-score.mjs",
  ...(version===4?["paint-clock.mjs"]:[]),"../demo/rooms.js"
].map(name=>[name,digest(join(root,"research",name))]));

function schedule({blocks,rounds,rooms}) {
  const plan=[];
  function add(n,kind,capture,block=0,round=0) {
    const id=String(plan.length+1).padStart(4,"0")+"-"+n+"-"+kind+(capture?"-film":"-off");
    plan.push({id,n,kind,capture,block,round,paused:kind==="paused"});
  }
  for (const n of rooms) {
    add(n,"warmup",true);
    add(n,"paused",true);
    for(let b=1;b<=blocks;b++)
      for(const on of b%2?[false,true]:[true,false])
        for(let k=1;k<=rounds;k++)add(n,"measured",on,b,k);
  }
  return plan;
}

const wideClock=r=>r.clock.pair ? !!r.clock.pair.issue :
  width(r.observed.start)>clockLimit || width(r.observed.end)>clockLimit;

function clockStats(rows) {
  const accepted=rows.filter(r=>!wideClock(r));
  const failures=rows.filter(wideClock);
  const edges=rows.flatMap(r=>[r.observed.start,r.observed.end]);
  const second=accepted.reduce((sum,r)=>sum+r.clock.pair.used[0]+r.clock.pair.used[1],0);
  const reasons={};
  for(const r of failures)reasons[r.clock.pair.issue]=(reasons[r.clock.pair.issue]??0)+1;
  return {trials:rows.length,rejected:failures.length,reasons,
    acceptedEdges:2*accepted.length,secondUsed:second,
    wideFirst:edges.filter(s=>width(s)>clockLimit).length,
    wideSecond:edges.filter(s=>width(s.second)>clockLimit).length,
    maxFirstMs:round(Math.max(...edges.map(width))),
    maxSecondMs:round(Math.max(...edges.map(s=>width(s.second)))),
    maxSpanMs:round(Math.max(...edges.map(s=>s.second.until-s.now))),
    bracketLimitMs:clockLimit,pairLimitMs:stepLimit};
}

function auditRow(r, device, nav, directory, view, scenarios, version) {
  const {observed:o,selected:s,work:w,clock:c,n,scenario,paused}=r;
  const {start,end,events,hud,raf}=o;
  const {goal}=scenario;
  const {from,to}=view;
  same(scenario,scenarios.find(f=>f.n===n),"Fixture");
  if(view.alternate)check(o.camera.length===border(view).length &&
    o.camera.every(v=>Number.isInteger(v)&&v>=0&&v<=90),"Camera border");
  else same(o.camera,version===2?undefined:null,"Unexpected camera change");
  check(o.hidden===false && Number.isInteger(o.ink) && o.ink>=0 &&
    s.label==="selected" && s.displayed===n &&
    s.ids.length===n && s.ids.every((id,i)=>id===i+1),"Roster or marker");
  const shift=o.mapCenter-s.mapCenter;
  check(finite(o.mapCenter,s.mapCenter) && (paused?Math.abs(shift)<=.01:shift>=.8),"Displacement");
  const stamps=[start,end];
  if(version<4){
    const skew=stamps.map(t=>t.wall-(device.origin+t.now));
    same(r.skew,skew,"Document offsets");
    check(!c.pair && stamps.every(t=>!("second" in t)) &&
      Math.abs(skew[0]-skew[1])<=2,"Legacy clock evidence");
  }
  check(finite(nav,c.before,c.after,c.cleanup,device.origin,device.loadStamp,device.loadEnd) &&
    nav>0 && device.origin>0 && device.loadEnd>0 && c.nav===nav && c.afterNav===nav && c.cleanupNav===nav &&
    c.loadErrorMs===(device.loadStamp-nav)*1000-device.loadEnd && Math.abs(c.loadErrorMs)<=.5 &&
    stamps.every(t=>t.origin===device.origin && finite(t.now,t.until,t.wall) &&
      t.now>0 && t.wall>0 && t.until>=t.now) &&
    c.before<=start.now+.2 && end.now<=c.after+.2 && c.after<=c.cleanup,"Clock anchors");
  const move="pointermove",down="pointerdown",up="pointerup";
  same(events.map(e=>[e.type,e.button,e.buttons,e.x,e.y]),[
    [move,-1,0,...from],[down,0,1,...from],[move,-1,1,...to],[up,0,0,...to],
    [move,-1,0,...goal],[down,2,2,...goal],[up,2,0,...goal]
  ],"Pointer sequence");
  const [,,preview,release,,press,order]=events;
  check(events.every(e=>e.trusted===true && e.id===order.id && finite(e.time,e.enter,e.exit,e.callback) &&
      e.time>0 && e.time<=e.enter+.2 && e.enter<=e.exit && e.exit<=e.callback+.2) &&
    gaps([start.now,...events.map(e=>e.time),end.now]).every(d=>d>=0) &&
    preview.time<release.time && release.time<press.time && press.time<order.time,"Pointer timing");
  const label=hud.find(e=>e.label==="selected" && e.n===n && e.time>=release.time);
  check(label && label.time<press.time &&
    hud.some(e=>e.label==="preview" && e.n===n && e.time>=preview.time && e.time<release.time),"HUD");
  const periods=gaps(raf);
  same(w.raf,dist(periods),"Callback cadence");
  check(periods.length && periods.every(d=>d>0) &&
    periods.filter(t=>t>1.5*w.raf.median).length===w.longRafGaps,"Callback gaps");
  const expected={};
  if(version===2)same(r.counters,undefined,"Unexpected v2 counters");
  else {
    const {before,after,cleanup}=r.counters;
    for(const [key,sample] of Object.entries(r.counters)){
      check(sample.NavigationStart===nav && sample.Timestamp>nav &&
        (sample.Timestamp-nav)*1000===c[key] && finite(sample.ScriptDuration,sample.TaskDuration) &&
        sample.TaskDuration>=0 && sample.ScriptDuration>=0,"CDP metrics");
    }
    expected.script=(after.ScriptDuration-before.ScriptDuration)*1000;
    expected.task=(after.TaskDuration-before.TaskDuration)*1000;
    expected.taskThroughStop=(cleanup.TaskDuration-before.TaskDuration)*1000;
    expected.heapBytesAfter=cleanup.JSHeapUsedSize;
  }
  Object.assign(expected,{
    hold:order.time-press.time,releaseToLabel:label.time-release.time,
    orderToCallback:order.callback-order.time,releaseQueue:release.enter-release.time,
    orderQueue:order.enter-order.time,releaseHandler:release.exit-release.enter,
    orderHandler:order.exit-order.enter,window:end.now-start.now});
  for(const [k,v] of Object.entries(expected))same(w[k],v,k);
  check(finite(w.task,w.script,w.taskThroughStop,w.heapBytesAfter) && w.heapBytesAfter>0 &&
    w.task>=0 && w.script>=0 && w.script<=w.task+.2 && w.task<=w.taskThroughStop &&
    w.task<=c.after-c.before+1 && w.taskThroughStop<=c.cleanup-c.before+1,"Renderer counters");
  if(!r.capture) {
    check(!r.raw && !r.visible && !r.witnesses && !r.evidence,"Control has capture data");
    return;
  }
  const {raw}=r, witnesses={},visible={},save=paused||(r.block===1&&r.round===1);
  check(raw.length && gaps(raw.map(f=>f.at)).every(d=>d>=0),"Frame order");
  let base=null,last=-Infinity,reordered=0;
  for(const [index,f] of [...raw].sort((a,b)=>a.index-b.index).entries()){
    check(f.index===index,"Frame ID");
    if(f.at<last)reordered++;
    last=Math.max(last,f.at);
  }
  same(r.outOfOrder,reordered,"Frame arrival order");
  for(const f of raw){
    check(finite(f.timestamp,f.monotonic,f.deliveryMs,f.at,f.wallSkew) &&
      f.at===(f.monotonic-nav)*1000 && f.at>=0 && f.at<=c.cleanup &&
      f.wallSkew===f.timestamp*1000-device.origin-f.at &&
      (version===4 ? c.pair.issue || matchesClock(c.pair,f.wallSkew) :
        stamps.every(t=>f.wallSkew>=t.wall-device.origin-t.until-.5 &&
          f.wallSkew<=t.wall-device.origin-t.now+1.5)),"Frame clocks");
    check([f.gold,f.mint,f.blue,f.moved].every(i=>Number.isInteger(i)&&i>=0) &&
      [f.ids.idle,f.ids.preview,f.ids.confirmed].every(i=>Number.isInteger(i)&&i>=0&&i<=n) &&
      finite(f.area) && f.area>=0 && (f.area?Number.isFinite(f.x):f.x===null),"Pixel counts");
    same(f.preview,f.gold>=2*n && f.ids.preview===n,"Preview detector");
    same(f.confirmed,f.mint>=2*n && f.ids.confirmed===n && f.area>3*n,"Selection detector");
    same(f.dx,base&&f.area?f.x-base.x:null,"Centroid");
    same(f.acknowledged,!!base&&f.blue>=12,"Order detector");
    same(f.motion,!!base&&f.area>3*n&&f.dx>=.08&&f.moved>=n,"Motion detector");
    if(f.at<order.time){
      check(!f.motion&&!f.acknowledged,"Early order");
      if(f.confirmed)base=f;
    }
  }
  const offsets=raw.map(f=>f.wallSkew),drift=Math.max(...offsets)-Math.min(...offsets);
  check(r.clockDriftMs===drift && drift<=2,"Clock drift");
  const post=raw.filter(f=>f.at>order.time&&f.at<end.now);
  check(post.length && post.length===r.orderFrames && (!paused||post.at(-1).at-order.time>=130),"Order window");
  same(r.orderGaps,dist(gaps(post.map(f=>f.at))),"Swap gaps");
  same(r.deliveryMs,dist(raw.map(f=>f.deliveryMs)),"Delivery");
  witnesses.idle=raw.find(f=>f.at<preview.time && f.ids.idle===n)?.index;
  check(witnesses.idle!==undefined,"Neutral frame");
  for(const [name,key,event,limit] of [
    ["preview","preview",preview,release.time],["selection","confirmed",release,press.time],
    ["acknowledgement","acknowledged",order,end.now],["motion","motion",order,end.now]
  ]){
    const hit=raw.find(f=>f.at>=event.time && f.at<limit && f[key]);
    if(paused && key==="motion"){check(!hit,"Paused motion");continue}
    check(hit,"Missing "+name);
    const prior=raw.findLast(f=>f.at<hit.at&&!f[key]);
    const lower=Math.max(0,(prior?.at??event.time)-event.time),upper=hit.at-event.time;
    witnesses[name]=hit.index;
    visible[name]={index:hit.index,ms:round(upper),lastNegativeMs:round(lower),
      sampleWindowMs:round(upper-lower),...(prior&&{previousIndex:prior.index})};
  }
  visible.pressToAcknowledgementMs=round(visible.acknowledgement.ms+w.hold);
  same(r.visible,visible,"Sample windows");
  same(r.witnesses,witnesses,"First positive frames");
  const evidence={};
  if(save)for(const i of Object.values(witnesses))evidence[i]=r.id+"-"+i+".png";
  same(r.evidence,evidence,"Evidence index");
  // Only absolute counts can be re-read. The last confirmed reference
  // image used by the order detectors is not necessarily retained.
  if(save){
    const read=reader(scenario,device.map);
    for(const f of raw)if(evidence[f.index]){
      const image=read(readFileSync(join(directory,evidence[f.index])),f.at<order.time);
      for(const key of ["gold","mint","area","x","ids"])same(f[key],image[key],"Evidence pixels");
    }
  }
}

const spread = values => {
  const d=dist(values);
  check(d.n && d.n===values.length,"Incomplete distribution");
  return [d.mean,d.median,d.p95,d.max];
};
function byRoom(rows,n) {
  const measured=rows.filter(r=>r.n===n&&r.kind==="measured");
  // Trials alternate whole arms. Pair by scheduled block/round before
  // excluding any failed pair, preserving alignment after a miss.
  const on=measured.filter(r=>r.capture),controls=measured.filter(r=>!r.capture);
  const pairs=on.map((a,i)=>[a,controls[i]]).filter(([a,b])=>!a.issues.length&&!b.issues.length);
  const clockFailures=measured.filter(wideClock);
  const worst=xs=>round(Math.max(...xs));
  const coverage={units:n,attemptedPairs:on.length,pairs:pairs.length,excludedPairs:on.length-pairs.length,
    scoredCaptures:on.filter(r=>!r.issues.length).length,
    scoredControls:controls.filter(r=>!r.issues.length).length,
    ...(clockFailures.length && {clockBracketFailures:{n:clockFailures.length,
      captured:clockFailures.filter(r=>r.capture).length,limitMs:clockLimit,
      maxStartMs:worst(clockFailures.map(r=>width(r.observed.start))),
      maxEndMs:worst(clockFailures.map(r=>width(r.observed.end)))}})};
  if(!pairs.length)return coverage;
  const films=pairs.map(([a])=>a);
  const phases=r=>({
    setup:r.observed.start.now-r.clock.before,
    gesture:r.work.window,
    tail:r.clock.cleanup-r.observed.end.now,
    elapsed:r.clock.cleanup-r.clock.before,
    rendererTask:r.work.taskThroughStop,
    rendererAfterSample:r.work.taskThroughStop-r.work.task,
    script:r.work.script,
    releaseToLabel:r.work.releaseToLabel,
    orderToCallback:r.work.orderToCallback,
  });
  const film=films.map(phases),off=pairs.map(([,b])=>phases(b)),paired={};
  for(const k of Object.keys(film[0])){
    const deltas=film.map((p,i)=>p[k]-off[i][k]);
    paired[k]={on:spread(film.map(p=>p[k])),off:spread(off.map(p=>p[k])),delta:spread(deltas)};
  }
  // Include scoring, PNG writes and room reset. Drop the unmatched interval
  // at the room boundary, as there is no like-for-like successor for it.
  // A successor's CDP before counter precedes its document stamp and is
  // validated separately. Never join across a discarded trial.
  const next=new Map();
  for(let i=0;i+1<measured.length;i++){
    const r=measured[i];
    if(!wideClock(r))next.set(r,measured[i+1].clock.before-r.clock.before);
  }
  const cycles=pairs.filter(([a,b])=>next.has(a)&&next.has(b));
  if(cycles.length)paired.startToNext={pairs:cycles.length,on:spread(cycles.map(([a])=>next.get(a))),
    off:spread(cycles.map(([,b])=>next.get(b))),delta:spread(cycles.map(([a,b])=>next.get(a)-next.get(b)))};
  const timed={};
  for(const k of ["preview","selection","acknowledgement","motion"])
    timed[k]={swap:spread(films.map(r=>r.visible[k].ms)),
      window:spread(films.map(r=>r.visible[k].sampleWindowMs))};
  // Show stalls even when a late final read missed the transient marker.
  const stable=measured.filter(r=>!wideClock(r));
  const captures=stable.filter(r=>r.capture);
  const worstIncludingFlags={
    releaseToEnd:worst(stable.map(r=>r.observed.end.now-r.observed.events.at(-1).time)),
    setup:worst(stable.map(r=>phases(r).setup)),
    gesture:worst(stable.map(r=>phases(r).gesture)),
    tail:worst(stable.map(r=>phases(r).tail)),
    elapsed:worst(stable.map(r=>phases(r).elapsed)),
    rendererTask:worst(stable.map(r=>phases(r).rendererTask)),
    startToNext:worst([...next.values()]),
    callbackGap:worst(stable.flatMap(r=>gaps(r.observed.raf))),
    swapGap:worst(captures.flatMap(r=>gaps(r.raw.map(f=>f.at)))),
    delivery:worst(captures.flatMap(r=>r.raw.map(f=>f.deliveryMs))),
  };
  const failed=stable.filter(r=>r.observed.ink<12);
  const failedFilms=failed.filter(r=>r.capture);
  return {...coverage,
    worstIncludingFlags,
    longIntervalsIncludingFlags:{
      measured:stable.length,
      releaseToEndAtLeast600ms:stable.filter(r=>r.observed.end.now-r.observed.events.at(-1).time>=600).length,
      tailAtLeast300ms:stable.filter(r=>phases(r).tail>=300).length,
    },
    ...(failed.length && {terminalMarkerMisses:{n:failed.length,captured:failedFilms.length,
      ...(failedFilms.length && {ack:spread(failedFilms.map(r=>r.visible.acknowledgement.ms)),
        motion:spread(failedFilms.map(r=>r.visible.motion.ms))}),
      releaseToEnd:spread(failed.map(r=>r.observed.end.now-r.observed.events.at(-1).time)),
      elapsed:spread(failed.map(r=>phases(r).elapsed)),rendererTask:spread(failed.map(r=>phases(r).rendererTask))}}),
    timed,paired,
    rightPressToAck:spread(films.map(r=>r.visible.pressToAcknowledgementMs)),
    deliberateHold:spread(films.map(r=>r.work.hold)),
    delivery:spread(films.flatMap(r=>r.raw.map(f=>f.deliveryMs))),
    outOfOrder:films.reduce((sum,r)=>sum+r.outOfOrder,0)};
}

function verify(directory,smoke,diagnostic,hashes,version) {
  const read=name=>readFileSync(join(directory,name),"utf8");
  const r=JSON.parse(read("receipt.json"));
  check(r.schema==="rts-movement/paint-v"+version && r.changed===false && !r.aborted,"Mixed, incomplete or changed run");
  same(r.htmlSHA256,hashes.htmlSHA256,"HTML hash");
  same(r.sourceHashes,hashes.sourceHashes,"Probe hashes");
  const {config,device:d}=r;
  const {blocks,rounds,rooms}=config;
  const view=version===2?layout(false):config.view;
  check(typeof view.alternate==="boolean","Layout");
  const scenarios=fixtures(view).map(s=>version===2?{n:s.n,goal:s.goal}:s);
  check([blocks,rounds].every(n=>Number.isSafeInteger(n)&&n>0) &&
    rooms.length && rooms.every(n=>scenarios.some(f=>n===f.n)) && rooms.length===new Set(rooms).size &&
    rooms.length*(2+2*blocks*rounds)===r.plan.length,"Plan size");
  const geometry=version===2?{from:view.from,to:view.to}:{view:layout(view.alternate)};
  same(config,{blocks,rounds,rooms,...geometry},"Input geometry");
  if(!smoke)same([blocks,rounds,rooms],[10,10,scenarios.map(f=>f.n)],"Full two-device protocol");
  check(/^Apple M\d+( (Pro|Max|Ultra))?$/.test(r.cpu) && d.channel==="chrome" &&
    d.width===size.width && d.height===size.height && d.reduced && d.stage.y===66 &&
    d.dpr===1 && /ANGLE Metal Renderer/.test(d.webgl) && Number.isInteger(r.priority) &&
    [r.runtime,d.browser,r.playwright].every(x=>typeof x==="string"&&x.length) &&
    [d.map.x,d.map.y,d.map.w,d.map.h].every(Number.isFinite),"Device or viewport");
  const plan=schedule(config);
  same(r.plan,plan,"Trial plan");
  const rows=read("observations.jsonl").trimEnd().split("\n").map(x=>JSON.parse(x));
  same(rows.length,plan.length,"Incomplete run");
  let last=0;
  for(const [i,row] of rows.entries()){
    const step=plan[i];
    try {
      for(const k of Object.keys(step))same(row[k],step[k],"Schedule");
      // Reproduce the scorer's failures from the observations, in order.
      // A wide bracket does not excuse a second fault in the clocks or counters.
      const issues=[];
      if(row.observed.ink<12)issues.push("No destination marker at the end of the sample");
      if(version===4){
        const pair=pairedClock(row.observed,d.origin,row.clock.after);
        same(row.clock.pair,pair,"Clock pair");
        check(pair.issue!=="Invalid document clock reading","Missing or malformed clock pair");
        if(pair.issue)issues.push(pair.issue);
      }else if(wideClock(row))issues.push("Navigation and document clocks disagree");
      same(row.issues,issues,"Issue list");
      check(!issues.length || diagnostic&&row.kind==="measured","Flagged sample");
      check(!row.aborted && row.clock.before>=last,"Trial order");
      auditRow(row,d,rows[0].clock.nav,directory,view,scenarios,version);
      last=row.clock.cleanup;
    } catch(error) { throw new Invalid(step.id+" "+(error instanceof Invalid?error.message:"Malformed observation or missing evidence")); }
  }
  const failed=rows.filter(t=>t.issues.length).map(t=>t.id);
  same([r.attempted,r.scored,r.failed,r.skipped],[rows.length,rows.length-failed.length,failed,[]],"Run totals");
  same(r.results,rooms.map(n=>summary(rows,n)),"Receipt totals");
  const runSeconds=(Date.parse(r.finished)-Date.parse(r.started))/1000;
  check(runSeconds>0 && runSeconds*1000+100>=last-rows[0].clock.before,"Run duration");
  const captured=rows.filter(x=>x.capture&&!wideClock(x)),swaps=captured.flatMap(x=>x.raw);
  const protocol=[view,r.priority,r.playwright,d.browser,d.stage,d.map];
  return {protocol,runtime:r.runtime,result:{model:r.cpu,runSeconds,trials:rows.length,scored:rows.length-failed.length,flagged:failed.length,
    warmups:rooms.length,pausedControls:rooms.length,
    clocks:{...(version===4&&{brackets:clockStats(rows)}),frames:swaps.length,loadError:round(rows[0].clock.loadErrorMs),
      maxFrameDrift:round(Math.max(...captured.map(x=>x.clockDriftMs))),
      wallOffset:spread(swaps.map(f=>f.wallSkew))},
    rooms:rooms.map(n=>byRoom(rows,n))}};
}

export function paintReport(directories,{smoke=false,diagnostic=false,file,sources}={}) {
  check(directories.length===(smoke?1:2),"Supply two completed runs or one --smoke run");
  const {schema}=JSON.parse(readFileSync(join(directories[0],"receipt.json"),"utf8"));
  const version=["rts-movement/paint-v2","rts-movement/paint-v3","rts-movement/paint-v4"].indexOf(schema)+2;
  check(version>=2 && (version===4||sources),"Unknown schema or missing --sources for historical run");
  const root=sources??fileURLToPath(new URL("../",import.meta.url));
  const hashes={htmlSHA256:digest(file??join(root,"Play.html")),sourceHashes:hashSources(root,version)};
  same(hashes.sourceHashes["../demo/rooms.js"],digest(new URL("../demo/rooms.js",import.meta.url)),"Room definitions");
  const runs=directories.map(dir=>verify(dir,smoke,diagnostic,hashes,version));
  const devices=runs.map(run=>run.result);
  if(!smoke){
    check(devices[0].model!==devices[1].model,"Duplicate device model");
    same(runs[0].protocol,runs[1].protocol,"Layout, priority, Playwright, Chrome build or geometry differ");
  }
  const flagged=devices.some(d=>d.flagged);
  return {schema:"rts-movement/paint-report-v"+version,smoke,flagged,view:runs[0].protocol[0],...hashes,
    ...(!smoke && {matchingRuntime:runs[0].runtime===runs[1].runtime}),
    units:"Milliseconds unless marked. Arrays give mean, median, nearest-rank p95 and maximum. Delta is capture on minus off for matched block and round. Timings and costs use complete pairs only. Exclude both arms of flagged pairs.",
    scope:"Automated pointer event to first threshold-positive sampled Chrome swap. No hardware input, display response, final arrival, physical refresh loss or build comparison.",
    worst:"Long interval counts use 2x and 1x the deliberate 300ms post-order wait as diagnostic thresholds. Maxima and long intervals include measured trials with valid clocks, including marker misses. Callback and sampled swap gaps are within trial only. Start to next excludes room boundaries.",
    cost:"Elapsed spans pre-capture metrics to post-stop cleanup. Setup, gesture and tail partition elapsed. Start to next includes host scoring and reset within room. Renderer task includes cleanup. Script is a subset through sample end. Whole-process CPU and GPU costs are unknown.",
    limits:"Power mode, background load and physical device separation require independent verification. Uncaptured trials measure observer effects on callbacks and work only. Only selected PNGs survive, so missing swaps and full reference-image changes cannot be audited.",
    devices};
}

if(import.meta.main){
  try{
    const {values,positionals}=parseArgs({args:process.argv.slice(2),allowPositionals:true,
      options:{smoke:{type:"boolean"},diagnostic:{type:"boolean"},file:{type:"string"},sources:{type:"string"}}});
    const report=paintReport(positionals,values);
    console.log(JSON.stringify(report));
    if(report.flagged)process.exitCode=1;
  }catch(error){
    console.error("Invalid paint evidence:",error instanceof Invalid?error.message:"Cannot read inputs");
    process.exitCode=1;
  }
}
