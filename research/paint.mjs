// Offline diagnostic. Leave the two-device responsiveness question open.
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, appendFileSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import os from "node:os";
import { createRequire } from "node:module";
import { withYard } from "./paint-capture.mjs";
import { fixtures, layout } from "./paint-pixels.mjs";
import { score, summary } from "./paint-score.mjs";

const {values:args}=parseArgs({options:{
  file:{type:"string"},out:{type:"string"},label:{type:"string",default:"local"},
  channel:{type:"string",default:process.platform==="darwin"?"chrome":"chromium"},
  blocks:{type:"string",default:"2"},rounds:{type:"string",default:"1"},
  alternate:{type:"boolean",default:false},rooms:{type:"string",default:"60,120,200"},
}});
const view=layout(args.alternate);
const blocks=Number(args.blocks), rounds=Number(args.rounds), rooms=args.rooms.split(",").map(Number);
if(![blocks,rounds].every(n=>Number.isSafeInteger(n)&&n>0))throw Error("Expected positive blocks and rounds");
if(!rooms.every(n=>fixtures(view).some(f=>f.n===n)) || new Set(rooms).size!==rooms.length)
  throw Error("Expected a unique subset of rooms 60,120,200");
const file=args.file?pathToFileURL(resolve(args.file)):new URL("../Play.html",import.meta.url);
const started=new Date().toISOString();
const out=resolve(args.out??"output/paint-"+started.replaceAll(":","-"));
mkdirSync(dirname(out),{recursive:true});
mkdirSync(out); // A new run should never overwrite an earlier receipt.
const hash=f=>createHash("sha256").update(readFileSync(f)).digest("hex");
const sources=["paint.mjs","paint-capture.mjs","paint-pixels.mjs","paint-score.mjs","paint-clock.mjs","../demo/rooms.js"];
const rows=[],plan=[];
function add(n,kind,capture,block=0,round=0){
  const id=(plan.length+1).toString().padStart(4,"0")+"-"+n+"-"+kind+(capture?"-film":"-off");
  plan.push({id,n,kind,capture,block,round,paused:kind==="paused"});
}
for(const n of rooms) {
  add(n,"warmup",true);
  add(n,"paused",true);
  for(let b=1;b<=blocks;b++) {
    for(const capture of b%2 ? [false,true] : [true,false])
      for(let k=1;k<=rounds;k++)add(n,"measured",capture,b,k);
  }
}
const sourceHashes=Object.fromEntries(sources.map(f=>[f,hash(new URL(f,import.meta.url))]));
const receipt={
  schema:"rts-movement/paint-v4",started,label:args.label,config:{blocks,rounds,rooms,view},
  htmlSHA256:hash(file),sourceHashes,original:fileURLToPath(file).split("/").at(-1),
  runtime:process.versions.bun?"Bun "+process.versions.bun:"Node "+process.version,
  playwright:createRequire(import.meta.url)("playwright/package.json").version,
  os:os.type()+" "+os.release()+" "+os.arch(),cpu:os.cpus()[0]?.model,
  cores:os.cpus().length,priority:os.getPriority(),loadBefore:os.loadavg(),plan,
  scope:"Trusted CDP pointer edges to sampled compositor frame swaps in one headless Chromium instance. No hardware input or display timing. No parity or budget decision.",
  limits:"Unobserved swaps and short transients cannot be recovered from screencasts. Paused controls test false motion. Callback timing in the uncaptured arm measures observer cost only.",
  input:"preview from held movement, selection from left release, acknowledgement and motion from right release. Separate press time includes the actual deliberate hold.",
  observation:"First threshold-positive CDP frame at 1000 × (monotonicTimestamp − NavigationStart). Two adjacent wall readings per boundary are cross-checks only. Keep the first monotonic cutoff and require a bracket no wider than 0.5 ms within a 2 ms pair. Window from the last observed negative (or input, whichever came later). Compare wall vs document skew, CDP clock drift and callback cadence in raw data.",
};
const write=()=>writeFileSync(join(out,"receipt.json"),JSON.stringify(receipt,null,2)+"\n");
write();
try{
 await withYard({view,channel:args.channel,file:file.href}, async(device,sample)=>{
  receipt.device=device;
  write();
  console.log("Recording",plan.length,"trials for",args.label,device.browser,device.webgl);
  for(const trial of plan){
    const {id}=trial;
    const save=trial.paused || (trial.kind==="measured"&&trial.round===1&&trial.block===1);
    let row,data;
    try {
      data=await sample(trial);
      row=score(trial,device,data,save?out:null);
    } catch(error) {
      row={...trial,aborted:true,issues:[error.message],observed:data?.observed};
    }
    rows.push(row);
    appendFileSync(join(out,"observations.jsonl"),JSON.stringify(row)+"\n");
    console.log(id,row.issues.length?"FAIL "+row.issues.join(", "):"ok",JSON.stringify(
      row.visible?Object.values(row.visible).slice(0,4).map(r=>r?.ms):[]));
    if(row.aborted)break;
  }
 });
} catch(error) {
 receipt.aborted=error.message;
 console.error(error);
} finally {
 receipt.finished=new Date().toISOString();
 receipt.loadAfter=os.loadavg();
 receipt.attempted=rows.length;
 receipt.scored=rows.filter(r=>!r.issues.length).length;
 receipt.failed=rows.filter(r=>r.issues.length).map(r=>r.id);
 receipt.skipped=plan.slice(rows.length).map(t=>t.id);
 receipt.changed=receipt.htmlSHA256!==hash(file)||sources.some(f=>sourceHashes[f]!==hash(new URL(f,import.meta.url)));
 receipt.results=rooms.map(n=>summary(rows,n));
 write();
 console.log(receipt.scored+"/"+receipt.attempted,"scored.",receipt.skipped.length,"skipped.",out);
 if(receipt.failed.length||receipt.skipped.length||receipt.aborted||receipt.changed)process.exitCode=1;
}
