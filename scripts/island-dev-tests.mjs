import assert from "node:assert/strict";
import { withDesktopModule } from "./desktop-ssr-loader.mjs";
await withDesktopModule("/src/island/devTools.ts",({transform:t})=>{
  const value='{"a":9007199254740993,"a":"{ a, b }","arr":[null,{},true]}';
  assert.equal(t("JSON",1,t("JSON",0,value)),value);
  assert.throws(()=>t("JSON",2,"{"));
  for(const k of ["Base64","URL"]){
    const input="   你好 + 💻 / \n";
    assert.equal(t(k,1,t(k,0,input)),input);
    assert.throws(()=>t(k,1,"%"));
  }
  assert.match(t("时间",0,"0"),/1970-01-01/);
  assert.match(t("时间",0,"1700000000"),/1700000000000/);
  assert.match(t("时间",0,"1700000000123"),/0123$/);
  assert.throws(()=>t("时间",0,"abc"));
  assert.throws(()=>t("时间",0,"2026-02-29"));
  assert.throws(()=>t("颜色",0,"rgb(2,3,4"));
  assert.equal(new Set(t("UUID",1,"").split("\n")).size,10);
  assert.match(t("颜色",0,"#f00"),/hsl\(0, 100%, 50%\)/);
  assert.throws(()=>t("颜色",0,"0,256,3"));
  assert.equal(t("文本",0,"b\na\nb"),"b\na");
  assert.equal(t("差异",0,"a\nb","a\nc"),"- 2  b\n+ 2  c");
  const d = new Date(2026,8,1,9,30);
  assert.equal(t("Cron",0,"30 9 * * 1-5","",d.getTime()).split("\n")[0],new Date(2026,8,2,9,30).toLocaleString());
  assert.throws(()=>t("Cron",0,"0 0 31 2 *"));
  assert.throws(()=>t("Cron",0,"*/0 * * * *"));
  assert.throws(()=>t("Markdown",0,"\n".repeat(501)));
});
console.log("Developer toolkit conversions passed");
