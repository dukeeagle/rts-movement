import assert from "node:assert/strict";
import { chromium } from "playwright";
import { spawn } from "../demo/rooms.js";
import { size, fixtures, center, border } from "./paint-pixels.mjs";

const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
const ready = async (page, n) => {
  await page.waitForFunction(n =>
    document.querySelector("#score").textContent === "0 / " + n &&
    document.querySelector("#count").textContent === "0", n);
  await page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
};

// No game edits or clock emulation. These listeners observe trusted input
// and submission-side timing only. The compositor supplies the evidence.
function watch() {
  let active;
  const pending = new WeakMap();
  const stage = document.getElementById("stage");
  const map = document.getElementById("map");
  const count = document.getElementById("count");
  const label = document.getElementById("countLabel");
  for (const type of ["pointerdown", "pointermove", "pointerup"]) {
    window.addEventListener(type,e=>{
      if (!active || e.target !== stage) return;
      const event={type,button:e.button,buttons:e.buttons,x:e.clientX,y:e.clientY,
        id:e.pointerId,trusted:e.isTrusted,time:e.timeStamp,enter:performance.now()};
      pending.set(e,event);
      active.events.push(event);
      requestAnimationFrame(()=>{event.callback=performance.now()});
    },true);
    window.addEventListener(type,e=>{
      const event=pending.get(e);
      if(event)event.exit=performance.now();
    });
  }
  const observe=new MutationObserver(()=>{
    if(active)active.hud.push({time:performance.now(),label:label.textContent,n:Number(count.textContent)});
  });
  for (const e of [count,label])observe.observe(e,{childList:true,subtree:true,characterData:true});
  requestAnimationFrame(function pace(t){
    if(active)active.raf.push(t);
    requestAnimationFrame(pace);
  });
  // End-of-window checks apply to both arms. Never use these reads to date
  // the response. The uncaptured arm is a control for observation cost.
  const mapCenter = d => {
    let sum=0, count=0;
    for(let i=0;i<d.length;i+=4){
      if(d[i]<12 && d[i+1]>110 && d[i+1]<136 && d[i+2]>85 && d[i+2]<110){
        count++;
        sum+=(i/4)%map.width;
      }
    }
    return count ? sum/count : null;
  };
  const stamp = () => {
    // One shared midpoint, exactly two wall reads. No allocation between
    // samples, retries or changes to the original observation boundary.
    const now=performance.now(),wall=Date.now(),until=performance.now();
    const nextWall=Date.now(),nextUntil=performance.now();
    return {now,wall,until,origin:performance.timeOrigin,
      second:{now:until,wall:nextWall,until:nextUntil}};
  };
  return {
    describe(){
      const rect=map.getBoundingClientRect();
      const padding=map.clientLeft+parseFloat(getComputedStyle(map).paddingLeft);
      const gl=stage.getContext("webgl2");
      const ext=gl.getExtension("WEBGL_debug_renderer_info");
      return {
        width:innerWidth, height:innerHeight, dpr:devicePixelRatio, origin:performance.timeOrigin,
        loadEnd:performance.getEntriesByType("navigation")[0].loadEventEnd,
        webgl:gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
        map:{x:rect.x+padding,y:rect.y+padding,w:rect.width-2*padding,h:rect.height-2*padding},
        stage:stage.getBoundingClientRect().toJSON(),
        reduced:matchMedia("(prefers-reduced-motion: reduce)").matches,
      }
    },
    camera(points){
      const data=map.getContext("2d").getImageData(0,0,map.width,map.height).data;
      return points.map(([x,y])=>{
        // A 1.5px navy line over a 4.4px white halo. The central pixel
        // can be antialiased. One of the adjacent pixels must be dark.
        let darkest=255;
        for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++){
          const k=4*(j*map.width+i);
          darkest=Math.min(darkest,Math.max(data[k],data[k+1],data[k+2]));
        }
        return darkest;
      });
    },
    begin(){active={start:stamp(),events:[],hud:[],raf:[]}},
    selected(roster){
      // Read once after the highlight interval, never in a render loop.
      const d=map.getContext("2d").getImageData(0,0,map.width,map.height).data;
      const ids=roster.filter(({x,y})=>{
        const i=(Math.floor(140+y*10)*map.width+Math.floor(170+x*10))*4;
        return d[i]===0 && d[i+1]===124 && d[i+2]===97;
      }).map(a=>a.id);
      return {ids,label:label.textContent,displayed:Number(count.textContent),mapCenter:mapCenter(d)};
    },
    end([x,y]){
      const record=active, end=stamp();
      active=undefined;
      const overlay=document.getElementById("overlay");
      const stampPixels=overlay.getContext("2d").getImageData(
        x-36,y-stage.getBoundingClientRect().top-21,72,42).data;
      let ink=0;
      for(let i=0;i<stampPixels.length;i+=4)
        if(stampPixels[i]<90 && stampPixels[i+1]<110 && stampPixels[i+2]>125 && stampPixels[i+3]>20)ink++;
      const center=mapCenter(map.getContext("2d").getImageData(0,0,map.width,map.height).data);
      return {...record,end,hidden:document.hidden,ink,mapCenter:center};
    }
  };
}

async function metrics(session) {
  const {metrics}=await session.send("Performance.getMetrics");
  return Object.fromEntries(metrics.filter(m=>["TaskDuration","ScriptDuration","JSHeapUsedSize","NavigationStart","Timestamp"].includes(m.name))
    .map(m=>[m.name,m.value]));
}

export async function withYard({channel,file,view}, run) {
  const {from,to}=view, scenarios=fixtures(view);
  const browser=await chromium.launch({channel,headless:true,args:["--force-device-scale-factor=1","--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND"]});
  try {
    const page=await browser.newPage({viewport:null,offline:true,reducedMotion:"reduce"});
    page.setDefaultTimeout(12000);
    const session=await page.context().newCDPSession(page);
    const {windowId}=await session.send("Browser.getWindowForTarget");
    // An emulated viewport can silently crop browser chrome height off the
    // screencast. Set the real size of this isolated headless target.
    await session.send("Browser.setContentsSize",{windowId,...size});
    await session.send("Performance.enable");
    await session.send("Page.enable");
    let loadStamp;
    session.once("Page.loadEventFired",e=>{loadStamp=e.timestamp});
    await page.goto(file);
    await ready(page,60);
    await page.evaluate(()=>document.fonts.ready.then(()=>null));
    const observer=await page.evaluateHandle(watch);
    const device=await observer.evaluate(o=>o.describe());
    assert.equal(device.width,size.width);
    assert.equal(device.height,size.height);
    assert.equal(device.dpr,1);
    assert.equal(device.stage.y,66);
    assert(device.reduced);
    const problems=[];
    page.on("pageerror",e=>problems.push(e.message));
    let receiving, room;
    session.on("Page.screencastFrame",({data,metadata,sessionId})=>{
      session.send("Page.screencastFrameAck",{sessionId}).catch(e=>problems.push(e.message));
      if(receiving) receiving.push({data,metadata,received:Date.now()});
    });
    async function trial({n,paused,capture}) {
      const scenario=scenarios.find(a=>a.n===n), roster=spawn(n);
      if(room!==n){
        await page.locator("nav button").nth(scenarios.indexOf(scenario)).click();
        room=n;
      } else await page.keyboard.press("Shift+r");
      await ready(page,n);
      if(view.alternate) {
        await page.mouse.move(...center);
        await page.mouse.wheel(0,view.wheel);
        await ready(page,n);
        await page.mouse.down({button:"middle"});
        await page.mouse.move(center[0]+view.pan[0],center[1]+view.pan[1]);
        await page.mouse.up({button:"middle"});
        await ready(page,n);
      }
      if(paused) {
        await page.keyboard.press("F3");
        await page.waitForFunction(()=>document.getElementById("activity").textContent.includes("Paused"));
      }
      const camera=view.alternate?await observer.evaluate((o,p)=>o.camera(p),border(view)):null;
      const frames=[];
      const before=await metrics(session);
      if(capture) {
        receiving=frames;
        await session.send("Page.startScreencast",{format:"png",everyNthFrame:1});
      }
      let sample;
      try {
        await wait(145);
        await observer.evaluate(o=>o.begin());
        await page.mouse.move(...from);
        await page.mouse.down();
        await wait(54);
        await page.mouse.move(...to);
        await wait(230);
        await page.mouse.up();
        await wait(235);
        const selected=await observer.evaluate((o,units)=>o.selected(units),roster);
        await page.mouse.move(...scenario.goal);
        await page.mouse.down({button:"right"});
        await wait(55);
        await page.mouse.up({button:"right"});
        await wait(300);
        const observed=await observer.evaluate((o,g)=>o.end(g),scenario.goal);
        observed.camera=camera;
        const after=await metrics(session);
        sample={scenario,frames,selected,observed,before,after,problems:problems.splice(0)};
      } finally {
        if(capture) {
          await session.send("Page.stopScreencast");
          receiving=undefined;
        }
        await page.keyboard.press("g");
      }
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      return {...sample,cleanup:await metrics(session)};
    }
    await run({...device,loadStamp,browser:browser.version(),channel},trial);
  } finally { await browser.close() }
}
