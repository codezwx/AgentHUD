import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { ocr } from "./receiptFile";

// The worker is bundled locally. No external fonts, document actions or uploads.
export async function pdfText(data:Uint8Array) {
  GlobalWorkerOptions.workerSrc=worker;
  const task=getDocument({data,isEvalSupported:false,useWorkerFetch:false,maxImageSize:16_000_000});
  try {
    const pdf=await task.promise;
    if (pdf.numPages>6) throw Error("pages");
    const result:string[]=[];
    for (let n=1;n<=pdf.numPages;n++) {
      const page=await pdf.getPage(n);
      const content=await page.getTextContent();
      let text=content.items.map(i=>"str" in i ? i.str+(i.hasEOL?"\n":" ") : "").join("");
      if (text.trim().length<12) {
        const base=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:2200/Math.max(base.width,base.height)});
        const canvas=document.createElement("canvas");
        canvas.width=Math.ceil(viewport.width);
        canvas.height=Math.ceil(viewport.height);
        await page.render({canvas,viewport}).promise;
        text=await ocr(canvas);
      }
      result.push(text);
      page.cleanup();
    }
    return result.join("\n");
  } finally { await task.destroy(); }
}
