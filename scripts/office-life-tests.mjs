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
    for(const style of [1,2,3]){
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
await withDesktopModule("/src/speed/rig/costume.ts",({garmentUV,fittings})=>{
  const root=new URL("../public/office-rig/",import.meta.url);
  const files=readdirSync(root).filter(file=>file.endsWith(".rig"));
  assert.equal(files.length,17);
  for(const file of files){
    const id=file.split("-")[0];
    const rig=JSON.parse(gunzipSync(readFileSync(new URL(file,root))));
    assert.ok(fittings[id],id);
    const snapshot=JSON.stringify(rig.parts);
    let surfaces=0;
    for(const part of rig.parts){
      const uv=garmentUV(rig,part);
      if(!["topwear","bottomwear","neckwear"].includes(part.name)){
        assert.equal(uv,undefined,part.name);
        continue;
      }
      assert.ok(uv && uv.length>0 && uv.length===part.vertices.length,id);
      assert.ok(uv.every(n=>n>=0 && n<=1),id);
      surfaces++;
    }
    assert.ok(surfaces>0,id);
    assert.ok(JSON.stringify(rig.parts)===snapshot,id);
  }
  assert.equal(garmentUV({landmarks:{}},{name:"topwear"}),undefined);
});
console.log("17 original office rigs and cloth coordinates passed");
await withDesktopModule("/src/speed/officeTailoring.ts",({measurements,project})=>{
  const sheets=JSON.parse(readFileSync(new URL("../src/speed/officeSheets.json",import.meta.url)));
  assert.deepEqual(Object.keys(measurements).sort(),Object.keys(sheets).sort());
  for(const id of Object.keys(sheets)){
    for(const pose of ["office","office-front"]){
      for(const index of sheets[id][pose].frames.keys()){
        const tag=[id,pose,index].join("/");
        const {bodice,skirt,u,holes}=project(id,pose,index);
        assert.ok(skirt.length>=2 && u[0]>=0 && u[0]<u[1] && u[1]<=1,tag);
        if(bodice.length) assert.equal(bodice.at(-1)[0],skirt[0][0],tag);
        for(const rows of [bodice,skirt]){
          let last=0;
          for(const [y,l,r] of rows){
            assert.ok(y>last && y<=180 && l<r && l>=-90 && r<=90,tag);
            last=y;
          }
        }
        for(const hole of holes)assert.ok(hole.length>=6 && hole.length%2===0 && hole.every(Number.isFinite),tag);
      }
    }
  }
});
console.log("All walking, cup and sitting contours passed");
