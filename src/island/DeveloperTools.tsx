import { useEffect, useRef, useState } from "react";
import { actions, examples, transform, type Tool } from "./devTools";
import { copyText } from "./api";
import "./devTools.css";

// Keep arbitrary patterns off the island's render thread and bound the output.
const matcher = `onmessage=({data:[pattern,text]})=>{
  try {
    const re=new RegExp(pattern,"gu"), rows=[];
    for(const m of text.matchAll(re)){
      rows.push(m.index+"  "+m[0].slice(0,500));
      if(rows.length===200){rows.push("最多展示 200 项");break;}
    }
    postMessage({out:rows.join("\\n")||"无匹配"});
  } catch {postMessage({error:"正则表达式无效"});}
}`;

function match(pattern:string,text:string,done:(out:string,error:string)=>void) {
  if(!pattern || pattern.length>500 || text.length>120000) throw Error("请输入 1 至 500 字符的正则，原文最多 12 万字符");
  const url=URL.createObjectURL(new Blob([matcher],{type:"text/javascript"}));
  let worker:Worker;
  try { worker=new Worker(url); } finally { URL.revokeObjectURL(url); }
  const timer=window.setTimeout(()=>finish("","匹配超时，已停止"),800);
  function stop(){clearTimeout(timer);worker.terminate();}
  function finish(out:string,error:string){stop();done(out,error);}
  worker.onmessage=e=>finish(e.data.out??"",e.data.error??"");
  worker.onerror=()=>finish("","无法执行匹配");
  worker.postMessage([pattern,text]);
  return stop;
}

function Markdown({text}:{text:string}) {
  return <div className="dev-markdown">{text.split("\n").map((line,i)=>{
    if(/^#{1,3} /.test(line))return <strong key={i}>{line.replace(/^#+ /,"")}</strong>;
    if(line.startsWith("> "))return <blockquote key={i}>{line.slice(2)}</blockquote>;
    return <div key={i}>{line.replace(/^[-*] /,"• ").split("`").map((part,j)=>j%2?<code key={j}>{part}</code>:part)}</div>;
  })}</div>;
}
export function DeveloperTools({onToast}:{onToast:(message:string)=>void}) {
  const [tool,select]=useState<Tool>("JSON");
  const [text,input]=useState(""), [other,second]=useState("");
  const [out,result]=useState(""), [error,fail]=useState("");
  const [busy,wait]=useState(false);
  const cancel=useRef<(()=>void)|null>(null);
  useEffect(()=>()=>cancel.current?.(),[]);
  function reset(){cancel.current?.();cancel.current=null;wait(false);result("");fail("");}
  function run(action:number) {
    reset();
    try {
      if(tool==="正则"){
        cancel.current=match(other,text,(value,err)=>{result(value);fail(err);wait(false);});
        wait(true);
      } else result(transform(tool,action,text,other));
    } catch(e){
      fail(tool==="JSON" && e instanceof SyntaxError ? "JSON 格式错误 "+(e.message.match(/position \d+|line \d+ column \d+/)?.[0]??"") :
        tool==="Base64"?"请输入有效的 UTF-8 文本或 Base64":tool==="URL"?"无效的 URL 编码":e instanceof Error?e.message:"转换失败");
    }
  }
  const dual=tool==="差异"||tool==="正则";
  return <div className="dev-tools">
    <nav aria-label="开发工具">{(Object.keys(actions) as Tool[]).map(k=>
      <button key={k} aria-pressed={tool===k} onClick={()=>{reset();select(k);second("");}}>{k}</button>)}</nav>
    <div className="dev-work">
      {tool!=="UUID" && <div>
        {tool==="正则" && <input aria-label="正则表达式" maxLength={500} placeholder="正则表达式 · 不含 / /，全局匹配" value={other}
          onChange={e=>{reset();second(e.target.value);}}/>}
        <textarea aria-label="输入内容" spellCheck={false} maxLength={120000}
          placeholder={examples[tool]} value={text} onChange={e=>{reset();input(e.target.value);}}/>
        {tool==="差异" && <textarea aria-label="新内容" maxLength={120000} placeholder="粘贴新内容，按相同行号比较"
          value={other} onChange={e=>{reset();second(e.target.value);}}/>}
      </div>}
      <div className="dev-result" aria-live="polite">
        {error ? <p role="alert">{error}</p> : busy ? "匹配中…" :
          tool==="Markdown" && out ? <Markdown text={out}/> :
          <textarea readOnly aria-label="输出结果" value={out} placeholder={tool==="Cron"?"按本地时间预览五段 Cron，最多 5 次":
            tool==="Markdown"?"支持标题、列表、引用和行内代码":"结果显示在这里"}/>}
        {tool==="颜色" && out && <i style={{background:out.slice(0,7)}}/>}
      </div>
    </div>
    <div className="dev-actions">{actions[tool].map((name,i)=>
      <button key={name} disabled={busy} onClick={()=>run(i)}>{name}</button>)}
      <span/>
      {tool!=="UUID" && <button onClick={()=>{reset();input(examples[tool]);if(dual)second(tool==="差异"?"第一行\n修改行":"[0-9]+");}}>示例</button>}
      <button onClick={()=>{reset();input("");second("");}}>清空</button>
      <button disabled={!out} onClick={()=>void copyText(out).then(()=>onToast("已复制"),()=>onToast("复制失败"))}>复制</button>
    </div>
  </div>;
}
