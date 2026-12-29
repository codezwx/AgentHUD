// All tools operate on the explicitly supplied text only.
export const actions = {
  JSON:["格式化","压缩","校验"],
  时间:["转换","当前时间"],
  Base64:["编码","解码"],
  URL:["编码","解码"],
  UUID:["生成一个","生成十个"],
  颜色:["转换"],
  文本:["去重","去空行","去首尾空白","升序","降序"],
  差异:["逐行比较"],
  正则:["查找匹配"],
  Cron:["下次执行"],
  Markdown:["预览"],
} as const;
export type Tool = keyof typeof actions;
export const examples:Record<Tool,string> = {
  JSON:'{"ok":true,"id":9007199254740993}', 时间:"1700000000", Base64:"你好，AgentHUD",
  URL:"开发 工具/1", UUID:"", 颜色:"#409EFF", 文本:"a\nb\na\n\nc", 差异:"第一行\n第二行",
  正则:"AgentHUD 2026", Cron:"30 9 * * 1-5", Markdown:"# 标题\n- 第一项\n- 第二项\n\n\`code\`",
};

function json(text:string,action:number) {
  JSON.parse(text);
  if(action===2) return "JSON 格式正确";
  // Retain number lexemes and duplicate keys, even for IDs exceeding Number.MAX_SAFE_INTEGER.
  const tokens=text.match(/"(?:\\.|[^"\\])*"|[^\s"{}\[\],:]+|[{}\[\],:]/g) ?? [];
  if(action===1)return tokens.join("");
  let depth=0, out="";
  const newline=()=>"\n"+"  ".repeat(depth);
  for(let i=0;i<tokens.length;i++) {
    const x=tokens[i];
    if(x==="{"||x==="["){
      out+=x;
      if(tokens[i+1]==="}"||tokens[i+1]==="]"){out+=tokens[++i];continue;}
      if(++depth>96)throw Error("嵌套过深，请使用压缩或校验");
      out+=newline();
    } else if(x==="}"||x==="]"){depth--;out+=newline()+x;}
    else out+=x===","?","+newline():x===":"?": ":x;
    if(out.length>1000000)throw Error("结果超过 100 万字符");
  }
  return out;
}

function clock(value:string) {
  if(!/^-?\d{1,10}$|^-?\d{13}$|^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(value))
    throw Error("请输入秒、13 位毫秒或 ISO 日期时间");
  if(value[4]==="-") {
    const [y,m,d]=value.slice(0,10).split("-").map(Number);
    const calendar=new Date(0);
    calendar.setUTCFullYear(y,m-1,d);
    if(calendar.getUTCFullYear()!==y || calendar.getUTCMonth()!==m-1 || calendar.getUTCDate()!==d)
      throw Error("日期不存在");
  }
  const date=/^-?\d+$/.test(value)
    ? new Date(Number(value)*(/^-?\d{13}$/.test(value)?1:1000))
    : new Date(value.length===10 ? value+"T00:00" : value.replace(" ","T"));
  if(!Number.isFinite(date.getTime()))throw Error("无效时间");
  return ["本地  "+date.toLocaleString(),"UTC   "+date.toISOString(),
    "秒    "+Math.floor(date.getTime()/1000),"毫秒  "+date.getTime()].join("\n");
}

function color(value:string) {
  const hex=value.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  const components=value.match(/^rgb\(([^()]+)\)$/i)?.[1]??value;
  const parts=components.match(/^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$/i);
  const rgb=hex ? (hex.length===3 ? hex.split("").map(c=>c+c) : hex.match(/../g)!).map(c=>parseInt(c,16))
    : parts?.slice(1).map(Number);
  if(!rgb || rgb.some(v=>v>255))throw Error("请输入 HEX 或 RGB，例如 #409eff 或 64,158,255");
  const [r,g,b]=rgb.map(c=>c/255), max=Math.max(r,g,b), min=Math.min(r,g,b), l=(max+min)/2, d=max-min;
  const h=d===0?0:max===r?(g-b)/d:max===g?2+(b-r)/d:4+(r-g)/d;
  const s=d===0?0:d/(1-Math.abs(2*l-1));
  return "#"+rgb.map(c=>c.toString(16).padStart(2,"0")).join("").toUpperCase()+"\nrgb("+rgb.join(", ")+")\nhsl("+
    Math.round((h*60+360)%360)%360+", "+Math.round(s*100)+"%, "+Math.round(l*100)+"%)";
}

function cron(value:string,now:number) {
  const fields=value.split(/\s+/);
  if(fields.length!==5)throw Error("需要五段 Cron（分 时 日 月 星期）");
  const sets=fields.map((field,i)=>{
    const min=[0,0,1,1,0][i], max=[59,23,31,12,7][i];
    const list=new Set<number>();
    for(const item of field.split(",")){
      const m=/^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(item);
      if(!m || (m[1]==="*" && m[2]))throw Error("仅支持数字、*、范围、列表和步长");
      const start=m[1]==="*"?min:Number(m[1]), end=m[2]?Number(m[2]):m[1]==="*"||m[3]?max:start;
      const step=Number(m[3]??1);
      if(start<min||start>end||end>max||!Number.isSafeInteger(step)||step<1) throw Error("第 "+(i+1)+" 段超出范围");
      for(let n=start;n<=end;n+=step)list.add(i===4&&n===7?0:n);
    }
    return list;
  });
  const [minutes,hours,days,months,week]=sets;
  const day=new Date(now), results:string[]=[];
  const sorted=(s:Set<number>)=>[...s].sort((a,b)=>a-b);
  const hh=sorted(hours), mm=sorted(minutes);
  day.setHours(0,0,0,0);
  for(let i=0;i<366*9;i++,day.setDate(day.getDate()+1)){
    const dom=days.has(day.getDate()), dow=week.has(day.getDay());
    if(!months.has(day.getMonth()+1) || !(fields[2].startsWith("*")||fields[4].startsWith("*")?dom&&dow:dom||dow))continue;
    for(const h of hh)for(const m of mm){
      const t=new Date(day);t.setHours(h,m,0,0);
      if(t.getTime()<=now||t.getHours()!==h)continue;
      results.push(t.toLocaleString());
      if(results.length===5)return results.join("\n");
    }
  }
  if(!results.length)throw Error("未来九年无匹配时间");
  return results.join("\n");
}

export function transform(tool:Tool,action:number,text:string,other="",now=Date.now()):string {
  const value=text.trim();
  if(text.length+other.length>120000)throw Error("输入请控制在 12 万字符以内");
  switch(tool) {
    case "JSON":return json(text,action);
    case "时间":return clock(action ? new Date(now).toISOString() : value);
    case "URL":return action?decodeURIComponent(text):encodeURIComponent(text);
    case "Base64":{
      if(action)return new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(atob(value),v=>v.charCodeAt(0)));
      let binary="";
      for(const b of new TextEncoder().encode(text))binary+=String.fromCharCode(b);
      return btoa(binary);
    }
    case "UUID":return Array.from({length:action?10:1},()=>crypto.randomUUID()).join("\n");
    case "颜色":return color(value);
    case "文本":{
      const a=text.split(/\r?\n/);
      if(action===0)return [...new Set(a)].join("\n");
      if(action===1)return a.filter(x=>x.trim()).join("\n");
      if(action===2)return a.map(x=>x.trim()).join("\n");
      const collator=new Intl.Collator("zh",{numeric:true});
      return a.sort((x,y)=>(action===3?1:-1)*collator.compare(x,y)).join("\n");
    }
    case "差异":{
      const a=text.split(/\r?\n/), b=other.split(/\r?\n/), diff=[];
      for(let i=0;i<Math.max(a.length,b.length);i++){
        if(a[i]===b[i])continue;
        if(i<a.length)diff.push("- "+(i+1)+"  "+a[i]);
        if(i<b.length)diff.push("+ "+(i+1)+"  "+b[i]);
        if(diff.length>1000)throw Error("差异过多，请分段比较");
      }
      return diff.join("\n")||"内容相同";
    }
    case "Cron":return cron(value,now);
    case "Markdown":if(text.split("\n").length>500)throw Error("最多预览 500 行");return text;
    case "正则":throw Error("请在独立线程中运行匹配");
  }
}
