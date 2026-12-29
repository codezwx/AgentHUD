import type { CompiledPart, CompiledRig } from "./rigModel";
import type { CharacterId } from "../officeModel";
import { art, badge, bodyPage, hemLine, hems, seams, chairBody, surface, type Worn } from "../wardrobeArt";

type Point = [number,number];
type Arm = {shoulder:Point;elbow:Point;hand:Point};
type Side = "left"|"right";
const lerp=(x:number,y:number,t:number)=>x+(y-x)*t;
const clamp=(n:number)=>Math.min(1,Math.max(0,n));

const limb=/^(footwear|legwear)/;

// Some illustrations have no pixels between a lifted boot and the original
// hem. Keep those seams under fabric. Bent knees need a shorter opening.
const openings:Partial<Record<CharacterId,Record<string,number>>>={
  mistral:{redline:1206,cruise:1186,overdrive:984},
  llama:{redline:957,overdrive:1088},
  glm:{overdrive:1098,redline:960,cheer:1065},
  minimax:{redline:941,cruise:863},
  gemini:{redline:754},
  seed:{boost:785,overdrive:789,redline:917},
  deepseek:{overdrive:1010},
  rwkv:{redline:972,think:942},
};

// Horizontal extent of the *current pose's* leg meshes at the seam.
// Include edge intersections: a long shin may have no vertex in this band.
function section(legs:CompiledPart[],top:number,bottom:number) {
  let left=Infinity,right=-Infinity;
  const include=(x:number)=>{left=Math.min(left,x);right=Math.max(right,x);};
  for(const {vertices:v,triangles:t} of legs){
    for(let j=0;j<v.length;j+=2)if(v[j+1]>=top && v[j+1]<=bottom)include(v[j]);
    for(let i=0;i<t.length;i++){
      let a=t[i]*2,b=t[i%3===2?i-2:i+1]*2;
      if(v[b+1]<v[a+1])[a,b]=[b,a];
      if(v[a+1]<top && v[b+1]>top)include(lerp(v[a],v[b],(top-v[a+1])/(v[b+1]-v[a+1])));
      if(v[a+1]<bottom && v[b+1]>bottom)include(lerp(v[a],v[b],(bottom-v[a+1])/(v[b+1]-v[a+1])));
    }
  }
  return {left,right};
}

function skirtFit(rig:CompiledRig,id:CharacterId,pose:string,style:Worn,belt:number,foot:number) {
  const legs=rig.parts.filter(p=>limb.test(p.name));
  let top=foot;
  for(const p of legs)for(let i=1;i<p.vertices.length;i+=2)top=Math.min(top,p.vertices[i]);
  const length=foot-belt;
  const calf:Partial<Record<CharacterId,number>>={
    deepseek:.82, qwen:.84, llama:.80, mistral:.81, hunyuan:.86, jev:.81,
    kimi:.77, perplexity:.78, minimax:.5, grok:.53,
  };
  const coverage=legs.some(p=>p.name==="legwear") ? calf[id]??.43 : .86;
  const ease=coverage>.7 ? 0 : style===3 ? -.025 : style===2 ? .04 : 0;
  const end=openings[id]?.[pose] ?? Math.min(foot-48,Math.max(top+72,belt+length*(coverage+ease)));
  const cut=end-Math.min(85,(end-belt)*.30);
  const {left,right}=section(legs,cut,end);
  const [wx]=rig.landmarks.waist as Point;
  const [fx]=rig.landmarks.feet as Point;
  const neutral=lerp(wx,fx,.72);
  const center=left<=right ? lerp(neutral,(left+right)/2,.82) : neutral;
  const radius=Math.max(center-left,right-center,0)+16;
  // The dress was driven by skirtHem even when the leg under it followed
  // lower or foot. Sample the original skinned seam after stabilizeLegSeams.
  const weights=new Float64Array(rig.bones.length);
  for(const leg of legs){
    for(let i=0;i<leg.vertexCount;i++){
      const proximity=1-Math.abs(leg.vertices[2*i+1]-end)/100;
      if(proximity<=0)continue;
      const start=i*leg.influences;
      for(let j=start;j<start+leg.influences;j++)weights[leg.bones[j]]+=leg.weights[j]*proximity;
    }
  }
  const [a,b]=Array.from(weights.keys()).sort((i,j)=>weights[j]-weights[i]);
  const sum=weights[a]+weights[b];
  const anchor:[number,number,number]|null=sum>0?[a,b,weights[b]/sum]:null;
  return {end,cut,center,radius,legs,anchor};
}

function tile(ctx:CanvasRenderingContext2D, id:CharacterId, pose:string, style:Worn, offset:number){
  const source=art(bodyPage(style));
  const k=style-1, column=k%3*512;
  const [a,b,c,d]=seams[k];
  const outline=new Path2D(`M${a} 0L${b} 224L${c} 365L${d} 522H0V1024H512V522H${512-d}L${512-c} 365L${512-b} 224L${512-a} 0Z`);
  ctx.save();
  ctx.translate(offset,0);
  const draw=()=>ctx.drawImage(source,column,0,512,1024,0,0,512,1024);
  ctx.save();
  ctx.clip(outline);
  ctx.clip(new Path2D(hems[k]+"V0H0Z"));
  draw();
  ctx.restore();
  badge(ctx,id,style===1?261:style===3?308:style===4?205:style===6?256:303, [92,154,157,137,149,85][k],style===3?53:42);
  const sleeves=new Path2D();
  sleeves.rect(0,0,512,521);
  sleeves.addPath(outline);
  ctx.translate(512,0);
  ctx.beginPath();ctx.rect(0,0,512,521);ctx.clip();
  ctx.clip(sleeves,"evenodd");
  draw();
  ctx.restore();
  if(id==="wenxin" && pose==="wait"){
    ctx.save();ctx.clearRect(offset,0,1024,1024);
    ctx.translate(offset+500,178);
    ctx.scale(3.22,3.22);
    ctx.clip(new Path2D("M-52 0H52V98L60 146L32 133Q0 122 -32 133L-60 146L-52 98Z"));
    chairBody(ctx,style,0);badge(ctx,id,31,41,13);ctx.restore();
  }
  if(id==="gpt")ctx.drawImage(art("accessories"),0,0,350,360,offset+525,532,350,360);
}

type Sample=[x:number,y:number,u:number,v:number,first:number,second:number,mix:number];
function mesh(name:string,nx:number,ny:number,sample:(u:number,v:number)=>Sample):CompiledPart {
  const vertices:number[]=[],uv:number[]=[],triangles:number[]=[],bones:number[]=[],weights:number[]=[];
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const [x,y,s,t,a,b,f]=sample(i/nx,j/ny);
    vertices.push(x,y);uv.push(s,t);bones.push(a,b);weights.push(1-f,f);
    const p=j*(nx+1)+i;
    if(i && j)triangles.push(p-nx-2,p-nx-1,p,p-nx-2,p,p-1);
  }
  return {name,tag:"wardrobe",order:0,opacity:[],vertexCount:vertices.length/2,influences:2,
    vertices:Float64Array.from(vertices),uv:Float32Array.from(uv),bones:Uint16Array.from(bones),
    weights:Float32Array.from(weights),triangles:Uint32Array.from(triangles)};
}

// Wrist corrections for the bundled poses whose hands and props share
// pixels with the old cuffs. Use the pack's own wrist for other poses.
const wrists:Partial<Record<CharacterId,[Point,Point]>>={
  gpt:[[592,423],[719,423]],deepseek:[[599,532],[696,532]],gemini:[[586,433],[715,433]],
  minimax:[[573,450],[718,450]],perplexity:[[617,538],[659,494]],
  rwkv:[[603,427],[689,423]],seed:[[560,569],[718,568]],wenxin:[[580,546],[727,548]],
};
function sleeve(rig:CompiledRig,side:Side,id:CharacterId,pose:string,style:Worn,offset:number,shoulder:Point,variant="",target?:Point){
  const s=side==="left"?-1:1;
  const arms=rig.landmarks.arms as Record<Side|"single",Arm>;
  const arm=arms[side] ?? arms.single;
  const hand=rig.parts.find(p=>p.name==="hand."+side);
  const hands=rig.landmarks.hands as Partial<Record<Side,{wrist?:Point}>>|undefined;
  // These two drawings place the wrist landmark on the removed cuff,
  // below the remaining palm (orb and flute respectively).
  const grip:Point|undefined=side!=="left" ? undefined :
    id==="gpt" && pose==="focus" ? [499,272] :
    id==="kimi" && pose==="cruise" ? [413,309] : undefined;
  const wrist=target || grip || (pose==="wait" && wrists[id]?.[s<0?0:1]) || hands?.[side]?.wrist || arm.hand;
  const joint=rig.bones.find(b=>b.name==="forearm."+side+variant);
  const elbow:Point=variant && joint ? [joint.pivotX,joint.pivotY] : [arm.elbow[0],arm.elbow[1]];
  if(pose==="wait" && id==="gpt"){
    elbow[0]=s<0?518:790;elbow[1]=474;
  }
  const [bx,by]=elbow;
  // When reaching up the top row of the sleeve points away from the
  // bodice. Leave a fitted sleeve cap inside the shoulder, even mid-wave.
  const lift=clamp((shoulder[1]+55-by)/90);
  const ax=shoulder[0]-s*(6+lift*15),ay=shoulder[1]+lift*19;
  const length=Math.max(1,Math.hypot(wrist[0]-bx,wrist[1]-by));
  const overlap=hand && !variant ? Math.min(21,length*.19) : 0;
  const cx=wrist[0]+(wrist[0]-bx)*overlap/length;
  const cy=wrist[1]+(wrist[1]-by)*overlap/length;
  const angle=Math.atan2(ax-bx,by-ay);
  const end=Math.atan2(bx-cx,cy-by);
  const turn=Math.atan2(Math.sin(end-angle),Math.cos(end-angle));
  const bone=(key:string)=>Math.max(0,rig.bones.findIndex(b=>b.name===key+"."+(arms.single?"single":side)+(key==="shoulder"?"":variant)));
  const upper=bone("arm"),lower=bone("forearm"),cap=bone("shoulder");
  const component=rig.parts.find(p=>p.name==="handwear."+side+variant);
  const cut=variant || hand || (id==="gpt" && pose==="wait") ||
    (id==="minimax" && pose==="boost" && side==="left");
  const center=[88,89,81,87,85,82][style-1];
  const width=clamp((Number((rig.landmarks.faceWidth as number)??140)-110)/80)*.22+.86;
  const part=mesh("sleeve."+side+variant,10,40,(u,v)=>{
    const t=v*(cut?1:1.25);
    const y=lerp(86,430,t);
    const dir=angle+turn*clamp((t-.46)/.16);
    const bend=clamp((t-.47)/.14);
    const f=t/.54, g=(t-.54)/.46;
    const x0=lerp(lerp(ax,bx,f),lerp(bx,cx,g),bend);
    const y0=lerp(lerp(ay,by,f),lerp(by,cy,g),bend);
    const across=(u-.5)*164;
    const mid=lerp(center,center-35,clamp((y-120)/313));
    const from=t<.34?cap:upper,to=t<.34?upper:lower;
    const mix=t<.34?clamp(t/.29):clamp((t-.43)/.21);
    return [x0+Math.cos(dir)*across*width,y0+Math.sin(dir)*across*width,
      offset+512+Math.max(0,Math.min(511,(s<0?mid:512-mid)+across)),y,from,to,mix];
  });
  if(component)part.opacity=component.opacity;
  return part;
}

// A pose may provide alternate arm bones (wave, salute, hand on chin).
// Their opacity drivers select the gesture. Bind matching sleeves to each
// alternate chain, leaving the palm and fingers in their own source patch.
function gestureTarget(rig:CompiledRig,part:CompiledPart):Point {
  const [,side,kind]=part.name.split(/[.@]/);
  const direction=side==="left"?-1:1;
  const [x,y]=rig.landmarks.neck as Point;
  const reach:Record<string,Point>={
    chin:[44,34],cheek:[68,0],fist:[109,85],hairtuck:[103,-6],
    hip:[146,215],idea:[140,18],peace:[149,-8],present:[228,99],
    salute:[103,-69],thumbsup:[147,107],wave:[180,11],
  };
  const [offset,dy]=reach[kind]??[160,56];
  return [x+direction*offset,y+dy];
}

function bindOutfit(rig:CompiledRig,id:CharacterId,pose:string,style:Worn) {
  const {neck,waist,feet,arms,chin}=rig.landmarks as {neck:Point;waist:Point;feet:Point;arms:Record<Side|"single",Arm>;chin:number};
  if(!neck || !waist || !feet || !(arms?.left || arms?.right || arms?.single))return;
  const idx=(name:string)=>Math.max(0,rig.bones.findIndex(b=>b.name===name));
  const chest=idx("chest"),lower=idx("lower"),skirt=idx("skirt"),hem=idx("skirtHem");
  const h=feet[1]-chin;
  const shoulderSpan=arms.left && arms.right ? Math.abs(arms.left.shoulder[0]-arms.right.shoulder[0]) : 151;
  const scale=Math.max(.79,Math.min(1.32,(shoulderSpan*.55+h*.080)/155));
  const start=chin-13;
  const belt=Math.max(chin+105,waist[1]);
  const fit=skirtFit(rig,id,pose,style,belt,feet[1]);
  const {legs}=fit;
  const chair=id==="wenxin";
  const lap=legs.find(p=>p.name==="legwear");
  const kneeX=lap ? (lap.vertices[0]+lap.vertices[lap.vertexCount*2-2])/2 : waist[0];
  const end=chair ? belt+240 : fit.end;
  const seam=hemLine[style-1];
  const flare=clamp((end-belt-355)/335);
  const offset=rig.atlasW+6;
  const baseX=[261,256,254,259,256,253][style-1];
  const middle=(y:number)=>y<256?lerp(neck[0],waist[0],clamp((y-22)/234)):
    lerp(waist[0],chair?lerp(waist[0],kneeX,.72):fit.center,clamp((y-256)/(seam-256)));
  // Half width of opaque fabric just above each curved hem, in atlas px.
  const half=[162,74,131,183,183,176][style-1];
  const baseWidth=scale*(1+(style===2 ? (chair ? .94 : .22+flare*.63) : flare*.38));
  const bottomWidth=chair ? baseWidth : Math.max(baseWidth,fit.radius/half);
  const height=(y:number)=>y<256?lerp(start,belt,(y-21)/235):lerp(belt,end,(y-256)/(seam-256));
  const dress=mesh("outfit",24,64,(u,v)=>{
    const y=v*(seam+8);
    const join=fit.anchor;
    const [a,b,t]=y<280?[chest,lower,clamp((y-171)/106)]:
      !chair && join ? y<410 ? [lower,join[0],clamp((y-280)/130)] :
        [join[0],join[1],join[2]*clamp((y-410)/85)] :
      y<480?[lower,skirt,clamp((y-288)/192)]:[skirt,hem,clamp((y-480)/90)];
    const spread=clamp((y-329)/(seam-329));
    // In the jumping pose the rear slipper is lifted almost to the
    // waist. The contour must meet that ankle above the main hem.
    const lifted=id==="llama" && pose==="overdrive" ? Math.max(0,1-Math.abs(y-425)/103) : 0;
    const width=lerp(scale,bottomWidth,spread)+lifted*(style===3 ? .42 : 0);
    return [middle(y)+(u*512-baseX)*width,height(y),offset+u*511,y,a,b,t];
  });
  const shoulder=(s:number):Point=>[middle(76)+s*[78,74,78,69,75,77][style-1]*scale,height(style===3?76:62)];
  const sleeves:CompiledPart[]=[];
  if(arms.left || arms.single)sleeves.push(sleeve(rig,"left",id,pose,style,offset,shoulder(-1)));
  if(arms.right)sleeves.push(sleeve(rig,"right",id,pose,style,offset,shoulder(1)));
  const parts:CompiledPart[]=[];
  const seated=chair && pose==="wait" && mesh("outfit",24,48,(u,v)=>{
    const x=(u*1024-500)/3.22,y=(v*1024-178)/3.22;
    const hand=idx(x<0?"forearm.left":"forearm.right");
    const weight=clamp((1-Math.abs(y-80)/38)*(1-Math.abs(Math.abs(x)-33)/49));
    const lowerBody=clamp((y-100)/48);
    return [lerp(neck[0],kneeX,clamp((y-65)/70))+x*3.67,chin-10+y*3.25,offset+1023*u,1023*v,chest,y>100?lower:hand,y>100?lowerBody:weight];
  });
  if(id==="gpt" && !rig.parts.some(p=>p.name==="tail")){
    parts.push(mesh("dragon-tail",9,12,(u,v)=>[neck[0]-292+u*650,belt+v*658,offset+525+u*350,532+360*v,lower,skirt,v*.45]));
  }
  let added=false;
  for(const p of rig.parts){
    if(chair && p.name==="objects")continue;
    // The raised arm used to hide the gap between the left wing and
    // the back. Its root and the loose curl share the hair mesh.
    if(id==="gpt" && pose==="cheer" && p.name==="back hair"){
      const vertices=p.vertices.slice();
      for(let i=0;i<vertices.length;i+=2){
        const x=vertices[i], y=vertices[i+1];
        if(x>=650 || y<=215)continue;
        const root=clamp((x-326)/160)*clamp((650-x)/126);
        vertices[i]+=145*root*clamp((y-215)/108);
      }
      parts.push({...p,vertices});
      continue;
    }
    if(!added && /^(footwear|legwear|bottomwear|topwear)/.test(p.name)){
      if(chair)parts.push(...rig.parts.filter(item=>item.name==="objects"));
      parts.push(...legs);
      if(seated)parts.push(seated);
      else parts.push(dress,...sleeves);
      added=true;
    }
    if(id==="claude" && pose==="wait" && p.name==="bottomwear"){
      parts.push({...p,name:"held.book"});
    }
    if(id==="gpt" && pose==="wait" && /^(topwear|handwear\.(left|right))$/.test(p.name)){
      parts.push({...p,name:"held."+p.name});
    }
    // The pointing hand is baked into the original cuff facing the viewer.
    if(id==="minimax" && pose==="boost" && p.name==="handwear.left"){
      parts.push({...p,name:"hand.left"});
      continue;
    }
    // MiniMax's radio clips onto the old coat outside the fitted waist.
    // Keep the whole prop and its swing.
    if(id==="minimax" && p.name.startsWith("objects")){
      const radio=pose==="focus" ? "objects" :
        /^(idle|cheer|overdrive|redline)$/.test(pose) ? "objects3" :
        /^(boost|cruise|think)$/.test(pose) ? "objects2" : null;
      if(p.name===radio){
        const vertices=p.vertices.slice();
        let left=Infinity;
        for(let i=0;i<vertices.length;i+=2)left=Math.min(left,vertices[i]);
        const dx=Math.min(0,waist[0]+48*scale-left);
        for(let i=0;i<vertices.length;i+=2)vertices[i]+=dx;
        parts.push({...p,vertices});
        continue;
      }
    }
    // In some poses the visible tail starts on the edge of a wide gown.
    // Tuck just its root under the new hip, preserving the animated tip.
    const root=(rig.landmarks.tail as {root?:Point}|undefined)?.root;
    if(p.name==="tail" && root){
      const [rx,ry]=root;
      const targetY=Math.min(ry,end-95);
      const targetX=middle(256+clamp((targetY-belt)/(end-belt))*(seam-256));
      const shiftX=targetX-rx+Math.sign(rx-targetX)*35;
      const shiftY=targetY-ry;
      const detached=Math.abs(rx-targetX)>65 || ry>end-25;
      if(detached){
        const vertices=p.vertices.slice();
        for(let i=0;i<vertices.length;i+=2){
          const weight=clamp((220-Math.hypot(vertices[i]-rx,vertices[i+1]-ry))/155);
          vertices[i]+=weight*shiftX;
          vertices[i+1]+=weight*shiftY;
        }
        parts.push({...p,vertices});
      }else parts.push(p);
      continue;
    }
    if(p.name.startsWith("backdrop."))continue;
    const variant=/^handwear\.(left|right)(@.+)$/.exec(p.name);
    if(variant && !seated){
      const side=variant[1] as Side;
      parts.push(sleeve(rig,side,id,pose,style,offset,shoulder(side==="left"?-1:1),variant[2],gestureTarget(rig,p)),
        {...p,name:"gesture."+p.name});
      continue;
    }
    if(limb.test(p.name) || /^(bottomwear|topwear|neckwear|neck$|extra|handwear)/.test(p.name))continue;
    parts.push(p);
  }
  if(!added)return;
  return {fitted:{...rig,parts,atlasW:offset+1024,atlasH:Math.max(1024,rig.atlasH)},fit};
}

export function tailor(rig:CompiledRig,id:CharacterId,pose:string,style:Worn) {
  return bindOutfit(rig,id,pose,style)?.fitted;
}

export function costumeAtlas(source:CanvasImageSource,rig:CompiledRig,id:CharacterId,pose:string,style:Worn){
  const bound=bindOutfit(rig,id,pose,style);
  if(!bound)return;
  const {fitted,fit}=bound;
  const ctx=surface(fitted.atlasW,fitted.atlasH);
  ctx.drawImage(source,0,0);
  // Some original pose atlases pack the little orb and the two hands into
  // fabric, and fragments of the tail into the hair. Keep just those islands.
  const clipPart=(name:string,path:string)=>{
    const p=rig.parts.find(item=>item.name===name);
    if(!p)return;
    const dx=p.uv[0]-p.vertices[0],dy=p.uv[1]-p.vertices[1];
    const x=[],y=[];
    for(let i=0;i<p.uv.length;i+=2){x.push(p.uv[i]);y.push(p.uv[i+1]);}
    const l=Math.min(...x),t=Math.min(...y),w=Math.max(...x)-l,h=Math.max(...y)-t;
    ctx.save();
    ctx.beginPath();ctx.rect(l,t,w,h);ctx.clip();ctx.clearRect(l,t,w,h);
    ctx.translate(dx,dy);
    ctx.clip(new Path2D(path));
    ctx.drawImage(source,-dx,-dy);
    ctx.restore();
  };
  // Some packs fill the hidden upper thighs out to a wide original gown.
  // Keep those pixels under the new skirt, including during a hip sway.
  if(id!=="wenxin"){
    const {cut,legs}=fit;
    for(const part of legs){
      if(!part.name.startsWith("legwear"))continue;
      // Keep the visible lower leg and its original bone weights intact.
      clipPart(part.name,`M0 ${cut}H${rig.canvasW}V${rig.canvasH}H0Z`);
    }
  }
  for(const p of rig.parts)if(/^handwear\.(left|right)@/.test(p.name)){
    const [x,y]=gestureTarget(rig,p);
    const joint=rig.bones.find(b=>b.name===p.name.replace("handwear","forearm"));
    const angle=Math.atan2(y-(joint?.pivotY??y+1),x-(joint?.pivotX??x));
    const point=(u:number,v:number)=>[x+Math.cos(angle)*u-Math.sin(angle)*v,y+Math.sin(angle)*u+Math.cos(angle)*v].join(" ");
    clipPart(p.name,`M${point(-7,-25)}L${point(58,-53)}L${point(121,-47)}L${point(117,45)}L${point(45,53)}L${point(-7,26)}Z`);
  }
  if(pose==="wait" && id==="claude")clipPart("bottomwear","M593 503H693V644H593Z");
  // These packs store disconnected portions of the old tail in the hair
  // layer. The continuous replacement is already behind the legs. Keep
  // the wings (also packed with the hair in cruise and cheer).
  if(id==="gpt"){
    if(pose==="focus" || pose==="think" || pose==="greet" || pose==="sleepy")
      clipPart("back hair","M0 0H1300V607H0Z");
    if(pose==="cruise")
      clipPart("back hair","M0 0H1300V800H850L843 650H740V800H0Z");
    if(pose==="cheer")
      clipPart("back hair","M0 0H1300V800H920L770 568H695V800H0Z M518 250L520 488H659V250Z");
  }
  if(id==="minimax" && pose==="boost"){
    clipPart("handwear.left","M441 265L465 269L500 291Q543 306 532 348L519 355L506 350Q490 368 458 365L441 346Z");
  }
  // Bridge the small gap that was covered by the original clothes in
  // the tail's own texture space, so both ends move with the same bone.
  if((id==="gpt" && pose==="boost") || (id==="mistral" && pose==="cruise")){
    const tail=rig.parts.find(p=>p.name==="tail");
    if(tail){
      ctx.save();
      ctx.translate(tail.uv[0]-tail.vertices[0],tail.uv[1]-tail.vertices[1]);
      ctx.globalCompositeOperation="destination-over";
      ctx.fillStyle=id==="gpt"?"#cdc1db":"#bf604b";
      ctx.fill(new Path2D(id==="gpt" ?
        "M592 987Q649 972 728 978L734 1045Q649 1033 590 1055Z" :
        "M807 728Q840 720 868 704L882 741Q852 754 823 756Z"));
      ctx.restore();
    }
  }
  if(pose==="idle" && id==="gpt"){
    // The raised heel and a strip of the original train share one patch.
    clipPart("footwear","M572 1080H611L624 1138L633 1144L642 1102L651 1080H686L694 1149L686 1200L674 1203Q650 1225 625 1222L610 1267L591 1274L565 1240L567 1192L576 1143Z");
  }
  if(pose==="boost" && id==="gpt"){
    clipPart("footwear","M539 984H578L562 1066L557 1100L580 1103L611 1116L613 1198L623 1246L597 1271L563 1243L567 1162L547 1175L530 1159L527 1108Z");
  }
  if(pose==="wait" && id==="gpt"){
    clipPart("back hair","M250 0H980V555L799 475H520L250 575Z");
    clipPart("topwear","M627 368Q627 342 658 342Q687 341 689 369Q686 394 658 399Q629 398 627 368Z");
    clipPart("handwear.left","M580 405Q592 397 603 409L626 420L656 443V461L607 451L592 425Z");
    clipPart("handwear.right","M740 405Q728 398 718 409L690 420L662 443V461L708 451L724 425Z");
  }
  if(id==="perplexity" && pose==="wait")clipPart("legwear","M0 1000H1400V1400H0Z");
  tile(ctx,id,pose,style,rig.atlasW+6);
  return {image:ctx.canvas,rig:fitted};
}
