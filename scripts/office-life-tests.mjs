import assert from "node:assert/strict";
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
