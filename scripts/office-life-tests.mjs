import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import { withDesktopModule } from "./desktop-ssr-loader.mjs";

await withDesktopModule("/src/speed/officeSky.ts", ({officeSky})=>{
  const now = new Date(2026,8,1,12,0).getTime();
  const live = {ok:true, updatedAt:now, temp:18, icon:"rain", isDay:true};
  for(const [icon,weather] of Object.entries({rain:2, snow:3, drizzle:2, fog:7, cloudy:8, thunder:5, storm:5, sun:1})){
    assert.equal(officeSky(6,0,now,{...live,icon}).weather,weather);
  }
  assert.equal(officeSky(6,0,now,{...live,isDay:false}).phase,4);
  assert.equal(officeSky(6,0,now,{...live,sunset:"12:40"}).phase,3);
  assert.equal(officeSky(6,1,now,live).phase,1);
  assert.equal(officeSky(3,0,now,live).weather,3);
  for(const patch of [{ok:false},{stale:true},{updatedAt:0},{icon:"constructor"}]){
    assert.equal(officeSky(6,0,now,{...live,...patch}).live,null);
  }
});
console.log("Office weather passed");
await withDesktopModule("/src/speed/officeModel.ts",({dailyPose,breakPlan,updateRoster})=>{
  const w = {id:"gpt",kind:"output",tps:3,streams:1,since:5000,away:null};
  const [rest] = updateRoster([w],[{...w,kind:"idle",tps:0,streams:0}],9000);
  assert.equal(dailyPose(rest,9100,null,0,false,false),"stretch");
  assert.equal(dailyPose(rest,56000,null,0,true,false),"nap");
  assert.equal(dailyPose(rest,56000,null,2,true,false),"pause");
  assert.equal(dailyPose(w,56000,null,1,true,false),"work");
  assert.equal(dailyPose(rest,56000,null,1,true,true),"pause");
  assert.equal(breakPlan("gpt",0,false,0,1).kind,"coffee");
  assert.equal(breakPlan("gpt",0,true,1,2).kind,"duo");
  assert.equal(breakPlan("gpt",0,false,0,4).kind,"sofa");
});
console.log("Office routine passed");
await withDesktopModule("/src/speed/Upstairs.tsx",({occupants,areas})=>{
  const idle={id:"worker",tps:0,streams:0};
  const working={...idle,id:"active",taskActive:true};
  const all=[idle,working];
  assert.equal(areas.length,5);
  assert.deepEqual(occupants(all,1,0),[idle]);
  assert.deepEqual(occupants(all,2,0),[working]);
  assert.equal(occupants(all,3,0).length+occupants(all,4,0).length,1);
  assert.notEqual(occupants(all,3,0).length,occupants(all,3,60000).length);
});
console.log("Office upstairs passed");
await withDesktopModule("/src/speed/outfit.ts",({look,saveLook,customLook,suit,defaultLook})=>{
  globalThis.localStorage={getItem:()=>'{ "color":999 }',setItem:()=>{}};
  try{
    assert.deepEqual(look("gpt"),defaultLook);
    saveLook("gpt",{extra:"dir"});
    assert.equal(customLook("gpt",[]),undefined);
    assert.equal(customLook("gpt",[{origin:"extra",dir:"dir",id:"local"}]).id,"local");
    assert.equal(look("claude").extra,"");
    assert.equal(suit("gpt"),0);
    globalThis.localStorage.getItem=()=>JSON.stringify({extra:"",color:4});
    assert.equal("color" in look("kimi"),false);
    globalThis.localStorage.getItem=()=>JSON.stringify({extra:"",color:5,style:3});
    assert.equal(suit("seed"),3);
    assert.equal(suit("kimi"),0);
    for(const style of [1,2,3,4,5,6]){
      saveLook("gpt",{extra:"",style});
      assert.equal(suit("gpt"),style);
      assert.equal(suit("claude"),0);
    }
    saveLook("gpt",{extra:"dir",style:2});
    assert.equal(suit("gpt"),0);
    saveLook("gpt",{style:9,extra:""});
    assert.equal(suit("gpt"),0);
    saveLook("gpt",defaultLook);
    assert.equal(suit("gpt"),0);
  } finally {delete globalThis.localStorage;}
});
console.log("Wardrobe passed");
const sheets=JSON.parse(readFileSync(new URL("../src/speed/officeSheets.json",import.meta.url)));
await withDesktopModule("/src/speed/rig/dressRig.ts",async ({tailor})=>{
  const {CharacterMotion}=await withDesktopModule("/src/speed/rig/motion.ts",m=>m);
  const {stabilizeLegSeams}=await withDesktopModule("/src/speed/rig/legSeams.ts",m=>m);
  await withDesktopModule("/src/speed/rig/rigModel.ts",({compileRig,computeWorld,defaultParams,skinPart})=>{
    // Compare the skinned legs to the opaque part of the pencil skirt.
    // A valid mesh and a nonempty texture alone don't catch floating legs.
    const wide=new Set(["gpt/overdrive","gemini/redline","grok/overdrive",
      "minimax/redline","mistral/boost","perplexity/overdrive","claude/overdrive"]);
    function checkOpening(rig,dress,limbs,id,pose) {
      const motion=new CharacterMotion();
      const values=defaultParams(rig);
      const edge=[];
      for(let i=0;i<dress.vertexCount;i++){
        const u=dress.uv[2*i]-rig.atlasW-6, v=dress.uv[2*i+1];
        if(v>=577 && v<=593 && Math.abs(u-256)<80)edge.push(i);
      }
      assert.ok(edge.length>=5,`${id} has no visible skirt edge`);
      for(const time of [.25,1.8,4.45]){
        motion.update(rig,values,pose,.91,1/60,false,time);
        const world=computeWorld(rig,values);
        const xy=skinPart(dress,world);
        const left=Math.min(...edge.map(i=>xy[2*i])),right=Math.max(...edge.map(i=>xy[2*i]));
        const y=edge.reduce((sum,i)=>sum+xy[2*i+1],0)/edge.length;
        const xs=[];
        for(const limb of limbs){
          const points=skinPart(limb,world);
          for(let i=0;i<points.length;i+=2)if(Math.abs(points[i+1]-y)<23)xs.push(points[i]);
        }
        assert.ok(xs.length,`${id}/${pose} missing legs at hem`);
        // The mesh grid samples the texture in 21 px increments. Allow half
        // a cell on each side when locating the last opaque column.
        const tolerance=(right-left)/12;
        assert.ok(Math.min(...xs)>=left-tolerance && Math.max(...xs)<=right+tolerance,
          `${id}/${pose} exposed seam at ${time}s: legs ${Math.min(...xs)}..${Math.max(...xs)}, skirt ${left}..${right}`);
      }
    }
    const root=new URL("../public/office-rig/",import.meta.url);
    const files=readdirSync(root).filter(file=>file.endsWith(".rig"));
    assert.equal(files.length,17);
    for(const file of files){
      const id=file.split("-")[0];
      const rig=compileRig(JSON.parse(gunzipSync(readFileSync(new URL(file,root)))));
      const original=rig.parts.map(p=>p.name);
      for(let style=1;style<=6;style++){
        const result=tailor(rig,id,"wait",style);
        assert.ok(result && result.bones===rig.bones && result.params===rig.params,id);
        assert.deepEqual(rig.parts.map(p=>p.name),original);
        assert.ok(result.parts.some(p=>p.name==="face" && rig.parts.includes(p)),id);
        assert.ok(!result.parts.some(p=>/^(topwear|bottomwear|handwear)/.test(p.name)),id);
        const limbs=rig.parts.filter(p=>/^(footwear|legwear)/.test(p.name));
        assert.ok(limbs.length && limbs.every(p=>result.parts.includes(p)),id);
        assert.ok(result.parts.some(p=>p.name==="outfit"));
        for(const p of result.parts.filter(p=>p.tag==="wardrobe")){
          assert.ok(p.vertices.every(Number.isFinite),id);
          assert.ok(p.bones.every(n=>n<rig.boneCount));
          assert.ok(p.triangles.every(n=>n<p.vertexCount));
          assert.ok(p.uv.every((v,j)=>v>=0 && v<=(j%2?result.atlasH:result.atlasW)),id);
          for(let i=0;i<p.weights.length;i+=2)assert.ok(Math.abs(1-p.weights[i]-p.weights[i+1])<1e-6);
        }
      }
    }
    const crew=new URL("../public/crew-rig/",import.meta.url);
    const poses=readdirSync(crew).filter(file=>file.endsWith(".rig"));
    assert.ok(poses.length>=17*5);
    for (const file of poses) {
      const [id,,pose]=file.slice(0,-4).split("-");
      const rig=compileRig(JSON.parse(gunzipSync(readFileSync(new URL(file,crew)))));
      stabilizeLegSeams(rig);
      for(let style=1;style<=6;style++) {
        const result=tailor(rig,id,pose,style);
        const dress=result?.parts.findIndex(p=>p.name==="outfit");
        assert.ok(dress>0 && result.parts[dress].vertices.every(Number.isFinite),file);
        const limbs=rig.parts.filter(p=>/^(legwear|footwear)/.test(p.name));
        assert.ok(limbs.length && limbs.every(p=>result.parts.slice(0,dress).includes(p)),file);
        if(id==="minimax" && pose==="boost"){
          const pointing=rig.parts.find(p=>p.name==="handwear.left");
          const hand=result.parts.find(p=>p.name==="hand.left");
          assert.ok(hand && hand.vertices===pointing.vertices && hand.bones===pointing.bones,
            "keep the original pointing hand and animation");
        }
        if(style===2 && wide.delete(id+"/"+pose))checkOpening(rig,result.parts[dress],limbs,id,pose);
      }
    }
    assert.equal(wide.size,0);
    console.log(poses.length*6,"crew and character pose bindings and 21 moving seam checks passed");
  });
});
console.log("17 original rigs and 102 outfit bindings passed");
await withDesktopModule("/src/speed/officeTailoring.ts",({necks,placement})=>{
  assert.deepEqual(Object.keys(necks).sort(),Object.keys(sheets).sort());
  for(const id of Object.keys(sheets)){
    for(const pose of ["office","office-front"]){
      for(const index of sheets[id][pose].frames.keys()){
        for(let style=1;style<=6;style++){
          const p=placement(id,pose,index,style);
          assert.ok(Object.values(p).every(Number.isFinite));
          assert.ok(p.dx>p.l && p.dx<p.l+p.w && p.scale>0 && p.scale<1,id);
          assert.ok(p.x>-60 && p.x<60 && p.y>=20 && p.y<80,id);
        }
      }
    }
  }
});
console.log("All 1632 costume frame registrations passed");
