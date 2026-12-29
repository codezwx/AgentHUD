import type { CharacterId } from "./officeModel";
import type { Sheet } from "./officeFrames";
import { art, badge, bodyPage, chairBody, hemLine, hems, locks, motionPage, seams, surface, type Worn } from "./wardrobeArt";

// Original actor sheets, measured relative to the foot pivot at height 180.
// Side x4, back x2, old chair, cup, front x4, approach, bend, lower, seated.
export const necks:Record<CharacterId,[number,number][]>={
  claude:[[10,30],[8,30],[10,30],[7,30],[0,28],[0,28],[9,36],[1,27],[-1,28],[-2,28],[0,28],[-1,28],[-1,30],[-13,31],[-22,37],[5,32]],
  deepseek:[[8,35],[7,35],[9,35],[7,35],[0,36],[0,36],[7,42],[9,32],[2,36],[2,36],[2,36],[1,36],[-3,36],[0,36],[-8,42],[13,41]],
  gemini:[[8,36],[7,36],[8,36],[6,36],[0,37],[0,37],[7,42],[10,34],[4,37],[2,37],[0,37],[1,37],[4,35],[5,39],[-2,42],[-14,45]],
  glm:[[10,31],[8,31],[10,31],[6,31],[0,31],[0,31],[9,36],[8,30],[0,31],[-1,31],[0,31],[1,31],[-4,33],[-12,31],[-12,34],[6,33]],
  gpt:[[8,36],[7,36],[7,36],[8,36],[0,37],[0,37],[7,40],[10,36],[0,37],[0,37],[-1,37],[-1,37],[-3,39],[-13,42],[-15,46],[11,42]],
  grok:[[10,36],[10,36],[10,36],[8,36],[0,35],[0,35],[-7,40],[8,33],[0,35],[0,35],[-1,35],[1,35],[3,35],[-13,39],[-10,41],[11,39]],
  hunyuan:[[12,30],[9,30],[9,30],[7,30],[0,29],[0,29],[-5,35],[8,29],[2,29],[2,29],[0,29],[1,29],[-2,31],[-15,34],[-14,37],[12,35]],
  jev:[[10,35],[10,35],[10,35],[9,35],[0,35],[0,35],[9,41],[5,33],[5,35],[6,35],[2,35],[2,35],[-2,36],[-13,35],[-10,38],[6,36]],
  kimi:[[8,33],[8,33],[8,33],[6,33],[0,34],[0,34],[-6,37],[7,31],[0,34],[-1,34],[0,34],[1,34],[-3,33],[-9,37],[-12,40],[9,39]],
  llama:[[8,39],[6,39],[7,39],[5,39],[0,38],[0,38],[-7,42],[4,36],[0,38],[-2,38],[-1,38],[0,38],[3,42],[-7,40],[-6,45],[9,44]],
  minimax:[[12,36],[13,36],[11,36],[11,36],[0,37],[0,37],[8,42],[9,31],[5,37],[4,37],[0,37],[1,37],[6,35],[9,37],[12,39],[-6,40]],
  mistral:[[12,35],[12,35],[12,35],[10,35],[0,35],[0,35],[7,39],[6,32],[4,35],[3,35],[1,35],[3,35],[9,35],[11,37],[6,41],[-10,39]],
  perplexity:[[10,30],[8,30],[9,30],[8,30],[0,31],[0,31],[-6,37],[4,29],[0,31],[1,31],[-1,31],[0,31],[-4,32],[-21,33],[-18,35],[9,33]],
  qwen:[[10,35],[9,35],[9,35],[8,35],[0,35],[0,35],[-5,40],[7,31],[0,35],[-1,35],[0,35],[1,35],[-4,33],[-14,36],[-11,38],[5,39]],
  rwkv:[[7,37],[6,37],[7,37],[6,37],[0,36],[0,36],[-5,44],[6,34],[0,36],[0,36],[-1,36],[0,36],[-5,36],[-15,39],[-11,43],[9,41]],
  seed:[[14,36],[15,36],[14,36],[14,36],[0,33],[0,33],[10,39],[9,33],[-3,33],[-3,33],[-5,33],[-4,33],[-6,35],[-20,38],[-23,41],[-5,37]],
  wenxin:[[15,51],[14,51],[15,51],[14,51],[0,46],[0,46],[-10,46],[-12,49],[-1,46],[-1,46],[0,46],[-1,46],[-1,43],[0,45],[0,55],[0,42]],
};

// Each row has independent crop, neck and floor markers. The poses have
// different proportions, so the original step selects the drawing AND pivot.
const bounds=[
  [7,289,432,673,843,1014,1194,1390,1585],
  [4,275,407,647,808,988,1184,1382,1585],
];
const columns=[
  [160,374,567,753,932,1114,1337,1503],
  [139,342,543,731,900,1099,1323,1500],
];
const heights=[
  [1,326,318,14,31,55],
  [332,659,649,343,363,390],
  [662,991,976,677,695,717],
  [3,325,316,19,38,56],
  [326,650,637,337,361,382],
  [651,991,976,662,683,712],
];
export function placement(id:CharacterId,facing:Sheet["pose"],index:number,style:Worn){
  const k=index+(facing==="office-front"?8:0);
  const [x,y]=necks[id][k];
  const chair=id==="wenxin";
  const cell=chair?7:[0,1,2,1,3,3,7,4,5,5,5,5,5,6,7,7][k];
  const row=style-1,page=style>3?1:0;
  const [a,b,base,collar,lean,sit]=heights[row];
  const top=cell===7?sit:cell===6?lean:collar;
  const dx=columns[page][cell];
  const l=bounds[page][cell],r=bounds[page][cell+1];
  const scale=(178-y+3)/(base-top);
  return {x,y,cell,k,l,a,w:r-l,h:b-a,scale,dx,top};
}

function accessory(ctx:CanvasRenderingContext2D,index:number,x:number,y:number,w:number,h:number){
  ctx.drawImage(art("accessories"),index%4*362+1,Math.floor(index/4)*362+1,360,360,x,y,w,h);
}
const hairLength:Record<CharacterId,number>={
  claude:56,deepseek:43,gemini:49,glm:53,gpt:43,grok:45,hunyuan:65,jev:68,kimi:54,
  llama:41,minimax:12,mistral:48,perplexity:44,qwen:43,rwkv:32,seed:15,wenxin:51,
};
const tails:Partial<Record<CharacterId,number>>={gpt:0,deepseek:2,gemini:3,glm:4,mistral:5,llama:7};

// Measured in the same 180-high reference space as necks. The original
// lower cel supplies the actual stride, shoes, socks and bent knees.
const openings:Record<CharacterId,number>={
  claude:161,deepseek:154,gemini:112,glm:161,gpt:133,grok:153,hunyuan:165,
  jev:163,kimi:156,llama:151,minimax:124,mistral:156,perplexity:153,
  qwen:162,rwkv:139,seed:112,wenxin:108,
};

// One clean panel per fabric. Do not stretch the attached legs, sleeve or
// cup when adapting the fabric to a longer step or to the seated lap.
const skirts=new Map<Worn,HTMLCanvasElement>();
function skirtPanel(style:Worn){
  const found=skirts.get(style);
  if(found)return found;
  const i=style-1;
  const [a,b,c,d]=seams[i];
  const panel=surface(512,hemLine[i]+3);
  panel.clip(new Path2D(`M${a} 0L${b} 224L${c} 365L${d} 522H0V640H512V522H${512-d}L${512-c} 365L${512-b} 224L${512-a} 0Z`));
  panel.clip(new Path2D(hems[i]+"V0H0Z"));
  panel.drawImage(art(bodyPage(style)),-(i%3)*512,0);
  skirts.set(style,panel.canvas);
  return panel.canvas;
}

function lowerCel(ctx:CanvasRenderingContext2D,original:()=>void,id:CharacterId,k:number,style:Worn,x:number,y:number) {
  const side=k<4, stride=k===0 || k===2, bent=k===6 || k>=13;
  // Seed's trailing knee is hidden under the original train mid-stride.
  const opening=id==="seed" && side ? 137 :
    id==="gpt" && (side || k===4 || k===5) ? 163 : openings[id];
  const short=opening<140;
  const hem=Math.min(168,opening+(style===2?4:0)+(bent && short?8:0));
  const center=bent ? (k===6 ? id==="grok"?-35:35 : k===13 ? x*.5 : id==="seed" ? -15 : id==="minimax"||id==="mistral"?12:-10) :
    side?0:k===7?x-5:0;
  const waistY=y+(bent ? 36 : 32);
  const waistX=side?x-6:k===7?x-5:x;
  const spread=stride ? (id==="seed"?45:short?38:57) : bent?31:short?23:32;
  const width=style===2 && !stride ? spread*.8 : spread;
  ctx.save();
  // Follow the visible leg contours where the train, cape or tail
  // continues all the way to the floor in the same source drawing.
  const feet=new Path2D();
  if(id==="gpt"){
    if(stride)feet.addPath(new Path2D("M23 145H36L43 157L65 168L59 179H32L30 158Z M-40 155L-31 156L-33 165L-28 177L-39 174L-45 166Z"));
    else if(side)feet.addPath(new Path2D("M9 121H20L5 151L5 163L21 180H-10L-14 154Z"));
    else if(k===6)feet.addPath(new Path2D("M17 121H40L61 171H43L30 145L38 180H22Z"));
    else if(bent)feet.addPath(new Path2D("M-24 125H-5L1 180H-24Z"));
    else if(k===7)feet.addPath(new Path2D("M1 122H13L10 163L21 180H-5Z"));
    else feet.addPath(new Path2D("M-6 122H5L9 180H-8Z"));
  }else if(id==="mistral" && k===6){
    // Exclude the caster from the old chair next to the red heels.
    feet.rect(24,hem-9,43,190-hem);
  }else if(stride){
    const split=short?10:26;
    const heel=id==="grok" ? 45 : 74;
    feet.addPath(new Path2D(`M-74 182L-${heel} 154L-36 ${hem-11}H-${split}L-27 182Z M${split} ${hem-11}H39L74 154V182H26Z`));
  }else{
    const half=bent?17:side&&short?31:side?22:id==="rwkv"?12:15;
    feet.rect(center-half,hem-9,half*2,190-hem);
  }
  ctx.clip(feet);
  original();
  ctx.restore();
  const panel=skirtPanel(style);
  const top=style===3?376:style===2?327:252;
  const bottom=panel.height;
  const edge=[183,76,148,201,208,197][style-1];
  const start=[63,100,103,58,58,63][style-1];
  const bands=Math.ceil((hem-waistY)*Math.max(1,ctx.getTransform().a));
  for(let j=0;j<bands;j++){
    const t=j/bands;
    const cx=waistX+(center-waistX)*t;
    const r=256*((1-t)*15/start+t*width/edge);
    const row=(bottom-top)/bands;
    const dh=(hem-waistY)/bands;
    ctx.drawImage(panel,0,top+row*j,512,row+1,cx-r,waistY+dh*j,2*r,dh+.46);
  }
}

export function tailoredCel(sheet:Sheet,id:CharacterId,index:number,style:Worn){
  const [sx,sy,w,h,pivot]=sheet.frames[index];
  const {x,y,cell,k,l,a,w:sw,h:sh,scale,dx,top}=placement(id,sheet.pose,index,style);
  const rate=h/180;
  const center=Math.round(rate*95);
  const ctx=surface(center*2,h);
  ctx.translate(center,0);
  ctx.scale(rate,rate);
  const original=()=>ctx.drawImage(sheet.bitmap,sx,sy,w,h,-pivot/rate,0,w/rate,180);
  const side=k<4,back=k===4||k===5,chair=id==="wenxin",cup=k===7;
  const right=id==="minimax" || id==="mistral";
  const flip=k===6 || (k===13 && !right) || ((k===14 || k===15) && right) || k===9 || k===10;
  const sitting=k===6||k>=12;
  const depth=hairLength[id];
  if(sitting && !chair){
    const left=right || k===6?-1:1;
    ctx.save();ctx.scale(left,1);
    const cx=necks[id][15][0]*left;
    if(k===14)ctx.translate((x*left-cx)*.65,0);
    accessory(ctx,8,cx-47,Math.max(37,y+2),111,180-Math.max(37,y+2));
    ctx.restore();
  }
  if(id==="gpt"||id==="rwkv"){
    const wings=id==="gpt"?1:6;
    if(side)ctx.drawImage(art("accessories"),wings%4*362,Math.floor(wings/4)*362,177,360,x-53,y+5,56,63);
    else accessory(ctx,wings,x-52,y,104,id==="rwkv"?92:68);
  }
  const tail=tails[id];
  if(tail!=null && !sitting){
    ctx.save();
    ctx.translate(x,y+36+index%2*3);
    if(side && tail===0)ctx.scale(-1,1);
    if(tail===0)accessory(ctx,0,side?-22:-43,2,side?73:92,82);
    else if(tail===7)accessory(ctx,7,-26,8,22,22);
    else {
      if(side && tail===2)ctx.scale(-1,1);
      if(side && tail===2)accessory(ctx,tail,-15,-9,61,72);
      else accessory(ctx,tail,side?-45:tail===3?-38:-7,-1,58,68);
    }
    ctx.restore();
  }

  // Retain the actor's own animation cel for the face and trailing hair.
  // Only the locks outside the old sleeves descend below the collar.
  const clipOriginal=(path:string)=>{
    ctx.save();ctx.translate(x,y);ctx.clip(new Path2D(path));ctx.translate(-x,-y);
    original();ctx.restore();
  };
  if(!back){
    if(side){
      ctx.save();ctx.translate(x-4,y-12);ctx.rotate(.50);
      locks(ctx,id,0,-4,29,depth+13); ctx.restore();
      if(!chair)clipOriginal(`M-100 -68H62V-5H-6L-13 12L-26 ${depth*.7}L-47 ${depth}H-100Z`);
    }else{
      locks(ctx,id,x,y-17,Math.min(depth+19,70),depth+19);
      if(!sitting && !cup && !chair)clipOriginal("M-32 -60H32V-6H14L6 1H-8L-14 -6H-32Z");
    }
  }
  if(!chair)lowerCel(ctx,original,id,k,style,x,y);
  else {
    ctx.save();ctx.beginPath();ctx.rect(-95,y+15,190,180);ctx.clip();original();ctx.restore();
  }
  ctx.save();
  // The original sip cel includes a cup up against the cheek. Align the new
  // cup to the lip before adding the face so only one rim is visible.
  const sip=cup && !chair;
  ctx.translate(sip?x-4:x,sip?y-9:y-4);
  if(chair){
    const row=side||k===6?1:cup?2:0;
    const z=(179-y+4)/259;
    ctx.scale(side?-z:z,z);
    ctx.beginPath();ctx.rect(-112,-34,205,row===1?143:165);ctx.clip();
    chairBody(ctx,style,row);
    if(back)accessory(ctx,10,-159,28,318,230);
  }else{
    if(flip)ctx.scale(-1,1);
    const sxScale=scale*(k===14 ? .95 : 1);
    ctx.scale(sxScale,scale+(sip?5/(heights[style-1][2]-top):0));
    const cut=[160,157,150,152,146,154,169,165][cell];
    ctx.beginPath();ctx.rect(l-dx,a-top,sw,cut);
    // Seated hands reach below the waist on top of the lap. Keep the
    // fingertips but stop before the mannequin's knees start.
    if(cell===7)ctx.rect(-55,a-top+cut-1,60,[14,11,15,15,15,19][style-1]);
    if(cell===6)ctx.rect(-46,a-top+cut-1,59,14);
    ctx.clip();
    ctx.drawImage(art(motionPage(style)),l,a,sw,sh,l-dx,a-top,sw,sh);
    if(!back && !side && !cup)badge(ctx,id,cell===6?-6:17,cell===7?37:46,14);
  }
  ctx.restore();
  if(back){
    locks(ctx,id,x,y-23,42,depth+24);
    clipOriginal(`M-20 -70H20V-5L14 6L10 ${depth*.42}L1 ${depth*.7}L-12 ${depth*.42}L-14 4L-20 -5Z`);
  }else if(sip) {
    clipOriginal("M-45 -69H36V-16L7 -10L3 -8L2 -3L-4 0L-9 -3L-12 -8L-18 -6L-22 -11L-32 -7L-45 -4Z");
  }else {
    clipOriginal("M-31 -69H31V-16L17 -7L12 -5L6 0L0 1L-8 -1L-13 -6L-31 -17Z");
  }
  return ctx.canvas;
}
