#!/usr/bin/env node
/**
 * 速度悬浮窗针对性逻辑测试（Node + esbuild 直接加载 TS 纯逻辑模块，不依赖浏览器 / Tauri）：
 *  - 17 家厂商 + 别名解析（覆盖 provider / modelId / 网关回退）
 *  - 最快模型自动 / 手选固定 / 缺包回退 / 空闲保持
 *  - 速度档位阈值、pose 回退、PoseDirector 防抖、SpeedSmoother 空闲归零
 *  - rig 骨骼矩阵/蒙皮纯逻辑（合成 rig + 可选：与上游 Python 参考实现交叉校验）
 *  - 数字格式化、账号脱敏、中英设置词典键集一致
 *
 * 用法：node scripts/speed-hud-logic-tests.mjs
 * 可选：SPEED_HUD_PYTHON=<python带numpy> SPEED_HUD_UPSTREAM_REF=<.../characters/reference>
 */
import { build } from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "speed-hud-logic-"));
let passed = 0;
let failed = 0;
function ok(cond, name, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name}${detail ? " — " + detail : ""}`); }
}
function eq(a, b, name) { ok(Object.is(a, b), name, `got ${JSON.stringify(a)} want ${JSON.stringify(b)}`); }
function near(a, b, eps, name) { ok(Math.abs(a - b) <= eps, name, `got ${a} want ${b}±${eps}`); }

// 打包纯 TS 模块（无 React / Tauri 依赖）
const entry = path.join(TMP, "entry.ts");
fs.writeFileSync(entry, [
  `export { chooseFrame, deskPortrait, deskAsset, hasOfficeSheets,loadOfficeSheet } from ${JSON.stringify(path.join(ROOT, "src/speed/officeFrames.ts"))};`,
  `export { officeMotion } from ${JSON.stringify(path.join(ROOT, "src/speed/rig/officeMotion.ts"))};`,
  `export { typingRig, typingAsset, TypingMotion } from ${JSON.stringify(path.join(ROOT, "src/speed/rig/typingPose.ts"))};`,
  `export * as trips from ${JSON.stringify(path.join(ROOT, "src/speed/officeTrips.ts"))};`,
  `export * as office from ${JSON.stringify(path.join(ROOT, "src/speed/officeModel.ts"))};`,
  `export * as scenes from ${JSON.stringify(path.join(ROOT, "src/speed/roster.ts"))};`,
  `export {voices, callNames} from ${JSON.stringify(path.join(ROOT,"src/speed/bubbleVoices.ts"))};`,
  `export * as bubble from ${JSON.stringify(path.join(ROOT,"src/speed/bubbleModel.ts"))};`,
  `export * as crewWork from ${JSON.stringify(path.join(ROOT, "src/speed/crewWork.ts"))};`,
  `export * as crewAssets from ${JSON.stringify(path.join(ROOT, "src/speed/crewAssets.ts"))};`,
  `export * as gestures from ${JSON.stringify(path.join(ROOT,"src/speed/rig/crewMotion.ts"))};`,
  `export * as crew from ${JSON.stringify(path.join(ROOT, "src/speed/crewModel.ts"))};`,
  `export * as arena from ${JSON.stringify(path.join(ROOT, "src/speed/arenaModel.ts"))};`,
  `export * as city from ${JSON.stringify(path.join(ROOT, "src/speed/cityModel.ts"))};`,
  `export * as dial from ${JSON.stringify(path.join(ROOT, "src/speed/dialModel.ts"))};`,
  `export * as skins from ${JSON.stringify(path.join(ROOT, "src/speed/dialSkins.ts"))};`,
  `export {dialRig,DialMotion} from ${JSON.stringify(path.join(ROOT, "src/speed/rig/dialPose.ts"))};`,
  `export * as harbor from ${JSON.stringify(path.join(ROOT, "src/speed/cityDesign.ts"))};`,
  `export * as monitor from ${JSON.stringify(path.join(ROOT, "src/speed/monitorModel.ts"))};`,
  `export * as race from ${JSON.stringify(path.join(ROOT, "src/speed/raceModel.ts"))};`,
  `export {teams,characterPaint} from ${JSON.stringify(path.join(ROOT,"src/speed/teams.ts"))};`,
  `export * as vendors from ${JSON.stringify(path.join(ROOT, "src/speed/vendors.ts"))};`,
  `export * as model from ${JSON.stringify(path.join(ROOT, "src/speed/speedModel.ts"))};`,
  `export * as fmt from ${JSON.stringify(path.join(ROOT, "src/speed/format.ts"))};`,
  `export { stabilizeLegSeams } from ${JSON.stringify(path.join(ROOT, "src/speed/rig/legSeams.ts"))};`,
  `export { applyTurn, canTurn } from ${JSON.stringify(path.join(ROOT, "src/speed/rig/poseSwitch.ts"))};`,
  `export { CharacterMotion } from ${JSON.stringify(path.join(ROOT, "src/speed/rig/motion.ts"))};`,
  `export * as rig from ${JSON.stringify(path.join(ROOT, "src/speed/rig/rigModel.ts"))};`,
  `export { maskAccountText } from ${JSON.stringify(path.join(ROOT, "src/speed/mask.ts"))};`,
  `export { speedHud, speedHudEn } from ${JSON.stringify(path.join(ROOT, "src/i18n/dicts/speedHud.ts"))};`,
].join("\n"));
const outfile = path.join(TMP, "bundle.mjs");
await build({ entryPoints: [entry], bundle: true, format: "esm", platform: "node", outfile, logLevel: "silent" });
const { chooseFrame, hasOfficeSheets,loadOfficeSheet, trips, office, scenes, stabilizeLegSeams, applyTurn, canTurn, CharacterMotion, vendors, model, fmt, rig, maskAccountText, speedHud, speedHudEn } = await import(pathToFileURL(outfile).href);

// Dialogue is keyed by signed character id, never by current speed rank.
{
  const {voices, callNames, teams, bubble}=await import(pathToFileURL(outfile).href);
  const roles=Object.keys(teams).sort();
  eq(roles.length,17,"all 17 bubble themes covered");
  eq(Object.keys(voices).sort().join(),roles.join(),"voice coverage");
  eq(Object.keys(callNames).sort().join(),roles.join(),"relay names match the cast");
  const keys="read edit search shell delegate tool active output recent idle passed failed recovered accept".split(" ");
  for (const key of keys) {
    const lines=roles.map(id=>voices[id][key]);
    ok(lines.every(a=>a.length===3 && a[0]!==a[1] && a.every(Boolean)),key+" has two distinct takes and English");
    ok(lines.every(a=>a[0].length<=11 && a[1].length<=11 && a[2].length<=24),key+" fits a compact speech line");
  }
  const e={source:"codex",model:"gpt-6",at:200};
  const row={id:scenes.memberId(e.source,e.model),kind:"edit",tps:80,streams:1};
  const s={ts:2000,cues:[{...e,kind:"edit",file:"app.tsx"},{...e,kind:"build",result:"failed"}],delegations:[{...e,target:"deepseek-v4"}]};
  const ctx=(files=true,subject=row)=>bubble.bubbleContext(s,subject,undefined,vendors.VENDORS,files);
  eq(bubble.bubbleContext(s,undefined,undefined,vendors.VENDORS,true).check,undefined,"unrelated cue never follows a skin");
  eq(ctx(false).file,false,"filename off by default");
  eq(ctx().file,"app.tsx","opt-in matching edit");
  eq(ctx().check.result,"failed","build error cue");
  eq(ctx().receiver,"deepseek","dispatch is addressed to the known model");
  eq(ctx(true,{...row,id:scenes.memberId("other",e.model)}).check,undefined,"same model on another harness is isolated");
  eq(ctx(true,{...row,kind:"search"}).file,undefined,"unrelated task hides the file");
  s.delegations[0].target=null;
  eq(ctx().receiver,null,"missing child never assigned by speed");
  s.delegations[0].target="gpt-6";
  eq(ctx().receiver,null,"no duplicate of same character");
  s.ts=5000;
  eq(ctx().check,undefined,"outcomes expire");
  eq(ctx().file,undefined,"file hints expire");
  ok(bubble.bubbleIntensity({...row,streams:3})>bubble.bubbleIntensity(row),"concurrency animates the selected character");
  eq(bubble.bubbleIntensity({...row,kind:"idle"}),0,"idle suppresses a stale rate");
  eq(bubble.bubbleIntensity({...row,tps:900}),1,"cap motion intensity");
}

// Work bubble must not report the entire dashboard as a pinned model's work.
{
  const {bubble:{observeRate,observeStep,bubbleStatus,elapsedText,bubbleIntensity}}=await import(pathToFileURL(outfile).href);
  const s={activeSessions:2,totalTps:120,models:[{source:"dsh",modelId:"deepseek",provider:"deepseek",tps:120,streams:1,estimated:false}]};
  const read=()=>bubbleStatus(s,vendors.VENDORS);
  eq(read().kind,"output","idle pinned artwork follows live output");
  eq(read().row.vendor.packId,"deepseek","show the real provider behind a pinned companion");
  eq(read().row.source,"dsh","preserve the source of borrowed work");
  const activity = (data) => bubbleStatus(data,vendors.VENDORS);
  const recent = {...s.models[0],modelId:"deepseek-v4-flash",streams:0,tps:227,estimated:true};
  const screenshot = activity({activeSessions:1,activeStreams:0,totalTps:227,models:[recent]});
  eq(screenshot.kind,"recent","recent speed without a live stream is not rest or streaming");
  eq(screenshot.row.tps,227,"recent speed still drives the character");
  ok(bubbleIntensity(screenshot.row)>0,"recent speed keeps the rig awake");
  ok(screenshot.row.estimated,"preserve estimated speed");
  eq(activity({...s,models:[]}).kind,"active","no model details during an active session");
  eq(activity({models:[],activeSessions:1,totalTps:0}).row,undefined,"no invented rate while waiting");
  eq(activity({models:[],activeSessions:0,totalTps:0}).kind,"idle","true rest after completion");
  const task = {source:"dsh",model:"deepseek",kind:"search",at:1200};
  eq(activity({models:[],actions:[task]}).kind,"search","tool work without output");
  const other = {source:"codex",modelId:"gpt-6",tps:300,streams:0,estimated:false};
  eq(activity({...s,models:[other,...s.models]}).row.vendor.packId,"deepseek","live task beats trailing pinned sample");
  eq(activity({...s,models:[...s.models,recent],totalTps:347}).row.tps,120,"never copy total onto one model");
  s.actions=[{source:"codex",model:"gpt-6",kind:"read",at:1000}];
  eq(read().row.tps,120,"a pinned character's tool-only task cannot mask another stream");
  const tools=activity({models:[],actions:s.actions});
  eq(tools.kind,"read","tool-only work without a speed sample");
  eq(tools.row.tps,0,"tool-only activity never invents a rate");
  s.models.push({source:"codex",modelId:"gpt-6",tps:42,streams:2,estimated:true});
  s.totalTps=162;
  eq(read().row.tps,120,"faster live stream wins even when a slower model matches the skin");
  const single = {...s,models:[s.models[1]],totalTps:42};
  eq(activity(single).row.tps,42,"one real model's speed survives");
  ok(activity(single).row.estimated,"model estimate marker survives");
  eq(activity(single).kind,"read","matching action follows the actual agent");
  const group=scenes.roster(s,vendors.VENDORS);
  const rows=scenes.roster(single,vendors.VENDORS);
  const {race,city,dial}=await import(pathToFileURL(outfile).href);
  for(const v of vendors.VENDORS) {
    const choice=model.selectCharacter([],single,v.id);
    const styled=scenes.dressSolo(rows,choice.vendor);
    eq(scenes.appearance(styled[0]).packId,v.packId,"chosen artwork "+v.id);
    eq(styled[0].vendor.packId,"gpt","original provider "+v.id);
    eq(race.startingGrid(styled)[0].team,v.packId,"driver skin "+v.id);
    eq(dial.runningMembers(styled)[0].tps,42,"dial actual rate "+v.id);
    eq(city.cityOrder([],styled)[0],rows[0].id,"city keeps actual model id "+v.id);
    eq(scenes.dressSolo(group,choice.vendor),group,"keep concurrent models distinct "+v.id);
  }
  const tail = activity({models:[recent],actions:[{source:recent.source,model:recent.modelId,kind:"idle",at:1500}]});
  eq(tail.kind,"recent","idle cue cannot cancel a positive measurement");
  const seated=office.updateRoster([], [tail.row], 100)[0];
  eq(office.pose(seated,42000,null),"work","office stays at work during recent output");
  eq(office.pose(office.updateRoster([seated],[],55000)[0],55001,null),"pause","office rests after sample expires");
  ok(scenes.snapshotActive({models:[],actions:s.actions}),"tool-only activity shared by all modes");
  eq(activity({models:[],actions:[task,...s.actions]}).kind,"search","latest tool wins across agents");
  eq(activity({models:[{...recent,source:"external",modelId:"private-model",provider:"private"}]}).row.tps,227,
    "unrecognized provider remains visible");
  eq(bubbleStatus(null,vendors.VENDORS).kind,"offline","lost snapshot is distinct from idle");
  let history=observeStep([],"read",1000);
  eq(observeStep(history,"read",2000),history,"repeated polls do not restart the activity timer");
  for(const [i,k] of ["edit","shell","output"].entries())history=observeStep(history,k,3000+i*1000);
  eq(history.map(e=>e.kind).join(","),"output,shell,edit","three most recent changes only");
  eq(observeStep(history,"offline",0).length,0,"clear stale history");
  eq(elapsedText(61000),"1:01","minute rollover");
  let rates=[];
  for(let i=1;i<=50;i++)rates=observeRate(rates,i*500,i);
  eq(rates.length,16,"bounded character trace");
  eq(observeRate(rates,25000,60).length,16,"replace duplicate samples");
  eq(observeRate(rates,29000,1).length,1,"no trace across long sampling gaps");
  eq(observeRate(rates,29000,NaN).length,0,"invalid reading never reaches SVG");
}

// Crew seats follow identities across sampling ticks. Never sort a focused actor away.
{
  const {crew:{arrangeCrew,crewPage,sampleCrew}}=await import(pathToFileURL(outfile).href);
  const cast=sampleCrew(0);
  eq(cast.length,17,"all builtin crew members in idle preview");
  eq(new Set(cast.map(m=>m.vendor.packId)).size,17,"unique crew artwork keys");
  const [a,b,c,d]=cast;
  const ids=[a.id,b.id,c.id];
  const faster={...c,tps:1200};
  const steady=arrangeCrew([faster,b,a],ids);
  eq(steady.map(m=>m.id).join(),ids.join(),"speed changes do not swap crew seats");
  eq(steady[2].tps,1200,"seats display updated observations");
  eq(arrangeCrew([c,d,a],ids)[1],d,"new member fills a vacancy");
  eq(arrangeCrew([c,b],ids)[1],b,"keep surviving seat when the page shrinks");
  eq(arrangeCrew([c,b],ids)[0],c,"move trailing member into vacant seat");
  eq(arrangeCrew([],ids).length,0,"no stale crew after work ends");
  eq(crewPage(17,6,16).pages,3,"17 members fit in three overview pages");
  eq(crewPage(17,3,16).start,15,"stage page containing the last member");
  eq(crewPage(17,6,15).start,12,"return to the selected member's overview");
  eq(crewPage(3,3,16).page,0,"keep the current page in bounds after departures");
  eq(crewPage(0,3,9).start,0,"no phantom page on standby");
  for(let n=1;n<=17;n++){
    const members=cast.slice(0,n);
    const result=arrangeCrew(members.slice().reverse(),cast.filter((_,i)=>i%2).map(m=>m.id));
    ok(result.length===n && new Set(result).size===n && result.every(r=>members.includes(r)), "no duplicates or missing actors at size "+n);
  }
}

// Work notices use snapshot identities and timestamps, never guesses based on ranking.
{
  const {crew:{sampleCrew},crewWork:{WorkTracker,workingSeats,localDelegations,rehearseCrew}}=await import(pathToFileURL(outfile).href);
  const [a,b,c]=sampleCrew(0);
  const cast=[a,b,c], t=Date.UTC(2026,0,5,9);
  const d={at:t,model:a.name,source:a.source,target:c.name};
  const tracker=new WorkTracker();
  eq(tracker.sample(t,cast,[],cast,false),undefined,"first observation is not a record");
  const high={...b,tps:500,estimated:true},faster=[a,high,c];
  const send=tracker.sample(t+200,faster,[d],cast,false);
  eq(send.kind,"dispatch","task before celebration");
  eq(send.target,c.id,"known child across a nonadjacent seat");
  eq(tracker.sample(t+400,faster,[d],cast,true),undefined,"repeated snapshots do not replay dispatch");
  const win=tracker.sample(t+4400,faster,[d],cast,false);
  eq(win.actor,b.id,"queued record follows the right member");
  ok(win.kind==="record"&&win.value===500&&win.estimated,"preserve estimated peak and sampled value");
  eq(tracker.sample(t+4700,cast,[d],cast,false),undefined,"one dispatch per action");
  eq(tracker.sample(t+5200,[{...b,tps:501}],[],cast,false),undefined,"suppress celebration storms");
  eq(tracker.sample(t+25000,[{...b,tps:501}],[],cast,false),undefined,"cooldown still advances peak");
  eq(tracker.sample(t+26000,[{...b,tps:502}],[],cast,false).actor,b.id,"new peak after cooldown");
  eq(tracker.sample(t+86400000,[{...b,tps:503}],[],cast,false),undefined,"fresh baseline on a new day");
  const other=new WorkTracker();
  const unresolved={...d,target:null};
  eq(other.sample(t,cast,[unresolved],cast,false),undefined,"allow time for child discovery");
  eq(other.sample(t+2300,cast,[unresolved],cast,false).target,undefined,"unresolved child uses helper");
  eq(other.sample(t+3000,cast,[d],cast,false),undefined,"late resolution is not a second dispatch");
  eq(new WorkTracker().sample(t+50,cast,[{...d,target:a.name}],cast,false).target,undefined,"same model uses helper");
  eq(new WorkTracker().sample(t+6100,cast,[d],cast,false),undefined,"do not replay old tools");
  eq(new WorkTracker().sample(t,cast,[d],[],false),undefined,"no off-page celebrations");
  eq(workingSeats([{...a,streams:0,kind:"recent"},{...b,streams:0,kind:"active",taskActive:true},c]).join(","),"1,2","links exclude stale speeds");
  eq(workingSeats([{...a,streams:0,kind:"active"},{...b,streams:0,kind:"idle"}]).length,0,"no passive roster links");
  eq(localDelegations({actions:[{kind:"delegate"},{kind:"read"}]}).length,1,"older snapshots support helper animation");
  const demo=new WorkTracker();
  const events=[];
  for(let i=0;i<20000;i+=500){
    const {cast:live,dispatches}=rehearseCrew(cast,i,t+i);
    const e=demo.sample(t+i,live,dispatches,live,false);
    if(e)events.push(e.kind);
  }
  eq(events.join(","),"dispatch,record","demo uses live event ordering");
}

// Check the exact offline rigs and atlases shipped to the crew, including all speed bands.
{
  const {crewAssets:{crewPack,crewAsset,crewAdapter,workStage},gestures:{nextExchange,gestureFor,crewMotion,exchangeMs}}=await import(pathToFileURL(outfile).href);
  const {gunzipSync}=await import("node:zlib");
  eq(nextExchange(1,0,0),null,"solo display cannot start a pair gesture");
  const events=Array.from({length:6},(_,i)=>nextExchange(3,i,0));
  eq(new Set(events.map(e=>e.kind)).size,3,"three exchange styles");
  eq(new Set(events.flatMap(e=>[e.from,e.to])).size,3,"both sides of the stage participate");
  ok(events.every(e=>Math.abs(e.from-e.to)===1 && gestureFor(e,e.from).direction===-gestureFor(e,e.to).direction),"partners look toward one another");
  eq(gestureFor(events[0],2),undefined,"unrelated crew member keeps working");
  eq(crewPack("unknown"),undefined,"unknown model does not borrow a character");
  const local = {loadRig:()=> "local rig", loadAtlas:()=> "local texture"};
  const installed = {...crewPack("gemini"),origin:"agenthud",states:["greet","focus"]};
  const extra = {...installed,origin:"extra"};
  eq(workStage("gemini",extra,local).pack,extra,"do not mix in poses for a custom character");
  eq(workStage("glm",installed,local).pack,installed,"pack id wins over vendor alias");
  eq(workStage("unknown",null,local).pack,null,"unmapped vendor remains empty");
  const augmented=workStage("gemini",installed,local);
  eq(augmented.pack.states.join(","),"greet,focus,think,cheer","fill missing working poses only");
  eq(augmented.adapter.loadRig("gemini","focus"),"local rig","local rig wins");
  eq(augmented.adapter.loadAtlas("gemini","focus"),"local texture","local texture wins");
  eq(installed.states.length,2,"do not change the installed pack");
  const savedFetch = globalThis.fetch;
  try {
    const urls=[];
    globalThis.fetch=async url=>{
      urls.push(url);
      return new Response(fs.readFileSync(path.join(ROOT,"public",url)));
    };
    const [rig,atlas]=await Promise.all([augmented.adapter.loadRig("gemini","think"),augmented.adapter.loadAtlas("gemini","think")]);
    eq(rig.name,"gemini-think","supplemental rig uses its own model");
    eq(urls.sort().join(","),["rig","webp"].map(ext=>crewAsset("gemini","think",ext)).join(","),"paired offline source");
    ok(atlas.byteLength>0,"matching supplemental atlas");
  } finally { globalThis.fetch=savedFetch; }
  for(const v of vendors.VENDORS){
    const pack=crewPack(v.packId);
    eq(workStage(v.packId,null,local).adapter,crewAdapter,"offline work stage "+v.packId);
    eq(pack.states.join(","),"greet,focus,think,cheer","complete work states "+v.packId);
    eq(pack.poses.length,5,"all speed poses "+v.packId);
    for(const pose of [...pack.poses,...pack.states]){
      const read=ext=>fs.readFileSync(path.join(ROOT,"public",crewAsset(pack.id,pose,ext)));
      const r=rig.compileRig(JSON.parse(gunzipSync(read("rig"))));
      const atlas=read("webp");
      const tag=pack.id+"/"+pose;
      eq(r.name,pack.id+"-"+pose,"artwork identity "+tag);
      ok(atlas.toString("ascii",8,12)==="WEBP" && atlas.readUIntLE(24,3)+1===r.atlasW && atlas.readUIntLE(27,3)+1===r.atlasH,"matching crew texture "+tag);
      ok(r.boneCount<=112&&r.maxInfluences<=4,"crew rig fits WebGL limits "+tag);
      const values=rig.defaultParams(r);
      const get=k=>values[r.paramIndex.get(k)];
      const update=(cue,time)=>{values.set(rig.defaultParams(r));crewMotion(r,values,cue,time,!!pack.motion?.seated)};
      const call=gestureFor(events[0],0),reply=gestureFor(events[0],1);
      update(call,900);const right=get("EyeBallX");
      update(reply,900);
      ok(right>0&&get("EyeBallX")<0,"mirrored gaze "+tag);
      update(call,exchangeMs);
      ok(values.every((value,i)=>value===r.params[i].def),"gesture releases all bones "+tag);
      if(["think","focus","cheer"].includes(pose)){
        const mover=new CharacterMotion(pack.motion);
        const gaze=[],blink=[],lift=[],breath=[];
        for(let frame=0;frame<140;frame++){
          mover.update(r,values,pose,.45,1/30);
          gaze.push(get("EyeBallX"));blink.push(get("EyeOpen.left"));
          lift.push(get("PosY")??0);breath.push(get("Breath"));
        }
        const delta=a=>Math.max(...a)-Math.min(...a);
        ok(delta(blink)>.5 && delta(breath)>.6,"blink and breathe "+tag);
        if(pose!=="cheer")ok(delta(gaze)>.35 && delta(lift)===0,"stable gaze gesture "+tag);
        if(pack.motion.seated)eq(delta(lift),0,"chair remains grounded "+tag);
      }
      if(pose==="boost"){
        const mover=new CharacterMotion(pack.motion);
        const blink=[],hair=[];
        for(let frame=0;frame<155;frame++){
          mover.update(r,values,pose,.75,1/30);
          blink.push(get("EyeOpen.left"));
          hair.push(get("HairBack1"));
        }
        ok(Math.max(...blink)-Math.min(...blink)>.5,"blink "+tag);
        ok(Math.max(...hair)-Math.min(...hair)>.005,"hair dynamics "+tag);
      }
    }
  }
}

// Monitor windows follow snapshot time, even across missed polls and idle periods.
{
  const { monitor: { appendReading, seriesFor, nearestPoint } } = await import(pathToFileURL(outfile).href);
  const read = (ts, totalTps, ttftAvgMs = null) => ({
    ts, totalTps, estimated: true, performance: { ttftAvgMs }, activeSessions: 2, activeStreams: 3,
  });
  const points = [read(1200, 17), read(1570, 15, 580), read(2100, 0), read(3200, 12, 340), read(7000, 9, 420)]
    .reduce(appendReading, []);
  eq(points.length, 4, "replace sample within the current second");
  eq(points[0].tps, 15, "retain newest value in a second");
  const speed = seriesFor(points, "tps", 30);
  eq(speed.segments.length, 2, "do not connect samples across a long gap");
  eq(speed.avg, 9, "include actual idle zeroes in the mean");
  eq(speed.max, 15, "window peak");
  eq(speed.ceiling, 20, "dynamic dial ceiling");
  ok(speed.estimated, "mark estimates in throughput summary");
  eq(speed.segments[1][0].x, 1, "latest point on right boundary");
  near(speed.segments[0][0].x, 1 - 5430/30000, 0.000001, "horizontal position follows time");
  const latency = seriesFor(points, "ttft", 30);
  eq(latency.segments.length, 3, "missing latency breaks the line");
  eq(latency.count, 3, "do not substitute zero for missing latency");
  eq(latency.estimated, false, "throughput estimates independent of latency");
  eq(seriesFor(appendReading([], read(10, NaN, -1)), "ttft", 30).avg, null, "invalid latency is missing");
  eq(seriesFor(appendReading([], read(10, NaN)), "tps", 30).max, null, "invalid speed is missing");
  eq(appendReading(points, read(42, 7)).length, 1, "reset on clock rollback");
  eq(appendReading(points, read(140000, 2)).length, 1, "age out prior observations after sleep");
  const long = Array.from({length:130}, (_, i) => read(i*1000, 130-i)).reduce(appendReading, []);
  eq(long.length, 120, "bounded monitor history");
  eq(seriesFor(long, "tps", 30).max, 30, "short window excludes older spikes");
  eq(seriesFor(long, "tps", 120).max, 120, "long window retains older spikes");
  eq(seriesFor([], "ttft", 30).ceiling, 1, "avoid empty dial divide by zero");
  eq(seriesFor([], "ttft", 30).p95,null,"no percentile without samples");
  eq(seriesFor(long, "tps", 120).p95,114,"nearest-rank P95 of observed seconds");
  eq(nearestPoint([],0),-1,"no cursor for missing readings");
  eq(nearestPoint(speed.segments.flat(),1.2),3,"right cursor bound");
  eq(nearestPoint(speed.segments.flat(),-1),0,"left cursor bound");
  eq(nearestPoint(speed.segments.flat(),.87),2,"cursor snaps to the nearest timestamp");
  const event={source:"codex",modelId:"gpt-6",tps:41,streams:2,estimated:false};
  const key=scenes.memberId("codex","gpt-6");
  const first={...read(1000,80),outputUsdPerSec:.0002,models:[event,
    {...event,provider:"alt",modelId:"GPT-6",tps:9,estimated:true},
    {...event,source:"dsh",tps:30}]};
  eq(appendReading([],first)[0].members,undefined,"model samples only collected in monitor mode");
  const a=appendReading([],first,true);
  const b=appendReading(a,{...read(2000,0),models:[]},true);
  const c=appendReading(b,{...read(3000,41),models:[event]},true);
  eq(seriesFor(a,"tps",30,key).max,50,"combine providers for a single harness and model");
  eq(seriesFor(a,"streams",30,key).max,4,"combined model streams");
  eq(seriesFor(a,"tps",30,scenes.memberId("dsh","gpt-6")).max,30,"independent harness identity");
  eq(seriesFor(a,"cost",30).max,.0002,"preserve fractional cost");
  eq(seriesFor(c,"tps",30,key).segments.length,2,"no invented values when a model disappears");
  eq(seriesFor(c,"tps",30,key).avg,45.5,"model mean uses observed values only");
  ok(seriesFor(c,"tps",30,key).estimated,"model estimate follows contributing providers");
  eq(seriesFor(c,"streams",30,key).estimated,false,"stream count does not inherit estimated tokens");
  eq(seriesFor(c,"ttft",30,key).count,0,"no global latency attributed to a model");
  eq(a.length,1,"new observations leave paused history untouched");
  const combined=appendReading([], {...read(6000,82,950),models:[
    {...event,ttftMs:200,ttftSamples:3},{...event,ttftMs:600,ttftSamples:1},
    {...event,source:"dsh",ttftMs:780,ttftSamples:2}
  ]},true);
  eq(seriesFor(combined,"ttft",30,key).avg,300,"per-model first token latency weighted by sample count");
  eq(seriesFor(combined,"ttft",30,scenes.memberId("dsh","gpt-6")).avg,780,"separate latency by harness");
  const {arena}=await import(pathToFileURL(outfile).href);
  eq(arena.leader([10,12],"tps"),1,"faster throughput leads");
  eq(arena.leader([10,12],"ttft"),0,"shorter first token delay leads");
  eq(arena.leader([130,130],"tps"),-1,"equal rates tie");
  eq(arena.leader([120,null],"ttft"),-1,"missing time does not win");
  eq(arena.leader([120],"tps"),-1,"no opponent has no lead");
  const cast=vendors.VENDORS.map(v=>({id:v.packId,vendor:v}));
  const {city}=await import(pathToFileURL(outfile).href);
  const {harbor}=await import(pathToFileURL(outfile).href);
  for (const [hours,period] of [
    [[0,4,19,23],"night"], [[5,7],"dawn"], [[8,16],"day"], [[17,18],"dusk"]
  ]) for(const hour of hours) eq(harbor.localPeriod(hour),period,"local harbor time "+hour);
  const frames=new Set();
  for (const m of cast) {
    const design=harbor.cityDesigns[m.id];
    ok(design&&harbor.broadcasts[m.id].every(Boolean),"city design and localized hologram for "+m.id);
    for(const [key,atlas,width,height] of [["tower","ports",1024,1536],["craft","fleet",1536,1024]]){
      const frame=design[key], [x,y,r,b]=frame;
      const asset=atlas+"-"+design.sheet+".webp";
      ok(fs.existsSync(path.join(ROOT,"public/city",asset)),"atlas exists "+asset);
      ok(x>=0&&r>x&&r<=width&&y>=0&&b>y&&b<=height,"within atlas "+m.id+" "+key);
      const identity=asset+JSON.stringify(frame);
      ok(!frames.has(identity),"unique sprite for "+m.id+" "+key);
      frames.add(identity);
    }
  }
  eq(frames.size,34,"17 unique ports and 17 aircraft");
  const residents=cast.map((m,i)=>({...m,tps:i+1}));
  const addresses=city.cityOrder([],residents);
  eq(addresses.length,20,"four five-site districts for all 17 residents");
  eq(new Set(addresses.filter(Boolean)).size,17,"every resident has one site");
  eq(city.cityOrder(addresses,residents.slice().reverse()).join(),addresses.join(),"speed changes preserve sites");
  const reducedCity=city.cityOrder(addresses,residents.slice(2));
  eq(reducedCity.length,15,"close an empty district");
  eq(reducedCity[4],addresses[4],"residents outside vacated sites stay put");
  eq(reducedCity.slice().sort().join(),addresses.filter(Boolean).slice(2).sort().join(),"move all remaining residents");
  eq(city.cityOrder(addresses,[]).length,0,"idle skyline has no false occupants");
  const tasks=city.cityOrder([],[
    {id:"idle",tps:0},{id:"codex-gpt",tps:0,taskActive:true},{id:"dsh-gpt",streams:1}
  ]);
  eq(tasks.filter(Boolean).join(),"codex-gpt,dsh-gpt","retain tool work and separate harnesses");
  eq(city.flowRate(NaN),0,"invalid speed does not break animations");
  ok(city.flowRate(500)>city.flowRate(90)&&city.flowRate(1e7)<1,"transport responds to throughput within bounds");
  const pair=arena.fillPair([],cast);
  eq(pair.length,2,"fill both arena slots");
  eq(arena.fillPair(pair,[...cast].reverse()),pair,"keep chosen slots on rerank");
  eq(arena.pickOpponent(pair,0,pair[1])[1],pair[0],"duplicate opponent selection swaps sides");
  eq(arena.pickOpponent([pair[0]],1,pair[0]).length,1,"one model does not compete against itself");
  eq(new Set(arena.plotColors(cast).map(c=>c.color)).size,17,"seventeen distinct artwork inks");
  const twins=arena.plotColors([cast[0],cast[0]]);
  ok(twins[0].dash!==twins[1].dash,"different harnesses using the same character have distinct line patterns");
  eq(Object.keys(arena.themeNames).length,5,"five local themes");
  eq(arena.liveValue({...event,id:key},combined[0],"ttft"),300,"arena and plot share the same delay");
  eq(arena.liveValue(undefined,combined[0],"tps"),null,"absent actor has no current rate");
}

// Local actions can outlive the speed window. Device rankings honor the configured scope.
{
  const base = {modelId:"gpt-6",source:"codex",provider:"openai",tps:20,streams:1,estimated:false};
  const snap = {
    models:[base,{...base,provider:"gateway",estimated:true,tps:17}],
    actions:[{model:"gpt-6",source:"codex",kind:"edit"},{model:"claude",source:"claude",kind:"read"}],
    network:{devices:[{included:false,tps:500},{included:true,tps:12},{included:true,tps:0}]}
  };
  const harnesses = scenes.roster({models:Array.from({length:17},(_,i)=>({...base,source:"harness-"+i}))},vendors.VENDORS);
  eq(harnesses.length,17,"same model on distinct harnesses has independent desks");
  eq(office.deskCount(0,3),3,"automatic close-up");
  eq(office.deskCount(0,4),6,"expand at fourth harness");
  eq(office.deskCount(3,17),3,"manual close-up retained");
  eq(office.deskCount(6,1),6,"manual wide view retained");
  const order=scenes.slots(harnesses,Array(18).fill("")).map(m=>m?.id??"");
  eq(scenes.slots(harnesses.reverse(),order)[16]?.id,order[16],"third floor stable while ranks change");
  const people = scenes.roster(snap,vendors.VENDORS);
  eq(people.length,2,"crew keeps tool-only workers and groups gateway variants");
  eq(people[0].tps,37,"group speed retains both providers");
  ok(people[0].estimated,"group speed retains estimated marker");
  eq(people[0].kind,"edit","latest local action overrides trailing output");
  eq(people[1].tps,0,"no invented rate during tool use");
  eq(scenes.raceRows(snap,people,false).length,1,"no racing without speed");
  eq(scenes.raceRows(snap,people,true)[0].tps,12,"only included devices race");
  eq(scenes.slots(people,[people[1].id,""])[0].name,"claude","keep desk when ranking changes");
  eq(scenes.roster(null,vendors.VENDORS).length,0,"stale data clears workers");
}

// Racing ranks refer to a speed window, not distance travelled.
{
  const {race} = await import(pathToFileURL(outfile).href);
  const grid = (...values) => race.startingGrid(scenes.raceRows(null,
    values.map((tps,i)=>({id:String(i),tps,estimated:i===1,color:"#deeded",source:"test"})),false));
  const start=grid(100,80,42), tie=grid(80,80,42), swapped=grid(80,100,42);
  eq(grid(1,2,3,4,5,6,7,8).length,6,"show the fastest six racers");
  eq(grid(Infinity,NaN,0,-1).length,0,"ignore invalid speed samples");
  eq(tie.map(x=>x.rank).join(","),"1,1,3","share rank for ties");
  ok(tie[0].tied && tie[1].tied,"both leaders show a tie");
  eq(start[1].gap,20,"gap is relative to the leader");
  ok(start[1].gapEstimated && swapped[2].gapEstimated,"estimated lead or follower flags gap");
  ok(grid(80)[0].position>grid(30)[0].position,"solo racer can accelerate");
  ok(start[0].position<1 && start[2].position<start[1].position,"ordered with headroom");
  eq(race.passes(start,swapped).join(","),"1","detect real passes");
  eq(race.passes(start,grid(0,80,42)).length,0,"no pass when leader drops out");
  eq(race.passes(tie,swapped).length,0,"tie breaking is not a pass");
  eq(race.passes(start,grid(100,80,42,200)).length,0,"newcomer is not a pass");
  eq(race.raceSpeed(0.01),"<0.1","avoid rounding moving cars to zero");
  ok(race.demoRace(0)[0].id!==race.demoRace(5)[0].id,"preview changes leader");
}

// Stable team identity and separate office views. Local actions cannot enter a remote room.
{
  const {teams,race,characterPaint}=await import(pathToFileURL(outfile).href);
  const ids=Object.keys(teams);
  eq(ids.length,17,"17 driver teams");
  eq(characterPaint("gpt","#5EE2BC"),"#dfd0ff","GPT uses her lavender scales rather than the provider accent");
  eq(teams.gpt.name[0],"霜翼白龙","white dragon identity");
  eq(characterPaint("unmapped","#555"),"#555","unmapped custom colors preserved");
  eq(new Set(ids.map(id=>teams[id].slot)).size,17,"distinct race liveries");
  eq(new Set(ids.map(id=>teams[id].idle)).size,17,"personalized desk idles");
  for(const id of ids) {
    const vendor=vendors.VENDORS.find(v=>v.packId===id);
    const driver=race.startingGrid([{id,vendor,tps:41}])[0];
    eq(driver.team,id,"race follows pack "+id);
    ok(fs.statSync(path.join(ROOT,"public/race",id+".webp")).size>1000,"bundled portrait "+id);
  }
  const model={source:"codex",modelId:"gpt",tps:30,streams:1,estimated:false};
  const snapshot={models:[model],actions:[{source:"codex",model:"gpt",kind:"delegate"}]};
  const device={local:false,included:true,models:[{...model,tps:12}]};
  const remote=scenes.roster(snapshot,vendors.VENDORS,device);
  eq(remote[0].tps,12,"room only uses device speed");
  eq(remote[0].helpers,undefined,"no local helper in remote room");
  eq(scenes.roster(snapshot,vendors.VENDORS,{...device,local:true})[0].helpers,1,"delegate creates helper");
  eq(scenes.roster(snapshot,vendors.VENDORS,{...device,included:false}).length,0,"excluded device has no room");
  for(let i=0;i<6;i++){
    const j=(i+2)%6;
    const {first,second}=trips.planBreak("duo",i,1000,j);
    const time=1000+Math.max(first.travel,second.travel)+2000;
    const a=trips.atPoint(first,time),b=trips.atPoint(second,time);
    ok(a.waiting&&b.waiting&&Math.abs(a.x-b.x)>70,"duo shares coffee time "+i);
    for(const kind of ["duo","visit","sofa"]){
      const {first:t}=trips.planBreak(kind,i,1000,j);
      const target=trips.atPoint(t,t.start+t.travel+300);
      ok(Number.isFinite(target.x)&&target.waiting&&target.y>100,kind+" arrives "+i);
      const end=trips.atPoint(t,t.end);
      eq([end.x,end.y].join(","),trips.deskPoint(i).join(","),kind+" returns "+i);
    }
  }
}

// Office identity comes from catalog IDs, independent of seat order or local downloads.
{
  const ids = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/src/speed_hud/catalog.json"), "utf8")).map(p=>p.id);

  const sheets=JSON.parse(fs.readFileSync(path.join(ROOT,"src/speed/officeSheets.json"),"utf8"));
  const {deskPortrait,deskAsset,officeMotion,typingRig,typingAsset,TypingMotion}=await import(pathToFileURL(outfile).href);
  for(const bad of ["../gpt","constructor","other"]){
    let rejected=false;
    try{typingAsset(bad)}catch{rejected=true}
    ok(rejected,"unknown character cannot load typing cel "+bad);
  }
  const {gunzipSync}=await import("node:zlib");
  for(const [id,pose] of [["../gpt","wait"],["gpt","../wait"]]){
    let rejected=false;
    try { deskAsset(id,pose,"rig"); } catch { rejected=true; }
    ok(rejected,"reject invalid desk rig "+id+"/"+pose);
  }
  eq(deskPortrait("../gpt",true),undefined,"unrecognized IDs cannot request desk portraits");
  eq(Object.keys(sheets).length,ids.length,"offline motion covers every catalog entry");
  ok(!hasOfficeSheets("constructor") && !hasOfficeSheets("../gpt"),"unknown names cannot build local URLs");
  for(const id of ids){
    const index=sheets[id];
    const readDesk=ext=>fs.readFileSync(path.join(ROOT,"public",deskAsset(id,"wait",ext)));
    const r=rig.compileRig(JSON.parse(gunzipSync(readDesk("rig"))));
    const art=fs.readFileSync(path.join(ROOT,"public",typingAsset(id)));
    const seated=rig.compileRig(typingRig(id));
    ok(art.toString("ascii",8,16)==="WEBPVP8X" && (art[20]&16)!==0 &&
      art.readUIntLE(24,3)+1===seated.atlasW && art.readUIntLE(27,3)+1===seated.atlasH,
      "separate transparent typing atlas "+id);
    const [portrait,lids]=seated.parts;
    ok(seated.parts.length===2 && portrait.name==="portrait" && lids.name==="eyelids" &&
      portrait.uv.every(x=>x<627) && lids.uv.every(x=>x>627) &&
      lids.vertices.every((coord,j)=>j%2===0||coord<290),
      "no high-hand texture or whole-body switch when blinking "+id);
    const motion=new TypingMotion(id,2),v0=rig.defaultParams(seated);
    const read=k=>v0[seated.paramIndex.get(k)];
    const fingers=["IndexL","MiddleL","IndexR","MiddleR"];
    const moving=new Set(),rise=[],wind=[],gaze=[],blink=[];
    const coords=new Float32Array(portrait.vertices.length);
    let maxLift=0,settled=true,anchored=true;
    for(let i=0;i<330;i++){
      motion.update(seated,v0,1/30,i<230,.85);
      rise.push(read("Lean"));
      wind.push(read("WindL"));
      gaze.push(read("LookX"));
      blink.push(rig.partOpacity(lids,v0));
      for(const finger of fingers){
        if(read(finger)>.45)moving.add(finger);
        if(i>260 && Math.abs(read(finger))>.001)settled=false;
      }
      rig.skinPart(portrait,rig.computeWorld(seated,v0),coords);
      for(let k=1;k<coords.length;k+=2){
        const y=portrait.vertices[k],delta=Math.abs(coords[k]-y);
        if(y>508)maxLift=Math.max(maxLift,delta);
        if(y>580 && delta>.01)anchored=false;
      }
    }
    ok(moving.size===4 && settled,"four independent finger groups settle after output "+id);
    ok(maxLift>4 && maxLift<14,"finger travel stays close to keys "+id);
    ok(anchored,"keyboard base stays fixed across the typing cycle "+id);
    ok(Math.min(...blink)===0 && Math.max(...blink)===1 && blink.some(v=>v>0 && v<1),
      "eyelids close and reopen independently "+id);
    ok(Math.max(...gaze)-Math.min(...gaze)>.12,"gaze changes while seated "+id);
    ok(rise[2]<rise[10] && rise[10]<1 && rise[35]===1 && rise[235]>0 && rise[299]===0,
      "smooth desk start and stop "+id);
    ok(Math.min(...wind)<-.4 && Math.max(...wind)>.4,"hair movement "+id);
    const atlas=readDesk("webp");
    ok(atlas.toString("ascii",8,12)==="WEBP" && atlas.readUIntLE(24,3)+1===r.atlasW &&
      atlas.readUIntLE(27,3)+1===r.atlasH,"matching desk atlas "+id);
    for(const motion of ["pause","work"]){
      const v=rig.defaultParams(r);
      const sample=k=>v[r.paramIndex.get(k)];
      const eyes=[],hair=[];
      for(let i=1;i<=240;i++){
        officeMotion(r,v,motion,i/30,1,true,{phase:0,weight:0,facing:0},id);
        eyes.push(sample("EyeOpen.left"),sample("EyeOpen.right"));
        hair.push(sample("HairBack2"));
      }
      ok(Math.min(...eyes)===0&&Math.max(...eyes)===1&&Math.max(...hair)-Math.min(...hair)>.5,
        "blinks and moving hair "+id+" "+motion);
    }
    for (const active of [true,false]) {
      const url=deskPortrait(id,active);
      const pose=active?"focus":"wait";
      const art=fs.readFileSync(path.join(ROOT,"public",url));
      ok(url.endsWith(id+"-"+index.version+"-desk-"+pose+".webp") &&
        art.toString("ascii",8,16)==="WEBPVP8X" && (art[20]&16)!==0 &&
        art.readUIntLE(24,3)+1===960 && art.readUIntLE(27,3)+1===620,
        "native transparent desk portrait "+id+" "+pose);
    }
    for(const pose of ["office","office-front"]){
      const bytes=fs.readFileSync(path.join(ROOT,"public/office-motion",id+"-"+index.version+"-"+pose+".webp"));
      const width=1+bytes.readUIntLE(24,3),height=1+bytes.readUIntLE(27,3);
      ok(hasOfficeSheets(id)&&bytes.toString("ascii",8,16)==="WEBPVP8X"&&(bytes[20]&16)!==0&&index[pose].frames.length===8&&
        index[pose].frames.every(([x,y,w,h,a])=>x>=0&&y>=0&&w>0&&h>0&&x+w<=width&&y+h<=height&&a>=0&&a<=w),
        "offline transparent frames "+id+" "+pose);
    }
  }
  const previousFetch=globalThis.fetch,previousCreate=globalThis.createImageBitmap;
  try{
    const requests=[];
    globalThis.fetch=async url=>{requests.push(url);return new Response(new Uint8Array([1]))};
    globalThis.createImageBitmap=async()=>({width:4096,height:4096});
    const pack={id:"gpt",origin:"agenthud",states:["office"]};
    const adapter={loadAtlas:async()=>new ArrayBuffer(0),loadRig:async()=>({office:{version:1,frames:sheets.gpt.office.frames}})};
    await loadOfficeSheet(adapter,pack,"gpt","office");
    eq(requests.length,0,"prefer installed sheets");
    await loadOfficeSheet(adapter,pack,"gpt","office-front");
    eq(requests.length,1,"old pack only loads missing view");
    await loadOfficeSheet(adapter,undefined,"gpt","office");
    eq(requests.length,2,"no portrait required for bundled movement");
    const custom=await loadOfficeSheet(adapter,{...pack,origin:"extra"},"gpt","office-front").catch(()=>null);
    ok(custom===null&&requests.length===2,"no bundled replacement for custom packs");
  }finally{
    globalThis.fetch=previousFetch;
    if(previousCreate)globalThis.createImageBitmap=previousCreate;else delete globalThis.createImageBitmap;
  }
  eq(Object.keys(office.cast).length, ids.length, "office cast covers the built-in catalog");
  for(const id of ids) eq(office.characterId(id),id,"office character "+id);
  eq(office.characterId("constructor"),null,"unknown character cannot inherit another profile");
  const team = Array.from({length:7},(_,i)=>({id:String(i),kind:"output",streams:2,tps:20,estimated:true}));
  const working = office.updateRoster([],team.slice(0,3),100);
  ok(Array.from({length:62},(_,i)=>office.pose(working[0],7100+1000*i,null)).every(p=>p==="work"),"streaming keeps typing across automatic breaks");
  const resting = office.updateRoster(working,[],200);
  eq(resting[0].tps,0,"rest clears output rate");
  eq(resting[0].streams,0,"rest clears streams");
  eq(office.pose(resting[0],3300,null),"stretch","idle starts with stretch");
  eq(office.pose(resting[0],7000,null),"coffee","coffee before nap");
  eq(office.pose(resting[0],12000,null),"nap","sustained inactivity");
  eq(office.updateRoster(resting,[],200+office.linger).length,0,"vacate idle desks");
  eq(office.updateRoster(resting,team.slice(1),400).length,6,"active workers take precedence");
  eq(office.pose(office.updateRoster(resting,team,9000)[0],9000,null),"work","resume on incoming work");
  eq(office.neighbor(resting,1),undefined,"resting workers don't respond");
  eq(office.neighbor([working[0],undefined,undefined,working[1],working[2]],3).id,"2","prefer adjacent desk");
  for(let seat=0;seat<6;seat++) {
    const entry=trips.route("in",seat,0);
    const exit=trips.departure(0,seat);
    const home=trips.deskPoint(seat);
    const at=(trip,t,goal)=>{
      const {x,y}=trips.atPoint(trip,t);
      return Math.hypot(x-goal[0],y-goal[1])<.25;
    };
    ok(at(entry,0,trips.entrance)&&at(entry,entry.end,home),"walk in to desk "+seat);
    ok(at(exit,exit.start,home)&&at(exit,exit.end,trips.entrance),"exit through door "+seat);
    eq(chooseFrame(trips.atPoint(entry,entry.end-520),false)?.mode,"sit","sit during arrival "+seat);
    const front={mirror:[2]};
    const sitSteps=Array.from({length:78},(_,i)=>i*16+4);
    const rise=sitSteps.map(ms=>chooseFrame(trips.atPoint(exit,exit.start+ms),false,front));
    const sit=sitSteps.map(ms=>chooseFrame(trips.atPoint(entry,entry.end-ms),false,front));
    eq([...new Set(rise.map(f=>f.index))].join(","),"7,6,5,4","rise before first step "+seat);
    ok(rise.every((f,i)=>f.mode==="sit"&&f.index===sit[i].index&&at(exit,exit.start+sitSteps[i],home)),"chair motion reversible and grounded "+seat);
    const toward=Array.from({length:Math.floor(entry.travel/16)},(_,i)=>trips.atPoint(entry,i*16)).filter(p=>p.vertical>.8&&!p.seating);
    ok(toward.some(p=>chooseFrame(p,false,front)?.mode==="front"),"front walk at every desk "+seat);
    ok(toward.every(p=>chooseFrame(p,false)===null),"legacy pack walks using rig "+seat);
    if(seat>=3){
      const forward=toward.map(p=>chooseFrame(p,false,front));
      eq(new Set(forward.map(f=>f.index)).size,4,"full walk cycle "+seat);
      ok(forward.every(f=>f.flip===(f.index===2)),"per-pack stride correction "+seat);
    }
    const trip=trips.route("coffee",seat,0);
    eq(chooseFrame(trips.atPoint(trip,trip.travel+300),true)?.mode,"coffee","cup at bar "+seat);
    const steps=Array.from({length:Math.floor(trip.travel/16)},(_,i)=>chooseFrame(trips.atPoint(trip,i*16),true));
    ok(steps.some(p=>p?.mode==="back")&&steps.some(p=>p?.mode==="side"&&!p.flip)&&steps.some(p=>p?.mode==="side"&&p.flip),"turn along both axes "+seat);
    const takeoff=trips.atPoint(entry,0), seated=trips.atPoint(entry,entry.end);
    ok(takeoff.weight===0&&takeoff.zoom===0&&seated.weight===0&&seated.zoom===1,"ease in and sit "+seat);
    ok(at(exit,exit.start+440,home)&&at(entry,entry.end-440,home),"rise and settle without sliding "+seat);
    let previous=takeoff, smooth=true;
    for(let t=16;t<=entry.end;t+=16){
      const p=trips.atPoint(entry,t);
      const distance=Math.hypot(p.x-previous.x,p.y-previous.y);
      smooth &&= distance<=2.37 && p.phase>=previous.phase && Math.abs(p.zoom-previous.zoom)<.052;
      previous=p;
    }
    ok(smooth,"bounded travel speed and continuous approach "+seat);
    if(seat>=3){
      const close=trips.commute(working[0],seat,working[0].arrival+350+(seat-3)*640,null,3);
      ok(close?.kind==="in","close-up uses its own entry queue "+seat);
    }
    const now=exit.start+exit.travel*.4;
    const arrival=trips.resumeEntry(0,seat,now,null);
    const reversal=trips.commute({...working[0],arrival},seat,now,null);
    const pos=trips.atPoint(exit,now);
    ok(at(reversal,now,[pos.x,pos.y]),"resume from exit without teleport "+seat);
    eq(trips.commute(resting[0],seat,200+exit.end,null),"gone","departed seat "+seat);
    for(const kind of ["coffee","walk"]){
      const path=trips.route(kind,seat,100);
      ok(at(path,100,home)&&at(path,path.end,home),kind+" returns to desk "+seat);
      const mid=(path.start+path.end)/2;
      const outward=trips.atPoint(path,path.start+1900),returning=trips.atPoint(path,path.end-1900);
      ok(outward.phase<returning.phase&&outward.facing===-returning.facing&&outward.vertical===-returning.vertical&&trips.atPoint(path,mid).weight===0,kind+" stops and reverses "+seat);
      ok(trips.atPoint(path,mid).waiting && (kind!=="coffee"||at(path,mid,trips.cafe)),kind+" reaches destination "+seat);
    }
  }
  const cue={motion:"mail",first:"0",other:"1",at:500};
  eq(office.pose(working[0],600,cue),"wave","send paper plane");
  eq(office.pose(working[1],600,cue),"work","reply waits for delivery");
  eq(office.pose(working[1],2100,cue),"reply","react to paper plane");
  eq(office.pose(working[2],2100,cue),"work","nonparticipants keep working");
  eq(office.pose(working[1],5100,cue),"work","resume when animation ends");
}

{
  const {dial, skins, teams, dialRig, DialMotion, rig}=await import(pathToFileURL(outfile).href);
  eq(skins.dialRoles.length, 17, "complete dial catalog");
  eq(skins.dialRole("unrelated"), null, "unrecognized model has neutral housing");
  const cells = new Set();
  for (const [id, team] of Object.entries(teams)) {
    eq(skins.dialRoles[team.slot], id, "dial artwork matches " + id);
    for (const kind of ["rims", ...skins.poses]) {
      const cell = skins.artCell(id, kind);
      ok(fs.existsSync(path.join(ROOT, "public", cell.url)), id + " dial " + kind);
      cells.add(JSON.stringify(cell));
      if (kind === "rims") continue;
      const tag = id + " " + kind;
      const model = rig.compileRig(dialRig(id, kind));
      const body = model.parts[0];
      const driver = new DialMotion(id, kind), values = rig.defaultParams(model);
      const {x,y,leanY} = skins.dialContact(id);
      const pinX = kind === "point" ? x : 256;
      const pinY = kind === "point" ? y : kind === "lean" ? leanY : skins.skins[id].seat;
      let nearest = Infinity, pin = 0;
      for(let j=0;j<body.vertices.length;j+=2){
        const d = Math.hypot(body.vertices[j]-pinX, body.vertices[j+1]-pinY);
        if(d<nearest){ nearest=d; pin=j; }
      }
      let stable = true, low = 1, high = -1, wind=0, breathing=0;
      const read = name => values[model.paramIndex.get(name)];
      for(let frame=0;frame<160;frame++){
        driver.update(model,values,1/30);
        low = Math.min(low, read("Expression"));
        high = Math.max(high, read("Expression"));
        wind = Math.max(wind, Math.abs(read("Lag0")), Math.abs(read("Lag1")));
        breathing = Math.max(breathing, Math.abs(read("Breath")));
        if(frame % 13 === 0){
          const vertices = rig.skinPart(body, rig.computeWorld(model,values));
          stable &&= vertices.every(Number.isFinite) &&
            Math.hypot(vertices[pin]-body.vertices[pin],vertices[pin+1]-body.vertices[pin+1])<0.05;
        }
      }
      ok(stable, "dial grounded during motion " + tag);
      ok(low===0 && high>.94, "dial blink or smile opens and returns " + tag);
      ok(wind>.2 && breathing>.7, "dial hair and breath " + tag);
    }
  }
  eq(cells.size, 68, "one housing and three distinct poses per character");
  for (const [band, stage] of Object.entries({idle:0, cruise:0, boost:0, overdrive:1, redline:2})) {
    eq(skins.turbineStage(band), stage, "mechanical deployment " + band);
  }
  for(const [value,max] of [[0,10],[8,10],[20,20],[65,100],[170,200],[301,500],[1450,2000],[NaN,10]]) {
    eq(dial.rangeFor(value),max,"dial linear range "+value);
  }
  const samples=[{ts:1000,tps:810,estimated:true},{ts:51000,tps:41},{ts:52000,tps:120},{ts:56000,tps:0}];
  const short=dial.gaugeTrace(samples,30),long=dial.gaugeTrace(samples,120);
  eq(short.peak,120,"gauge drops expired high water mark");
  eq(short.lines.length,2,"gauge leaves gaps between separate bursts");
  eq(short.peakEstimated,false,"measured peak");
  eq(long.peak,810,"retain full window when toggling");
  eq(long.peakEstimated,true,"mark estimated peak");
  eq(dial.gaugeTrace([],30).peak,null,"no readings yet");
  const active=dial.runningMembers([{id:"idle"},{id:"dsh",tps:23},{id:"codex",taskActive:true}]);
  eq(active.length,2,"retain non-streaming work on gauge");
  eq(dial.gaugeChoice(active,"codex","dsh").id,"codex","follow selected source without output");
  eq(dial.gaugeChoice(active,"gone","").id,"dsh","return to live model after departure");
}

// Render the real HUD components with no speed sample. Session and stream
// counts must remain visible independently of the rolling token window.
const hudFile = path.join(TMP, "activity.cjs");
await build({
  stdin: { resolveDir: ROOT, contents: `
    import {createElement} from "react";
    import {renderToStaticMarkup} from "react-dom/server";
    import {Wings} from "./src/speed/Wings";
    import {Dashboard} from "./src/speed/Dashboard";
    import {makeT} from "./src/speed/i18n";
    import {CharacterCredit, CharacterThanks, libraryRows} from "./src/speed/CharacterCredits";
    export function renderCredits(locale, packs) {
      return {
        thanks: renderToStaticMarkup(createElement(CharacterThanks, {locale})),
        cards: libraryRows(packs).map(({credit,pack}) => renderToStaticMarkup(
          createElement(CharacterCredit, {credit,locale,upstream: !pack || pack.origin === "agenthud"})))
      };
    }
    export function renderActivity(locale, activeSessions, activeStreams, outputUsdPerSec = null) {
      const t = makeT(locale);
      const snapshot = {activeSessions, activeStreams, outputUsdPerSec, models: [], totalTps: 0,
        performance: {}, today: {tokens: 100, currency: "USD", cost: 3}};
      const props = {snapshot, t, locale, reduced: true, speed: 0, band: "idle", history: [], series: [], fallback: "GPT"};
      return [Wings, Dashboard].map(component =>
        renderToStaticMarkup(createElement(component, props)).replace(/<[^>]*>/g, ""));
    }
  ` },
  platform: "node", format: "cjs", jsx: "automatic", bundle: true,
  loader: {".css": "empty", ".webp":"dataurl"}, outfile: hudFile,
});
const {renderActivity, renderCredits} = (await import(pathToFileURL(hudFile).href)).default;
for (const locale of ["zh","en"]) {
  const [priced] = renderActivity(locale, 1, 2, 0.0022);
  ok(priced.includes("≈$0.0022/s") && priced.includes("$3.00"), "instant output and daily cost stay separate "+locale);
  ok(!renderActivity(locale, 1, 2)[0].includes("≈$0.0000/s"), "no artificial zero cost "+locale);
  for (const [sessions, streams] of [[3,0],[1,2],[0,0]]) {
    const [wing, dial] = renderActivity(locale, sessions, streams);
    const zh = locale === "zh";
    const label = locale+" "+sessions+"/"+streams;
    ok(wing.includes(sessions+(zh?" 个活跃会话":" active sessions")), "character sessions "+label);
    if (sessions) ok(wing.includes((zh?"并发 ":"Streams ")+streams), "character streams "+label);
    ok(dial.includes((zh?"活跃会话 ":"Active sessions ")+sessions+(zh?" · 并发流 ":" · Streams ")+streams),
      "gauge activity "+label);
    ok(dial.includes(sessions||streams?(zh?"工作中":"Working"):(zh?"待命":"Idle")), "gauge distinguishes active work from idle "+label);
  }
}

// ============ 1) 厂商与别名 ============
eq(vendors.VENDORS.length, 17, "17 vendors defined");
const vendorCases = [
  ["claude-opus-4-5", "anthropic", "anthropic"],
  ["claude-sonnet-4-5-20250929", "", "anthropic"],
  ["deepseek-v4.1-flash", "opencode-go", "deepseek"],
  ["DeepSeek-R1", "", "deepseek"],
  ["gemini-3-pro-preview", "google", "google"],
  ["gemma-3-27b", "", "google"],
  ["glm-5.3-flash", "", "zhipu"],
  ["glm-5.4", "account:bigmodel-individual-coding-plan", "zhipu"],
  ["gpt-6.3-astra", "codex", "openai"],
  ["o3-mini", "", "openai"],
  ["gpt-oss-120b", "", "openai"],
  ["grok-4", "xai", "xai"],
  ["hunyuan-turbos-latest", "tencent", "tencent"],
  ["jev-1", "", "jev"],
  ["kimi-k2-thinking", "moonshot", "moonshot"],
  ["kimi-for-coding", "", "moonshot"],
  ["llama-4-scout", "meta", "meta"],
  ["meta-llama/Llama-3.3-70B", "", "meta"],
  ["MiniMax-M2", "minimax", "minimax"],
  ["abab6.5s-chat", "", "minimax"],
  ["mistral-large-latest", "mistral", "mistral"],
  ["codestral-25.08", "", "mistral"],
  ["sonar-pro", "perplexity", "perplexity"],
  ["qwen3.6-max", "dashscope", "alibaba"],
  ["Qwen/Qwen3-235B", "openrouter", "alibaba"],
  ["qwq-32b", "", "alibaba"],
  ["rwkv-7-g1", "", "rwkv"],
  ["doubao-seed-1.6", "bytedance", "bytedance"],
  ["seed-oss-36b", "volcengine", "bytedance"],
  ["ernie-4.5-turbo", "baidu", "baidu"],
  ["wenxin-4.5", "", "baidu"],
];
for (const [modelId, provider, want] of vendorCases) {
  const v = vendors.resolveVendor(modelId, provider);
  eq(v?.id ?? null, want, `resolveVendor(${modelId}, ${provider || "-"}) → ${want}`);
}
eq(vendors.resolveVendor("totally-unknown-model-xyz", "some-gateway"), null, "unknown model/provider → null");
eq(vendors.resolveVendor("claude-any", "openrouter")?.id ?? null, "anthropic", "gateway provider falls back to model");
// 上游 17 个角色包 id → 厂商
for (const packId of ["claude", "deepseek", "gemini", "glm", "gpt", "grok", "hunyuan", "jev", "kimi", "llama", "minimax", "mistral", "perplexity", "qwen", "rwkv", "seed", "wenxin"]) {
  const v = vendors.vendorForPack({ id: packId, vendors: [] });
  ok(!!v && v.packId === packId, `vendorForPack(${packId}) → ${v?.id}`);
}
// 用本机真实 manifest 核对 17 个包 vendors 映射（若目录存在）
const charsDir = process.env.AGENTHUD_CHARACTERS || path.join(os.homedir(), ".agenthud", "characters");
if (fs.existsSync(charsDir)) {
  let mapped = 0;
  let total = 0;
  for (const dir of fs.readdirSync(charsDir)) {
    const mf = path.join(charsDir, dir, "manifest.json");
    if (!fs.existsSync(mf)) continue;
    const m = JSON.parse(fs.readFileSync(mf, "utf8"));
    total++;
    const v = vendors.vendorForPack({ id: m.id, vendors: m.vendors || [] });
    if (v && v.packId === m.id) mapped++;
    const byVendor = (m.vendors || []).map((pv) => vendors.VENDORS.find((x) => x.manifestVendors.includes(String(pv).toLowerCase()))?.packId);
    if (m.vendors?.length) ok(byVendor.every((x) => x === m.id), `real manifest ${m.id} vendors ${JSON.stringify(m.vendors)} map back to ${m.id}`);
  }
  eq(mapped, total, `real local manifests mapped (${mapped}/${total})`);
} else {
  console.log("SKIP AgentHUD library (directory not found)");
}

// ============ 2) 角色选择 ============
const mkPack = (id, vendorList) => ({
  id, dir: "C:/x/" + id, origin: "agent-speed",
  name: { "zh-Hans": id + "娘", en: id + "-chan" }, vendors: vendorList, accent: "#123456",
  artist: null, license: null, packVersion: 4, poses: ["idle", "cruise", "boost", "overdrive", "redline"], states: [], previewPath: null,
});
const packs = [
  mkPack("gpt", ["openai"]), mkPack("claude", ["anthropic"]), mkPack("deepseek", ["deepseek"]),
  mkPack("qwen", ["alibaba"]), mkPack("kimi", ["moonshot"]), mkPack("jev", []),
];
const mkSnap = (models) => ({
  ts: 1, windowMs: 6000, totalTps: models.reduce((a, m) => a + m.tps, 0), estimated: false,
  activeStreams: 1, activeSessions: 1, models,
  performance: { ttftAvgMs: null, ttftMinMs: null, ttftSamples: 0, activeRequests: 0, activeSessions: 0, peakModelTps: null },
  today: null, quota: null,
});
const gptModel = { modelId: "gpt-6.3-astra", provider: "codex", source: "codex", tps: 46, measuredTps: 46, estimatedTps: 0, estimated: false, streams: 2, sessions: 1, lastEndMs: 1, ttftMs: 400, generation: true };
const dsModel = { modelId: "deepseek-v4.1-flash", provider: "opencode-go", source: "dsh", tps: 119, measuredTps: 64, estimatedTps: 55, estimated: true, streams: 3, sessions: 2, lastEndMs: 1, ttftMs: 300, generation: true };
const snap = mkSnap([dsModel, gptModel]);
const custom = mkPack("my-gpt", ["openai"]);
eq(model.selectCharacter([...packs,custom], snap, custom.id).pack?.id, custom.id, "custom same-vendor pack can be pinned");
ok(model.pinOptions([...packs,custom]).some(o => o.value === custom.id), "custom same-vendor pack has its own option");
eq(model.selectCharacter([],mkSnap([]),null).vendor.packId, "gpt", "clean install uses GPT when idle");
eq(model.selectCharacter([],snap,null).vendor.packId, "deepseek", "fresh install targets the fastest vendor");
const newVendor = { ...vendors.AGENT_VENDOR, id:"new-model", packId:"new-model", aliases:["nextgen"] };
const remoteVendors = [...vendors.VENDORS, newVendor];
const newSnap = mkSnap([{...dsModel,modelId:"nextgen-3",provider:"gateway"}]);
eq(model.selectCharacter([],newSnap,null,null,remoteVendors).vendor.packId,"new-model","new alias targets an uninstalled pack");
eq(model.selectCharacter([],snap,"new-model",null,remoteVendors).vendor.packId,"new-model","pin new remote ID before downloading");
const localNew = mkPack("new-model",[]);
eq(model.selectCharacter([localNew],newSnap,null,null,remoteVendors).pack,localNew,"new pack resolves after install");
eq(model.pinOptions([localNew],remoteVendors).filter(o=>o.value==="new-model").length,1,"single pin option after install");
eq(model.selectCharacter([localNew],snap,"new-model",null,vendors.VENDORS).pack,localNew,"delisting preserves local pin");
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/src/speed_hud/catalog.json"),"utf8"));
eq(catalog.map(p=>p.id).sort().join(","), vendors.VENDORS.map(v=>v.packId).sort().join(","), "all 17 vendors have verified download metadata");

for (const locale of ["zh", "en"]) {
  const {cards, thanks} = renderCredits(locale, []);
  eq(cards.length, 17, locale+" credits before downloading");
  ok(cards.every((card,i) => card.includes('href="'+catalog[i].artist.url+'"') && card.includes("ZipZipPipe")), locale+" individual art links");
  eq(cards.filter(card => card.includes("CC BY-NC-SA")).length, 1, locale+" only one CC pack");
  const deep = cards[catalog.findIndex(p=>p.id==="deepseek")];
  ok(deep.includes("上善无形") && deep.includes('href="https://creativecommons.org/licenses/by-nc-sa/4.0/"'), locale+" original designer and license link");
  ok(thanks.includes("ZipZipPipe") && thanks.includes("zoefix") && thanks.includes("github.com/zoefix/agent-speed"), locale+" project credits");
  const installed = renderCredits(locale, [{id:"gpt", origin:"agenthud",artist:"New artist",license:"Updated terms"}]).cards;
  ok(installed.length===17 && installed[0].includes("Updated terms") && installed[0].includes("New artist"), locale+" installed manifest takes precedence");
  const own = renderCredits(locale, [{id:"gpt",origin:"extra",artist:{name:"Custom",url:"javascript:alert(1)"},license:null}]).cards;
  ok(own.length===18 && own[0].includes("Custom") && !own[0].includes("href=") && !own[0].includes("ZipZipPipe"), locale+" custom credits stay separate and safe");
}

let c = model.selectCharacter(packs, snap, null);
eq(c.pack?.id, "deepseek", "auto selects pack of fastest model vendor");
eq(c.vendor.id, "deepseek", "auto vendor = fastest vendor");
eq(c.pinned, false, "auto not pinned");
c = model.selectCharacter(packs, snap, "openai");
eq(c.pack?.id, "gpt", "pin vendor openai → gpt pack even if not fastest");
eq(c.pinned, true, "pin marks pinned");
c = model.selectCharacter(packs, snap, "claude");
eq(c.pack?.id, "claude", "pin vendor claude → claude pack");
c = model.selectCharacter(packs, snap, "qwen");
eq(c.pack?.id, "qwen", "pin vendor qwen (alibaba) → qwen pack");
c = model.selectCharacter(packs, snap, "jev");
eq(c.pack?.id, "jev", "pin jev → local jev pack with empty manifest vendors");
c = model.selectCharacter(packs, snap, "mistral");
eq(c.pack, null, "pin vendor without local pack → no pack");
eq(c.vendor.id, "mistral", "missing pack keeps the download target");
c = model.selectCharacter(packs, mkSnap([]), null, vendors.getVendor("mistral"));
eq(c.pack, null, "idle + lastVendor mistral (no pack) → fallback");
eq(c.vendor.id, "mistral", "idle keeps lastVendor");
c = model.selectCharacter(packs, mkSnap([]), null, vendors.getVendor("google"));
eq(c.vendor.id, "google", "idle keeps lastVendor google even without pack");
c = model.selectCharacter(packs, mkSnap([]), null, null);
eq(c.vendor.id, "openai", "idle with no history selects GPT");
c = model.selectCharacter(packs, mkSnap([{ ...dsModel, modelId: "unknown-xyz", provider: "mystery-gateway" }]), null);
eq(c.pack?.id, "gpt", "unknown model uses GPT");
eq(c.vendor.id, "openai", "default download target is GPT");
eq(model.fastestVendor(mkSnap([])), null, "no active model → no fastest vendor");
eq(model.fastestModel(snap)?.modelId, "deepseek-v4.1-flash", "fastest model picked by tps");
// pin options cover 17 vendors + unmapped packs
const opts = model.pinOptions([...packs, mkPack("mystery", ["unknownvendor"])]);
eq(opts.filter((o) => o.vendor).length, 17, "pin options include 17 vendors");
eq(opts.filter((o) => !o.vendor).map((o) => o.value).join(","), "mystery", "unmapped packs appear as extra pin options");

// ============ 3) 档位 / 防抖 / 平滑 / 回退 ============
eq(model.bandForTps(0, true), "idle", "tps 0 → idle");
eq(model.bandForTps(10, false), "idle", "inactive → idle even with tps");
eq(model.bandForTps(0.74, true), "idle", "0.74 → idle");
eq(model.bandForTps(0.75, true), "cruise", "0.75 → cruise");
eq(model.bandForTps(27.9, true), "cruise", "27.9 → cruise");
eq(model.bandForTps(28, true), "boost", "28 → boost");
eq(model.bandForTps(80, true), "overdrive", "80 → overdrive");
eq(model.bandForTps(170, true), "redline", "170 → redline");
eq(model.pickAvailablePose(["idle", "boost", "redline"], "overdrive"), "boost", "missing pose falls back to nearest lower band");
eq(model.pickAvailablePose(["idle", "cruise"], "redline"), "cruise", "redline missing → nearest lower available");
eq(model.pickAvailablePose(["boost", "idle"], "cruise"), "idle", "cruise missing → idle below");
eq(model.pickAvailablePose(["overdrive"], "cruise"), "overdrive", "no lower available → nearest higher");
const dir = new model.PoseDirector("idle");
eq(dir.update("boost", 1000), "idle", "director: first change arms candidate only");
eq(dir.update("boost", 1200), "idle", "director: 200ms < 350ms up-dwell");
eq(dir.update("boost", 1360), "boost", "director: up-dwell 360ms commits");
eq(dir.update("idle", 3000), "boost", "director: down change arms candidate");
eq(dir.update("idle", 3500), "boost", "director: 500ms < 600ms idle/fast-down dwell");
eq(dir.update("idle", 3610), "idle", "director: idle down-dwell 610ms commits (fast idle zero)");
eq(dir.update("idle", 5000), "idle", "director: same target stable");
eq(dir.update("cruise", 5100), "idle", "director: candidate armed");
eq(dir.update("boost", 5300), "idle", "director: target change resets candidate timer");
eq(dir.update("boost", 5460), "idle", "director: 160ms stable still waiting");
eq(dir.update("boost", 5660), "boost", "director: commits after stable 360ms");
const dir2 = new model.PoseDirector("redline");
eq(dir2.update("cruise", 1000), "redline", "director: down candidate armed");
eq(dir2.update("cruise", 1800), "redline", "director: 800ms < 1100ms non-idle down-dwell");
eq(dir2.update("cruise", 2150), "cruise", "director: non-idle down-dwell 1150ms commits");
const sm = new model.SpeedSmoother(300);
{
  const motion = new model.SpeedMotion();
  eq(motion.step(0, 0, 0).delay, null, "idle display does not schedule a frame");
  let now = 60000;
  let step = motion.step(now, 100, 80, "a");
  ok(step.tps > 0 && step.tps < 100, "wakes gradually after idle");
  eq(step.delay, 33, "moving display cap");
  for (let i = 0; step.delay != null && i < 200; i++) {
    now += step.delay;
    step = motion.step(now, 100, 80, "a");
  }
  eq(step.tps, 100, "settles exactly");
  eq(step.delay, null, "steady nonzero speed also sleeps");
  eq(motion.step(now + 1, 100, 0, "a").delay, 100, "independent actor dwell");
  eq(motion.step(now + 601, 100, 0, "a").actorBand, "idle", "actor returns to idle");
  eq(motion.step(now + 602, 0, 0).tps, 0, "immediate idle display");
  eq(motion.step(now + 1202, 0, 0).delay, null, "dwell disarms after idle");
  eq(new model.SpeedMotion().step(0, 180, 0, undefined, true).tps, 180, "preview starts at target");
}
sm.update(120, 100);
ok(sm.value > 0 && sm.value < 120, "smoother approaches target");
const v1 = sm.update(120, 100);
ok(v1 > 30 && v1 < 120, "smoother moves monotonically");
eq(sm.update(0, 16), 0, "smoother idle resets to exactly 0");
eq(sm.value, 0, "smoother value zero after idle");
sm.update(50, 100);
sm.update(0, 16);
eq(sm.value, 0, "smoother drops immediately when target disappears");
eq(model.intensityForTps(0), 0, "intensity(0)=0");
near(model.intensityForTps(200), 1, 1e-9, "intensity(200)=1");
near(model.intensityForTps(50), Math.pow(0.25, 0.72), 1e-9, "intensity monotonic mapping");
eq(model.characterDisplayName(packs[0], vendors.VENDORS[4], "zh"), "gpt娘", "display name zh from pack");
eq(model.characterDisplayName(packs[0], vendors.VENDORS[4], "en"), "gpt-chan", "display name en from pack");
eq(model.characterDisplayName(null, vendors.VENDORS[4], "zh"), "GPT", "display name vendor fallback");

// ============ 4) 格式化 / 账号脱敏 / 词典 ============
eq(fmt.formatTps(0), "0", "formatTps(0)");
eq(fmt.formatTps(9.44), "9.4", "formatTps small 1 decimal");
eq(fmt.formatTps(234.1), "234", "formatTps hundreds rounded");
eq(fmt.formatTokens(1284930), "1.28M", "formatTokens millions");
eq(fmt.formatTokens(999), "999", "formatTokens <1000");
eq(fmt.formatMoney(6.42, "CNY"), "¥6.42", "formatMoney CNY");
eq(fmt.formatMoney(0.893, "USD"), "$0.893", "formatMoney USD small");
eq(fmt.formatMoney(12.3, "EUR"), "€12.30", "formatMoney EUR symbol");
eq(fmt.formatMoney(12.3, "AUD"), "12.30 AUD", "formatMoney unknown currency code fallback");
eq(fmt.formatSeconds(612), "0.61s", "formatSeconds <10s 2 decimals");
eq(fmt.formatMs(612), "612ms", "formatMs <1s");
eq(fmt.formatCountdown(3600_000 + 120_000, 0), "1h02m", "formatCountdown hours");
eq(fmt.formatCountdown(4 * 86400_000 + 7 * 3600_000 + 30_000, 0), "4d7h", "formatCountdown days");
eq(fmt.formatCountdown(30_000, 0), "1m", "formatCountdown minimum 1m");
eq(fmt.modelDisplayName("openai/gpt-6.3-astra"), "gpt-6.3-astra", "modelDisplayName strips channel prefix");
eq(fmt.providerLabel("account:zhipu"), "zhipu", "providerLabel strips account:");
eq(fmt.providerLabel("account:bigmodel-individual-coding-plan"), "bigmodel-individ…", "providerLabel strips account: and truncates long provider");
eq(maskAccountText("alice@example.com"), "al…m", "maskAccountText keeps only first2/last1");
eq(maskAccountText("bob"), "•••", "maskAccountText short all masked");
eq(maskAccountText(""), "", "maskAccountText empty");
eq(Object.keys(speedHud).sort().join("|"), Object.keys(speedHudEn).sort().join("|"), "speedHud zh/en dictionary keys identical");

// ============ 5) rig 纯逻辑 ============
const synth = {
  format: "agent-speed-character", version: 1, name: "synth", canvas: [100, 100],
  atlas: { file: "atlas.png", size: [256, 256] },
  params: [
    { id: "A", min: -1, max: 1, default: 0 },
    { id: "T", min: -50, max: 50, default: 0 },
  ],
  bones: [
    { name: "root", parent: null, pivot: [50, 50] },
    { name: "child", parent: "root", pivot: [60, 50] },
  ],
  drivers: [
    { param: "A", bone: "root", channel: "rotate", keys: [[-1, -90], [0, 0], [1, 90]] },
    { param: "T", bone: "child", channel: "x", keys: [[-50, -10], [50, 10]] },
    { param: "T", bone: "child", channel: "scaleX", keys: [[-50, -0.5], [50, 0.5]] },
  ],
  parts: [
    { name: "tri", tag: "tri", order: 0, influences: 1, vertices: [0, 0, 10, 0, 0, 10], uv: [0, 0, 10, 0, 0, 10], triangles: [0, 1, 2], bones: [0, 0, 1], weights: [1, 1, 1] },
  ],
};
const cr = rig.compileRig(synth);
eq(cr.boneCount, 2, "compileRig bone count");
eq(cr.parts.length, 1, "compileRig parts");
const dv = rig.defaultParams(cr);
const w0 = rig.computeWorld(cr, dv);
// root pivot (50,50), rotate 0 → identity; child local: pivot(60,50), scaleX=1, x=0 → identity so both identity at defaults
near(w0[0], 1, 1e-12, "root identity a"); near(w0[4], 0, 1e-12, "root identity tx");
near(w0[6], 1, 1e-12, "child identity a"); near(w0[10], 0, 1e-12, "child identity tx");
rig.setParam(cr, dv, "A", 0.5); // root rotate +45° around (50,50)
rig.setParam(cr, dv, "T", 25); // child x +5, scaleX +0.25
const w1 = rig.computeWorld(cr, dv);
const rad = Math.PI / 4;
near(w1[0], Math.cos(rad), 1e-12, "root rotate cos");
near(w1[1], -Math.sin(rad), 1e-12, "root rotate -sin b");
near(w1[2], Math.sin(rad), 1e-12, "root rotate sin c");
near(w1[3], Math.cos(rad), 1e-12, "root rotate cos d");
near(w1[4], 50 - (Math.cos(rad) * 50 - Math.sin(rad) * 50), 1e-9, "root pivot-preserving tx");
near(w1[5], 50 - (Math.sin(rad) * 50 + Math.cos(rad) * 50), 1e-9, "root pivot-preserving ty");
// child world = parent ∘ local; child local at pivot(60,50): a=1.25,d=1,tx=60-1.25*60+5=-10,ty=0
const ca = 1.25, ctx = -10, cty = 0;
near(w1[6], w1[0] * ca + w1[1] * 0, 1e-12, "child world a = parent ∘ local");
near(w1[10], w1[0] * ctx + w1[1] * cty + w1[4], 1e-9, "child world tx = parent ∘ local");
const sk = rig.skinPart(cr.parts[0], w1);
// vertex 0 (0,0) on root → rotate(0,0): tx,ty = w1[4],w1[5]
near(sk[0], w1[4], 1e-6, "skin root vertex x");
near(sk[1], w1[5], 1e-6, "skin root vertex y");
// vertex 2 (0,10) on child: local = (0*1.25 + (-10), 10) = (-10, 10); then parent
const px = w1[0] * (0 * ca + ctx) + w1[1] * 10 + w1[4];
const py = w1[2] * (0 * ca + ctx) + w1[3] * 10 + w1[5];
near(sk[4], px, 1e-5, "skin child vertex x");
near(sk[5], py, 1e-5, "skin child vertex y");
// flat-outside clamp: rotate param 99 clamps to max 1 → 90°
const dv2 = rig.defaultParams(cr); dv2[1] = 999; rig.clampParams(cr, dv2);
eq(dv2[1], 50, "clampParams clamps to max");
let threw = false;
try { rig.compileRig({ ...synth, version: 2 }); } catch { threw = true; }
ok(threw, "compileRig rejects unsupported version");
threw = false;
try { rig.compileRig({ ...synth, bones: [{ name: "child", parent: "missing", pivot: [0, 0] }] }); } catch { threw = true; }
ok(threw, "compileRig rejects missing parent bone");

// 与上游 Python 参考实现的数值交叉校验（有本机上游源码 + 带 numpy 的 Python 时启用）
const refDir = process.env.SPEED_HUD_UPSTREAM_REF || "";
const pyExe = process.env.SPEED_HUD_PYTHON || "";
const gptRigPath = path.join(charsDir, "gpt", "poses", "redline", "rig.json");
if (refDir && pyExe && fs.existsSync(path.join(refDir, "rig.py")) && fs.existsSync(gptRigPath)) {
  try {
    const raw = JSON.parse(fs.readFileSync(gptRigPath, "utf8"));
    const ours = rig.compileRig(raw);
    const vals = rig.defaultParams(ours);
    for (const [k, v] of Object.entries({ Breath: 0.7, AngleX: 0.15, AngleZ: -0.2, BodySway: 0.22, HairBack1: 0.3, HairLock1: -0.25, Skirt: 0.2, HairBack2: -0.1, HairLock2: 0.12, SkirtHem: 0.15 })) {
      const idx = ours.paramIndex.get(k);
      if (idx !== undefined) vals[idx] = Math.min(ours.params[idx].max, Math.max(ours.params[idx].min, v));
    }
    const world = rig.computeWorld(ours, vals);
    const pythonCode = [
      "import sys, json",
      "sys.path.insert(0, sys.argv[1])",
      "from rig import Rig",
      "doc = json.load(open(sys.argv[2], encoding='utf-8'))",
      "vals = json.loads(sys.argv[3])",
      "r = Rig(doc)",
      "w = r.bone_matrices(vals)",
      "pose = r.pose(vals)",
      "parts = r.parts",
      "names = [p['name'] for p in parts]",
      "out = {'world': w.tolist(), 'names': names, 'first3': [p[:3].tolist() for p in pose], 'sum': [float(p.sum()) for p in pose], 'ops': r.opacities(vals)}",
      "print(json.dumps(out))",
    ].join("\n");
    const valuesObj = {};
    ours.params.forEach((p, i) => { valuesObj[p.id] = vals[i]; });
    const ref = JSON.parse(execFileSync(pyExe, ["-c", pythonCode, refDir, gptRigPath, JSON.stringify(valuesObj)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
    let maxWorldDiff = 0;
    const bones = ours.boneCount;
    for (let b = 0; b < bones; b++) {
      const W = ref.world[b];
      const o = b * 6;
      const pairs = [[W[0][0], world[o]], [W[0][1], world[o + 1]], [W[1][0], world[o + 2]], [W[1][1], world[o + 3]], [W[0][2], world[o + 4]], [W[1][2], world[o + 5]]];
      for (const [a, bb] of pairs) maxWorldDiff = Math.max(maxWorldDiff, Math.abs(a - bb));
    }
    ok(maxWorldDiff < 1e-6, `rig world matrices match upstream Python reference (${bones} bones, maxDiff=${maxWorldDiff.toExponential(2)})`);
    let maxSkinDiff = 0;
    const segs = [];
    let cursor = 0;
    for (let pi = 0; pi < ours.parts.length; pi++) {
      const part = ours.parts[pi];
      const sk = rig.skinPart(part, world);
      const refPart = ref.first3[pi];
      for (let v = 0; v < Math.min(3, part.vertexCount); v++) {
        maxSkinDiff = Math.max(maxSkinDiff, Math.abs(sk[v * 2] - refPart[v][0]), Math.abs(sk[v * 2 + 1] - refPart[v][1]));
      }
      const sumOurs = sk.reduce((a, b) => a + b, 0);
      segs.push([sumOurs, ref.sum[pi]]);
      const op = rig.partOpacity(part, vals);
      maxSkinDiff = Math.max(maxSkinDiff, Math.abs(op - ref.ops[pi]) * 1); // 数量级同量，仅检查 ≤1e-6
    }
    // float32 权重（GPU 实际上传精度）与参考 numpy float64 的差异在 1e-4 像素量级，属预期精度差
    ok(maxSkinDiff < 5e-4, `rig skinning / opacity matches upstream Python reference (${ours.parts.length} parts, maxDiff=${maxSkinDiff.toExponential(2)})`);
    let maxSumDiff = 0;
    for (const [a, b] of segs) maxSumDiff = Math.max(maxSumDiff, Math.abs(a - b));
    ok(maxSumDiff < 1e-1, `rig full-mesh vertex sum matches reference (maxDiff=${maxSumDiff.toExponential(2)})`);
  } catch (e) {
    failed++;
    console.log("FAIL upstream reference comparison — " + String(e).slice(0, 400));
  }
} else {
  console.log("SKIP upstream Python reference comparison (set SPEED_HUD_UPSTREAM_REF + SPEED_HUD_PYTHON)");
}


// Reproduce the same movement at different display rates without a browser.
if (fs.existsSync(gptRigPath)) {
  const installed = id => {
    const found = fs.existsSync(path.join(charsDir,id));
    if (!found) console.log("SKIP optional character pack "+id);
    return found;
  };
  const data = (id, f) => JSON.parse(fs.readFileSync(path.join(charsDir,id,f),"utf8"));
  // Compare two meshes at the SAME rest coordinate, even if both layers
  // remain connected through the skirt. A silhouette test misses sliding seams.
  function seamError(r, a, b, world) {
    if (!a || !b) return 0;
    const A=rig.skinPart(a,world), B=rig.skinPart(b,world);
    const u=a.vertices, v=b.vertices, tri=b.triangles;
    let worst=0;
    for(let i=0;i<u.length;i+=2) {
      for(let j=0;j<tri.length;j+=3) {
        const s=2*tri[j], t=2*tri[j+1], k=2*tri[j+2];
        const x=u[i]-v[s], y=u[i+1]-v[s+1];
        const ax=v[t]-v[s], ay=v[t+1]-v[s+1], bx=v[k]-v[s], by=v[k+1]-v[s+1];
        const det=ax*by-ay*bx;
        if(!det) continue;
        const h=(x*by-y*bx)/det, l=(y*ax-x*ay)/det;
        if(h<0 || l<0 || h+l>1) continue;
        const diff=d=>A[i+d]-((1-h-l)*B[s+d]+h*B[t+d]+l*B[k+d]);
        worst=Math.max(worst,Math.hypot(diff(0),diff(1)));
        break;
      }
    }
    return worst;
  }
  let scanned=0, corrected=0, maxBefore=0, maxAfter=0, maxShoe=0, frames=0, maxAnimated=0, shared=0;
  for(const id of fs.readdirSync(charsDir)) {
    const poses=path.join(charsDir,id,"poses");
    if(!fs.existsSync(poses)) continue;
    const profile=data(id,"manifest.json").motion;
    for(const pose of fs.readdirSync(poses)) {
      if(!fs.existsSync(path.join(poses,pose,"rig.json"))) continue;
      const r=rig.compileRig(data(id,"poses/"+pose+"/rig.json"));
      scanned++;
      const part=name=>r.parts.find(p=>p.name===name);
      const shoe=part("footwear"), leg=part("legwear");
      const v=rig.defaultParams(r);
      for(const [key,value] of Object.entries({Hip:.65,BodySway:.12,Skirt:.4,SkirtHem:.38,SkirtFlare:.7})) rig.setParam(r,v,key,value);
      let world=rig.computeWorld(r,v);
      const measure=()=>Math.max(...[shoe,leg].flatMap(p=>["topwear","bottomwear"].map(name=>seamError(r,p,part(name),world))));
      const before=r.bones.some(b=>b.name==="foot") ? measure() : 0;
      const binding=stabilizeLegSeams(r);
      const fixed=binding==="independent";
      if(binding==="shared") shared++;
      if(before>3) ok(fixed,id+" "+pose+" severe clothing slide is covered");
      if(fixed) {
        corrected++;
        maxBefore=Math.max(maxBefore,before);
        const after=measure();
        if(after>1 || (id==="gpt" && pose==="boost")) console.log("seam",id,pose,before,after);
        maxAfter=Math.max(maxAfter,after);
      }
      const slide=Math.max(seamError(r,shoe,leg,world),seamError(r,leg,shoe,world));
      if(slide>2) console.log("ankle",id,pose,slide);
      maxShoe=Math.max(maxShoe,slide);
      const motion=new CharacterMotion(profile);
      for(let f=1;f<=30;f++) {
        motion.update(r,v,pose,pose==="sleepy"?0:1,.1);
        if(f%3) continue;
        const sample=v.slice();
        if(f<=9 && !profile?.seated) applyTurn(r,sample,f/15);
        world=rig.computeWorld(r,sample);
        const error=Math.max(seamError(r,shoe,leg,world),seamError(r,leg,shoe,world),fixed?measure():0);
        maxAnimated=Math.max(maxAnimated,error);
        if(error>2) console.log("dynamic seam",id,pose,f,error);
        frames++;
      }
    }
  }
  console.log("ankle audit",{scanned,corrected,shared,maxBefore,maxAfter,maxShoe,frames,maxAnimated});
  ok(maxAnimated<2, "animated ankle seams stay within two source pixels");
  ok(maxAfter<1, "independent leg layers stay aligned with overlapping clothing");
  ok(maxShoe<2, "shoe and leg layers stay aligned");
  function play(id, pose, hz, profile, seconds=6) {
    const r=rig.compileRig(data(id,"poses/"+pose+"/rig.json"));
    stabilizeLegSeams(r);
    const v=rig.defaultParams(r);
    const motion=new CharacterMotion(profile);
    const read=k=>v[r.paramIndex.get(k)] ?? 0;
    const trace=[];
    let top=Infinity, bottom=-Infinity;
    for (let f=1;f<=seconds*hz;f++) {
      motion.update(r,v,pose,pose==="sleepy"?0:pose==="redline"?1:.65,1/hz);
      const world=rig.computeWorld(r,v);
      if (!world.every(Number.isFinite)) throw new Error("non-finite skeleton "+id);
      if (f%(hz/30)===0) {
        trace.push([read("Hip"),read("BodyAngleZ"),read("HairBack2"),read("SkirtHem"),read("PosY")]);
        for (const part of r.parts) {
          if (rig.partOpacity(part,v)<.02) continue;
          const vertices=rig.skinPart(part,world);
          for (let i=1;i<vertices.length;i+=2) {
            top=Math.min(top,vertices[i]);
            bottom=Math.max(bottom,vertices[i]);
          }
        }
      }
    }
    const span=index=>Math.max(...trace.map(row=>row[index]))-Math.min(...trace.map(row=>row[index]));
    console.log(id, pose, hz, "mesh vertical limits", Math.round(top), Math.round(bottom), r.canvasH, "hip/hair/skirt ranges", ...[0,2,3].map(i=>span(i).toFixed(2)));
    ok(top > -.07*r.canvasH && bottom < 1.07*r.canvasH, id+" "+pose+" stays within overscan");
    return {trace,span};
  }
  for (const id of ["gpt","deepseek"].filter(installed)) {
    const r=rig.compileRig(data(id,"poses/boost/rig.json"));
    ok(canTurn(r),id+" has a driven spin bone");
    const widthAt=t=>{
      const v=rig.defaultParams(r);
      applyTurn(r,v,t);
      const world=rig.computeWorld(r,v);
      let left=Infinity,right=-Infinity;
      for (const part of r.parts) {
        if (rig.partOpacity(part,v)<.02) continue;
        const vertices=rig.skinPart(part,world);
        for (let i=0;i<vertices.length;i+=2) {
          left=Math.min(left,vertices[i]);
          right=Math.max(right,vertices[i]);
        }
      }
      return right-left;
    };
    const normal=widthAt(0);
    const edge=widthAt(.2);
    ok(edge>normal*.05 && edge<normal*.13,id+" remains visible at narrowest frame");
    near(widthAt(.19999),edge,normal*.002,id+" continuous width through swap");
    near(widthAt(.7),normal,.001,id+" neutral after landing");
  }
  const gpt=data("gpt","manifest.json").motion;
  const a=play("gpt","overdrive",60,gpt);
  const b=play("gpt","overdrive",30,gpt);
  ok(a.trace.every((row,i)=>row.every((v,j)=>Math.abs(v-b.trace[i][j])<1e-6)), "motion agrees at 30 and 60 fps");
  ok(a.span(0)>.65 && a.span(2)>.1 && a.span(3)>.05, "hips and trailing joints move");
  ok(a.trace.reduce((sum,[hip,chest])=>sum+hip*chest,0)<0, "shoulder and pelvis counter-rotate");
  const sleep=play("gpt","sleepy",30,gpt);
  ok(sleep.span(0)===0 && sleep.span(4)===0,"resting character stays grounded");
  if (installed("wenxin")) {
    const seated=play("wenxin","boost",30,data("wenxin","manifest.json").motion);
    ok(seated.span(0)===0 && seated.span(4)===0,"seated pack has no hip travel or bounce");
  }
  for(const id of ["gpt","deepseek","seed","gemini","claude"].filter(installed)) {
    const profile=data(id,"manifest.json").motion;
    const active=play(id,"redline",30,profile);
    ok(active.span(0)>.2,"high speed has lateral movement: "+id);
  }
}

console.log(`\nspeed-hud logic tests: ${passed} passed, ${failed} failed`);
fs.rmSync(TMP, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
