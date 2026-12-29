import { useEffect, useRef, useState } from "react";
import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { AnalysisSelect } from "../AnalysisSelect";
import { useI18n } from "../../i18n";
import { sourceLabelOf } from "./model";
import { matchesSource, type Detected } from "./planDetection";
import type { Plan } from "./SubscriptionBook";
import { readBill, type Bill } from "./receipt";
import { MAX_RECEIPT, readFile } from "./receiptFile";

export function ReceiptImport({rows,plans,busy,fill,edit}:{
  rows:Detected[]; plans:Plan[]; busy:boolean;
  fill:(row:Detected,bill:Bill)=>void; edit:(plan:Plan|undefined,bill:Bill)=>void;
}) {
  const zh=useI18n().locale==="zh";
  const tr=(cn:string,en:string)=>zh?cn:en;
  const [open,setOpen]=useState(false);
  const [bill,setBill]=useState<Bill>();
  const [target,setTarget]=useState("");
  const [status,setStatus]=useState<"reading"|"failed"|"none">("none");
  const serial=useRef(0);
  const box=useRef<HTMLDivElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const candidates=(b:Bill)=>[
    ...rows.filter(r=>!b.provider || r.provider===b.provider).map(r=>({
      value:"row"+r.key, label:tr("草稿","Draft")+" · "+(r.accountNumber?"#"+r.accountNumber+" · ":"")+r.label,row:r,plan:undefined})),
    ...plans.filter(p=>!b.provider || (p.tracking?p.tracking.provider===b.provider:matchesSource(p,b.provider))).map(p=>({
      value:"plan"+p.id+":"+p.revision,label:tr("更新","Update")+" · "+p.label,plan:p,row:undefined})),
  ];
  const options=bill?candidates(bill):[];
  const selected=options.find(o=>o.value===target);
  const reset=()=>{serial.current++;setBill(undefined);setTarget("");setStatus("none");};
  async function parse(source:string | Blob | Promise<Blob>) {
    reset();
    const token=serial.current;
    setStatus("reading");
    try {
      const text=typeof source==="string"?source:await readFile(await source);
      if (token!==serial.current) return;
      const found=readBill(text);
      if (!found) throw Error("unknown");
      const list=candidates(found);
      setBill(found);
      // Match only an explicit account line, never a name mentioned in the footer.
      const names=[...text.matchAll(/^\s*(?:account|账号|账户|email|邮箱)\s*[:：]\s*([^\r\n]+)$/gim)];
      const name=names.length===1 ? names[0][1].trim().toLowerCase() : "";
      const matched=names.length ? list.filter(o=>{
        const alias=o.row?.account??o.plan?.label.split(" · ")[1];
        return !!name && alias?.replace(/^OpenCode·/i,"").toLowerCase()===name;
      }) : list;
      if (found.provider && matched.length===1) setTarget(matched[0].value);
      setStatus("none");
    } catch { if(token===serial.current) setStatus("failed"); }
  }
  const receive=useRef(parse);
  receive.current=parse;
  useEffect(()=>{
    if(!open || !isTauri()) return;
    let stopped=false,stop:(()=>void)|undefined;
    void getCurrentWebview().onDragDropEvent(({payload:p})=>{
      if(stopped || p.type!=="drop" || !box.current || p.paths.length!==1) return;
      const r=box.current.getBoundingClientRect(), x=p.position.x/devicePixelRatio,y=p.position.y/devicePixelRatio;
      if(x<r.left || x>r.right || y<r.top || y>r.bottom) return;
      if(!/\.(pdf|png|jpeg|jpg|webp)$/i.test(p.paths[0])) return;
      void receive.current(fetch(convertFileSrc(p.paths[0])).then(r=>{
        if(!r.ok || Number(r.headers.get("content-length"))>MAX_RECEIPT) throw Error("file");
        return r.blob();
      }));
    }).then(fn=>{if(stopped)fn();else stop=fn;}).catch(()=>{});
    return ()=>{stopped=true;stop?.();};
  },[open]);
  const money=(m?:{currency?:string;amount?:string})=>m?.amount ? (m.currency==="usd"?"$":"¥")+m.amount:"—";
  return <div className="db-receipt">
    <button type="button" className="db-linkbtn" aria-expanded={open} onClick={()=>{reset();setOpen(!open);}}>
      {open?tr("收起账单识别","Close receipt"):tr("导入账单","Import receipt")}</button>
    {open && <div ref={box} className="db-receipt__body" onDragOver={e=>e.preventDefault()}
      onDrop={e=>{e.preventDefault();if(e.dataTransfer.files.length===1) void parse(e.dataTransfer.files[0]);}}>
      {!bill ? <>
        <textarea spellCheck={false} aria-label={tr("账单内容","Receipt text")} value=""
          placeholder={tr("在此粘贴账单文字或截图，也可拖入图片或 PDF","Paste receipt text or a screenshot, or drop an image or PDF")}
          onPaste={e=>{
            e.preventDefault();
            void parse(e.clipboardData.files[0]??e.clipboardData.getData("text/plain"));
          }} onChange={()=>{}} />
        <input type="file" ref={input} hidden accept="image/png,image/jpeg,image/webp,application/pdf"
          onChange={e=>{const f=e.target.files?.[0];if(f)void parse(f);e.target.value="";}}/>
        <button type="button" className="db-btn" onClick={()=>input.current?.click()}>{tr("选择账单文件","Choose receipt")}</button>
        <small>{tr("仅在本机识别，原文不保存。每次一份，最大 12 MB，PDF 最多 6 页。","Processed locally. Original discarded. One receipt, up to 12 MB or 6 PDF pages.")}</small>
        {status==="reading" && <span role="status">{tr("正在识别…","Reading…")}</span>}
        {status==="failed" && <span role="alert">{tr("未能识别单份账单，请粘贴含实付金额或续费日的文字。","Paste a single receipt with a paid amount or renewal date.")}</span>}
      </> : <>
        <strong>{bill.provider?sourceLabelOf(bill.provider):tr("平台待确认","Verify provider")} {bill.tier}</strong>
        <dl>{[[tr("原价 / 小计","Original / subtotal"),money(bill.original)],[tr("优惠","Discount"),money(bill.discount)],
          [tr("实付","Paid"),money(bill.fields)],[tr("周期","Cycle"),bill.fields.annual==null?"—":bill.fields.annual?tr("年付","Yearly"):tr("月付","Monthly")],
          [tr("续费 / 到期","Renewal / expiry"),bill.fields.renewal??"—"]].map(([key,v])=><div key={key}><dt>{key}</dt><dd>{v}</dd></div>)}</dl>
        <AnalysisSelect name={tr("账单归属","Receipt destination")} value={selected?.value??(target==="new"?"new":"")}
          options={[{value:"",label:tr("请选择账号或订阅","Choose account or plan")},...options,{value:"new",label:tr("新建手动订阅","New manual plan")}]}
          onChange={setTarget}/>
        <button type="button" className="db-btn" disabled={busy || (!selected && target!=="new")}
          onClick={()=>{
            if(selected?.row) fill(selected.row,bill);
            else edit(selected?.plan,bill);
            reset();setOpen(false);
          }}>{selected?.row?tr("填入草稿","Fill draft"):tr("填入编辑表单","Fill editor")}</button>
        <button type="button" className="db-linkbtn" onClick={reset}>{tr("重新识别","Start over")}</button>
        <small>{tr("只填入识别到的字段。请核对账号、币种和日期，再确认保存。","Only detected fields are filled. Verify the account, currency and date before saving.")}</small>
      </>}
    </div>}
  </div>;
}
