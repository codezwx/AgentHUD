import type { CharacterId } from "./officeModel";
import type { Panel } from "./rig/costume";

// Frame measurements in 180-high drawing units, centred on the atlas pivot.
// Walk offsets correspond to the four original strides *before* mirroring.
// Looking at the sheet from the front, positive x is rightwards.
type Front = [neckX:number, neckY:number, beltY:number, chest:number, hemY:number, flare:number,
  step1:number,step2:number,step3:number];
type Side = [x:number, y:number, belt:number, hem:number, trail:number, lead:number, step1:number,step2:number,step3:number];
type Sit = [neckX:number,neckY:number,beltX:number,beltY:number,kneeX:number,kneeY:number,hemY:number];
type Measure = {
  front:Front; side:Side;
  back:[start:number,hem:number,radius:number];
  drink:[neckX:number,neckY:number,waistX:number,waistY:number,hemY:number];
  // chair entry, lean, lowering, seated, and the legacy side seat
  sit:[Sit,Sit,Sit,Sit,Sit];
};
export const measurements:Record<CharacterId,Measure>={
  claude:{
    front:[-1,28,60,11,144,44,-1,1,0],side:[10,30,57,151,56,33,-2,0,-3],back:[83,145,38],
    drink:[1,27,5,61,151],
    sit:[[-1,30,-4,61,-3,97,154],[-13,31,-6,66,-12,98,154],[-22,37,-10,72,-21,98,151],[5,32,7,70,-14,99,151],[9,36,10,69,38,99,149]],
  },
  deepseek:{
    front:[2,36,61,12,142,39,0,0,-1],side:[8,35,64,147,49,29,-1,1,-1],back:[75,138,38],
    drink:[9,32,10,65,142],
    sit:[[-3,36,-2,65,-1,96,144],[0,36,4,63,1,97,143],[-8,42,4,68,-1,100,143],[13,41,12,69,3,103,144],[7,42,10,71,23,103,141]],
  },
  gemini:{
    front:[4,37,68,12,92,23,-2,-4,-3],side:[8,36,66,98,19,16,-1,0,-2],back:[84,99,16],
    drink:[10,34,12,68,94],
    sit:[[4,35,5,68,3,87,96],[5,39,5,68,3,86,94],[-2,42,-5,79,-1,96,108],[-14,45,-11,77,-6,94,110],[7,42,10,75,18,94,107]],
  },
  glm:{
    front:[0,31,58,11,140,38,-1,0,1],side:[10,31,60,146,54,28,-2,0,-4],back:[78,145,35],
    drink:[8,30,8,62,150],
    sit:[[-4,33,-3,62,-3,98,144],[-12,31,-3,61,-7,95,143],[-12,34,-4,62,-10,97,139],[6,33,6,63,-9,96,139],[9,36,9,67,33,95,144]],
  },
  gpt:{
    front:[0,37,74,12,103,18,0,-1,-1],side:[8,36,64,99,17,12,-1,-1,0],back:[89,145,38],
    drink:[10,36,10,74,104],
    sit:[[-3,39,0,76,3,92,107],[-13,42,-2,76,-6,94,105],[-15,46,-1,80,-10,95,107],[11,42,10,75,-9,94,106],[7,40,10,73,24,94,106]],
  },
  grok:{
    front:[0,35,67,15,98,23,0,-1,1],side:[10,36,70,109,29,20,0,0,-2],back:[53,111,30],
    drink:[8,33,8,69,104],
    sit:[[3,35,5,67,4,88,103],[-13,39,-2,70,-6,88,100],[-10,41,-2,72,-11,92,103],[11,39,11,73,-6,92,105],[-7,40,-4,70,-19,92,106]],
  },
  hunyuan:{
    front:[2,29,61,11,151,32,0,-2,-1],side:[12,30,66,159,45,32,-3,-3,-5],back:[100,150,26],
    drink:[8,29,10,65,160],
    sit:[[-2,31,-3,65,-4,101,154],[-15,34,-7,68,-7,104,152],[-14,37,-6,75,-11,101,153],[12,35,12,71,-3,100,155],[-5,35,-9,72,-27,101,152]],
  },
  jev:{
    front:[5,35,60,10,130,36,1,-3,-3],side:[10,35,60,151,53,19,0,0,-1],back:[100,141,32],
    drink:[5,33,6,61,157],
    sit:[[-2,36,-2,63,-3,96,141],[-13,35,-5,64,-10,100,144],[-10,38,-3,67,-10,99,144],[6,36,7,67,-9,98,141],[9,41,12,69,33,100,149]],
  },
  kimi:{
    front:[0,34,57,11,115,26,-1,0,1],side:[8,33,59,112,30,18,0,0,-2],back:[83,139,28],
    drink:[7,31,7,59,130],
    sit:[[-3,33,-2,60,-3,94,125],[-9,37,0,62,5,91,117],[-12,40,-5,67,5,97,116],[9,39,8,67,-6,97,116],[-6,37,-6,67,-15,97,115]],
  },
  llama:{
    front:[0,38,80,14,141,36,-2,-1,0],side:[8,39,81,145,42,25,-2,-1,-3],back:[95,137,27],
    drink:[4,36,4,82,144],
    sit:[[3,42,2,79,0,105,148],[-7,40,5,79,2,110,143],[-6,45,0,81,-7,108,142],[9,44,10,80,0,107,143],[-7,42,-4,81,-24,108,141]],
  },
  minimax:{
    front:[5,37,69,14,115,17,-1,-5,-4],side:[12,36,68,115,19,11,1,-1,-1],back:[40,102,23],
    drink:[9,31,9,65,111],
    sit:[[6,35,6,67,5,89,114],[9,37,5,74,10,99,111],[12,39,9,76,13,99,110],[-6,40,-4,74,7,98,111],[8,42,10,75,22,98,110]],
  },
  mistral:{
    front:[4,35,67,15,137,39,-1,-3,-1],side:[12,35,65,136,51,20,0,0,-2],back:[75,140,32],
    drink:[6,32,6,65,138],
    sit:[[9,35,8,69,8,99,140],[11,37,6,72,3,98,141],[6,41,5,75,1,101,137],[-10,39,-7,73,5,100,137],[7,39,10,72,20,98,138]],
  },
  perplexity:{
    front:[0,31,59,11,137,30,1,-1,0],side:[10,30,61,144,43,24,-2,-1,-2],back:[69,148,35],
    drink:[4,29,6,62,150],
    sit:[[-4,32,-3,63,-3,95,143],[-21,33,-13,65,-16,98,138],[-18,35,-11,67,-13,96,143],[9,33,10,66,-5,97,142],[-6,37,-8,67,-24,96,141]],
  },
  qwen:{
    front:[0,35,61,11,148,30,-1,0,1],side:[10,35,61,148,50,27,-1,-1,-2],back:[68,143,30],
    drink:[7,31,9,62,154],
    sit:[[-4,33,-2,61,-4,101,149],[-14,36,-4,64,-8,99,151],[-11,38,-4,70,-8,100,148],[5,39,4,68,-6,97,151],[-5,40,-5,70,-21,101,145]],
  },
  rwkv:{
    front:[0,36,62,10,93,13,0,-1,0],side:[7,37,64,93,14,8,-1,0,-1],back:[67,104,18],
    drink:[6,34,6,62,94],
    sit:[[-5,36,-5,65,-4,86,98],[-15,39,-7,67,-8,85,97],[-11,43,-6,68,-7,85,95],[9,41,10,70,1,87,95],[-5,44,-6,68,-15,86,94]],
  },
  seed:{
    front:[-3,33,62,10,93,19,0,-2,-1],side:[14,36,65,97,15,14,1,0,0],back:[49,91,17],
    drink:[9,33,9,64,92],
    sit:[[-6,35,-4,64,-4,82,93],[-20,38,-14,66,-15,85,96],[-23,41,-12,71,-15,89,101],[-5,37,-6,70,-13,87,100],[10,39,9,74,18,93,107]],
  },
  wenxin:{
    front:[-1,46,77,13,104,21,0,1,0],side:[15,51,81,107,9,31,-1,0,-1],back:[86,113,13],
    drink:[-12,49,-10,79,109],
    sit:[[-1,43,0,77,0,94,103],[0,45,0,78,0,95,104],[0,55,0,79,0,97,104],[0,42,0,77,0,94,104],[-10,46,-9,79,-17,97,106]],
  },
};

export type Projection = {
  bodice:Panel; skirt:Panel;
  // Visible panel of the garment when viewed obliquely.
  u:[number,number];
  holes:number[][];
};
export function project(id:CharacterId, facing:"office"|"office-front", index:number): Projection {
  const {front,side,back,drink,sit}=measurements[id];
  const half=front[3];
  const holes:number[][]=[];
  let u:[number,number]=[0,1];
  const arm=(x:number,y:number,dx:number,dy:number,width:number)=>{
    holes.push([x-width,y,x+width,y,x+dx+width,y+dy,x+dx-width,y+dy]);
  };
  const top=(x:number,y:number,cx:number,belt:number,r:number):Panel=>[
    [y,x-4,x+4],[y+6,x-r*.82,x+r*.82],[(y+belt)*.5,(x+cx)/2-r,(x+cx)/2+r],[belt,cx-r*.77,cx+r*.77],
  ];
  if(facing==="office-front" && index<4) {
    const [nx,y,belt,r,end,flare,...offset]=front;
    const x=nx+(offset[index-1]??0);
    const bodice=top(x,y,x,belt,r);
    const skirt:Panel=[[belt,x-r*.77,x+r*.77],[belt+11,x-r*1.17,x+r*1.17],
      [end-5,x-flare,x+flare],[end,x-flare*.56,x+flare*.56]];
    if(id==="wenxin" && index%2) {
      arm(x,y+2,0,3,11);
    }
    return {bodice,skirt,u,holes};
  }
  if(facing==="office" && index<4) {
    const [nx,y,belt,end,trail,lead,...offset]=side;
    const x=nx+(offset[index-1]??0), w=Math.min(10,half*.8);
    const open=index%2===0;
    const backEdge=x-trail*(open?1.1:.76),frontEdge=x+lead*(open?1:.66);
    u=[.04,.65];
    const bodice=top(x,y,x-2,belt,w);
    const span=frontEdge-backEdge;
    const skirt:Panel=[[belt,x-2-w*.77,x-2+w*.77],[belt+10,x-w*1.42,x+w],
      [end-7,backEdge,frontEdge-1],[end-3,backEdge+span*.09,frontEdge],
      [end,backEdge+span*.27,frontEdge-span*.16]];
    // Preserve the swinging near arm, including the alternating forward
    // stride. The sleeve passes in front of the bodice, behind it on return.
    const swing=[-30,-4,22,6][index];
    if(id==="gpt") {
      // The billowing near sleeve hides the rear edge of the skirt. The
      // open strides on this sheet both show the forward arm.
      const right=open?20:19;
      bodice.splice(0,bodice.length,[37,6,10],[44,3,12],[51,5,right],[55,5,right],[61,3,17],[belt,1,17]);
      skirt.splice(0,skirt.length,[belt,1,17],[75,-4,18],[88,-10,22],[94,-13,20],[100,-15,15]);
      if(open) skirt.push([113,-26,4],[130,-37,-9],[148,-49,-26],[158,-43,-35]);
      else skirt.push([113,-18,8],[125,-20,2],[145,-23,-9],[156,-18,-16]);
      holes.push(open
        ? [-25,39,5,39,12,49,12,56,22,65,22,74,13,70,10,84,4,88,-6,99,-20,103,-24,112,-31,122]
        : [-24,39,4,39,8,51,8,58,17,86,20,98,14,101,5,81,-5,91,-15,107,-23,110]);
      u=[0,.63];
    } else if(id==="claude") {
      bodice[2][2]=21;
      if(index===0)holes.push([-20,35,6,33,10,50,4,54,-2,68,-22,93,-32,88]);
      else if(index===2)holes.push([0,34,6,33,13,46,20,57,38,68,34,75,16,68,6,53,-8,54]);
      else holes.push([-11,34,5,33,11,48,9,53,12,69,11,80,15,94,8,96,4,78,0,67,0,52,-9,54]);
    } else if(id!=="wenxin") {
      arm(x-4,y+6,swing*.42,26,5);
      arm(x-4+swing*.42,y+31,swing*.58,index===2?11:26,5.6);
    } else {
      // Wheel rim and armrest obscure the lower edge.
      skirt.splice(1,4,[85,11,36],[91,31,45],[96,38,43]);
      arm(14,84,7,15,13);
    }
    return {bodice,skirt,u,holes};
  }
  if(facing==="office" && index<6) {
    const [y,end,radius]=back;
    const r=radius*(index===4?1:.87);
    // Long hair hides the neckline. Use only the back of the skirt and
    // hip seam. The wheelchair and its spokes remain in the original cel.
    const start=Math.min(y,end-14);
    const skirt:Panel=[[start,-r*.43,r*.43],[end-7,-r,r],[end,-r*.65,r*.65]];
    if(id==="gpt"){
      skirt.splice(0,skirt.length,[84,-12,12],[94,-18,19],[113,-24,26],[138,-33,35],[151,-34,36],[158,-22,24],[161,-8,9]);
      holes.push([-16,80,16,80,11,94,6,91,0,86,-8,92]);
      // Tail curls across the dress in opposite diagonals on the two cels.
      holes.push(index===4
        ? [-6,82,10,83,9,104,4,117,-9,127,-28,135,-34,149,-30,160,-44,161,-45,145,-40,130,-32,123,-14,113,-8,102]
        : [-6,86,10,87,12,108,9,121,-1,132,-21,144,-24,153,-21,161,-32,156,-32,145,-24,134,-10,123,-4,112]);
    }
    if(id==="claude")holes.push([-17,71,17,70,10,83,4,91,-8,85]);
    if(id==="wenxin") {
      // Only the two sleeves are visible from behind the chair.
      return {bodice:[],skirt:[[54,-27,27],[65,-34,34],[77,-30,30]],u,holes:[[-24,53,24,53,25,78,-25,78]]};
    }
    return {bodice:[],skirt,u,holes};
  }
  if(facing==="office" && index===7) {
    const [x,y,cx,belt,end]=drink;
    const bodice=top(x,y,cx,belt,half);
    const flare=front[5]*.84;
    const skirt:Panel=[[belt,cx-half*.77,cx+half*.77],[belt+10,cx-half,cx+half],
      [end-8,cx-flare,cx+flare],[end,cx-flare*.68,cx+flare*.68]];
    // Right-facing cup and both forearms lifting it.
    const left=id==="wenxin";
    const cup=x+(left?-12:9);
    arm(cup,y-6,0,18,8);
    arm(cup,y+9,left?12:-12,16,6);
    arm(cup+(left?-1:1),y+9,left?-4:4,17,5);
    if(left)arm(x,y+14,-1,13,12);
    if(id==="gpt"){
      holes.splice(0,holes.length,
        [-13,34,-2,35,2,44,3,49,8,37,18,29,20,39,11,44,6,60,-5,72,-15,80],
        [15,27,25,27,26,45,22,61,18,55,18,43,14,39]);
      bodice.splice(0,bodice.length,[36,3,9],[42,0,13],[48,0,17],[53,-2,17],[60,1,14],[belt,0,16]);
      skirt.splice(0,skirt.length,[belt,0,16],[84,-2,19],[102,-7,20],[108,-9,14],[114,-9,2]);
    }
    if(id==="claude")holes.splice(0,holes.length,
      [-12,40,-3,42,2,26,9,27,5,40,10,44,7,55,2,59,-7,53],
      [5,20,24,19,22,57,13,54,13,40]);
    return {bodice,skirt,u:left?[.21,1]:[.05,.87],holes};
  }
  const step=facing==="office"?4:index-4;
  const [x,y,cx,belt,kx,knee,end]=sit[step];
  const bodice=top(x,y,cx,belt,half);
  const sitting=step>=2;
  const r=sitting ? Math.min(21,front[5]*.84) : front[5]*.76;
  const ankle=kx+(kx-cx)*.16;
  const drop=Math.min(6,(end-knee)*.52);
  const skirt:Panel=[[belt,cx-half*.77,cx+half*.77],
    [Math.min(knee-2,belt+10),cx-half*1.14,cx+half*1.14],
    [knee,kx-Math.min(r,18),kx+Math.min(r,18)],
    [end-drop,ankle-r,ankle+r],[end-drop*.35,ankle-r*.88,ankle+r*.77],
    [end,ankle-r*.43,ankle+r*.34]];
  if(sitting && (id!=="wenxin" || step===3 || step===4)) {
    // Hands on the lap, with a separate lap anchor as the knees come forward.
    const handX=(kx+cx)/2;
    const palm=knee-5;
    const width=id==="llama"?13:10;
    holes.push([handX-width,palm-8,handX+width,palm-8,handX+width+1,palm,
      handX+width-4,palm+4,handX-width*.7,palm+4,handX-width-1,palm]);
    arm(cx-half-2,belt-11,handX-cx+half-5,knee-belt+4,5);
    arm(cx+half+2,belt-11,handX-cx-half+5,knee-belt+4,5);
  }
  if(id==="gpt" && step===3){
    // The wrists meet just above the knees. Trace around the fingers.
    holes.splice(0,holes.length,
      [-19,51,-6,56,1,84,-2,94,-9,97,-17,96,-10,88,-7,80],
      [17,42,30,44,33,84,20,89,15,86,5,94,-8,97,-7,91,4,89,11,83,14,70]);
    skirt.splice(0,skirt.length,[75,1,19],[83,-5,21],[91,-16,24],[98,-24,16],[103,-24,7],[107,-18,0],[110,-12,-6]);
  }
  if(id==="claude" && step===3) {
    holes.splice(0,holes.length,
      [-16,50,-5,52,-4,71,-2,90,-6,95,-13,96,-10,84],
      [13,41,30,47,32,72,19,84,2,93,-8,96,-7,89,9,83,17,72]);
  }
  if(id==="wenxin" && step===2)arm(0,y-5,0,12,10);
  return {bodice,skirt,u:kx<cx-5?[.2,1]:kx>cx+5?[0,.8]:u,holes};
}
