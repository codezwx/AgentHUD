import { invoke } from "@tauri-apps/api/core";
import type { Currency } from "../../types";
import type { GoTier } from "./planDetection";

export type Draft = {
  goTier?:GoTier;
  amount:string; currency:Currency; renewal:string; annual:boolean;
  price:"list" | "receipt" | "manual"; date:"detected" | "receipt" | "manual";
};

// Keep writes ordered across page changes, including clears immediately after edits.
// The only identifier sent back is the native preview's process-local handle.
let pending = Promise.resolve();
export function draftsReady() { return pending; }

export function writeDraft(id:string, draft:Draft | null) {
  const payload = draft && {
    amount:draft.amount.trim(), currency:draft.currency, annual:draft.annual,
    goTier:draft.goTier, price:draft.price, date:draft.date,
    renewal:draft.date==="detected" ? "" : draft.renewal,
  };
  const write = pending.then(()=>{
    if (payload && !/^\d{0,9}(?:\.\d{0,2})?$/.test(payload.amount)) throw Error("invalid amount");
    return invoke<void>("set_subscription_draft", {id,draft:payload});
  });
  pending = write.catch(()=>{});
  return write;
}
