import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { localDate, type LocalHint } from "./planDetection";

export function CodexExpiry({hint,disabled,onChecked}:{
  hint:LocalHint; disabled:boolean; onChecked:()=>void;
}) {
  const zh=useI18n().locale==="zh";
  const [confirm,setConfirm]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const refresh=async()=>{
    if (!hint.marker || disabled || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const until=await invoke<number>("refresh_codex_subscription",{marker:hint.marker});
      if (!Number.isFinite(until) || until<=Date.now()) throw "missing";
      setMessage((zh ? "已核对套餐到期日 " : "Confirmed access through ")+localDate(until));
    } catch(e) {
      const errors:Record<string,string>=zh ? {
        busy:"请稍后再试，90 秒内仅可刷新一次。", changed:"登录已变更，请重新同步。",
        missing:"本次登录未提供有效到期日，请查看 ChatGPT 账单。",
        not_installed:"未找到受支持的官方 Codex 客户端。", unsupported:"需要使用 ChatGPT 账号登录 Codex。",
        timeout:"核对超时，请稍后检查登录状态。",
      } : {
        busy:"Allow 90 seconds between checks.", changed:"Login changed. Sync again.",
        missing:"No expiry returned. Check ChatGPT billing.",not_installed:"Official Codex client not found.",
        unsupported:"Sign in to Codex with ChatGPT.",timeout:"Check timed out. Check login status later.",
      };
      setMessage(errors[String(e)] ?? (zh ? "核对失败，请检查官方 Codex 客户端登录状态。" : "Check your Codex sign-in."));
    } finally {setBusy(false); setConfirm(false); onChecked();}
  };
  return <div className="db-plans__sync">
    <span>Codex · {hint.until ? (zh ? "套餐到期 " : "Access until ")+localDate(hint.until)
      : (zh ? "暂未返回当前到期日" : "Current expiry unavailable")}
      <small>{confirm
        ? (zh ? "通过官方 Codex 客户端刷新一次登录，可能需要重新登录。不会更改套餐或付款。" : "Refresh your official Codex login once. You may need to sign in again. No plan or payment changes.")
        : (zh ? "取自官方登录信息，扣款日以 ChatGPT 账单为准。" : "From the official login. Check ChatGPT billing for charge dates.")}</small>
      {message && <small role="status">{message}</small>}
    </span>
    {confirm && <button type="button" className="db-linkbtn" disabled={busy} onClick={()=>setConfirm(false)}>{zh ? "取消" : "Cancel"}</button>}
    <button type="button" className="db-btn" disabled={disabled || busy} onClick={()=>confirm ? void refresh() : setConfirm(true)}>
      {busy ? (zh ? "核对中…" : "Checking…") : confirm ? (zh ? "确认刷新登录" : "Refresh sign-in") : (zh ? "核对到期日" : "Check expiry")}
    </button>
  </div>;
}
