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
await withDesktopModule("/src/speed/outfit.ts",({garment,dyes,look,saveLook,customLook,suit,defaultLook})=>{
  assert.equal(garment("topwear","idle"),1);
  assert.equal(garment("portrait","seated"),2);
  for(const part of ["face","eyelids","neck","front hair","irides.left"]) assert.equal(garment(part,"idle"),0);
  assert.ok(dyes.flat().every(x=>x>=0&&x<=1));
  globalThis.localStorage={getItem:()=>'{ "color":999 }',setItem:()=>{}};
  try{
    assert.equal(look("gpt").color,0);
    saveLook("gpt",{extra:"dir",color:0});
    assert.equal(customLook("gpt",[]),undefined);
    assert.equal(customLook("gpt",[{origin:"extra",dir:"dir",id:"local"}]).id,"local");
    assert.equal(look("claude").extra,"");
    assert.equal(suit("gpt"),0);
    globalThis.localStorage.getItem=()=>JSON.stringify({extra:"",color:4});
    assert.equal(look("kimi").color,4);
    assert.equal(suit("kimi"),0);
    for(const style of [1,2,3]){
      saveLook("gpt",{extra:"",color:2,style});
      assert.equal(suit("gpt"),style);
      assert.equal(suit("claude"),0);
    }
    saveLook("gpt",{extra:"dir",color:0,style:2});
    assert.equal(suit("gpt"),0);
    saveLook("gpt",{style:9,extra:"",color:0});
    assert.equal(suit("gpt"),0);
    saveLook("gpt",defaultLook);
    assert.equal(suit("gpt"),0);
  } finally {delete globalThis.localStorage;}
});
console.log("Wardrobe passed");
await withDesktopModule("/src/speed/rig/costume.ts",({dressMesh,fittings})=>{
  const root=new URL("../public/office-rig/",import.meta.url);
  const files=readdirSync(root).filter(file=>file.endsWith(".rig"));
  assert.equal(files.length,17);
  for(const file of files){
    const id=file.split("-")[0];
    const rig=JSON.parse(gunzipSync(readFileSync(new URL(file,root))));
    const original=rig.parts.map(p=>p.name);
    const mesh=dressMesh(rig,id);
    assert.ok(mesh && fittings[id],id);
    assert.deepEqual(rig.parts.map(p=>p.name),original);
    assert.ok(mesh.vertices.every(Number.isFinite));
    assert.ok(mesh.triangles.every(n=>n<mesh.vertexCount));
    assert.ok(mesh.uv.every(n=>n>=0 && n<=1));
    assert.ok(mesh.bones.every(n=>n<rig.bones.length));
    for(let i=0;i<mesh.vertexCount;i++){
      const row=mesh.weights.slice(i*4,i*4+4);
      assert.ok(row.every(w=>w>=0));
      assert.ok(Math.abs(row.reduce((a,b)=>a+b,0)-1)<1e-6);
    }
  }
  assert.equal(dressMesh({landmarks:{}},"gpt"),undefined);
});
console.log("17 office garment meshes passed");
