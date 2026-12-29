import { invoke } from "@tauri-apps/api/core";

export const MAX_RECEIPT = 12 * 1024 * 1024;

export async function ocr(canvas:HTMLCanvasElement) {
  const {width,height}=canvas;
  const pixels=canvas.getContext("2d")!.getImageData(0,0,width,height);
  const packet=new Uint8Array(8+pixels.data.length);
  const header=new DataView(packet.buffer);
  header.setUint32(0,width,true);
  header.setUint32(4,height,true);
  packet.set(pixels.data,8);
  const result=await invoke<{ok:boolean;text:string}>("shot_ocr_pixels",packet);
  return result.ok ? result.text : "";
}

export async function readFile(file:Blob) {
  if (!file.size || file.size>MAX_RECEIPT) throw Error("size");
  const prefix=new Uint8Array(await file.slice(0,12).arrayBuffer());
  if (String.fromCharCode(...prefix.slice(0,5))==="%PDF-") {
    const {pdfText}=await import("./receiptPdf");
    return pdfText(new Uint8Array(await file.arrayBuffer()));
  }
  if (!(prefix[0]===137 && prefix[1]===80 || prefix[0]===255 && prefix[1]===216 ||
      String.fromCharCode(...prefix.slice(8,12))==="WEBP")) throw Error("format");
  const image=await createImageBitmap(file);
  try {
    const scale=Math.min(2,2400/Math.max(image.width,image.height));
    const canvas=document.createElement("canvas");
    canvas.width=Math.round(image.width*scale);
    canvas.height=Math.round(image.height*scale);
    const ctx=canvas.getContext("2d")!;
    ctx.fillStyle="white";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    return await ocr(canvas);
  } finally { image.close(); }
}
