import { pagesFor } from "./wardrobeArt";
import type { Style } from "./outfit";
import { tailoredCel } from "./officeTailoring";
import type { CharacterId } from "./officeModel";
import type { CharacterSourceAdapter, SpeedCharacterPack } from "./types";
import sheets from "./officeSheets.json";
import type { atPoint } from "./officeTrips";

// Frame origin, dimensions and the horizontal pivot measured from the left.
type Rect = [number, number, number, number, number];
type Position = ReturnType<typeof atPoint>;
export interface Sheet {
  actor?: CharacterId;
  pose: OfficePose;
  bitmap: ImageBitmap;
  frames: Rect[];
  mirror: number[];
}

type OfficePose = "office" | "office-front";
type FrameInfo = { frames?: number[][]; mirror?: number[]; version?: number };
export function hasOfficeSheets(id?: string): id is keyof typeof sheets {
  return !!id && Object.prototype.hasOwnProperty.call(sheets, id);
}

// Close-ups are rendered from the original portrait rigs at native resolution.
// A walking sheet is large enough for a full figure in the aisle, not a face at a desk.
export function deskPortrait(id: string | undefined, working: boolean) {
  return hasOfficeSheets(id)
    ? `./office-motion/${id}-${sheets[id].version}-desk-${working ? "focus" : "wait"}.webp`
    : undefined;
}

// Only the signed catalog's waiting pose is bundled. No pack discovery or
// writes to the user's library are necessary for this local adapter.
export function deskAsset(id: string, pose: string, ext: "rig" | "webp") {
  if (!hasOfficeSheets(id) || pose !== "wait") throw Error("Unknown desk pose");
  return `./office-rig/${id}-${sheets[id].version}.${ext}`;
}

export const deskAdapter: CharacterSourceAdapter = {
  async listPacks() {
    return [];
  },
  async loadRig(id, pose) {
    const response = await fetch(deskAsset(id, pose, "rig"));
    if (!response.ok || !response.body) throw Error("Missing desk rig");
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).json();
  },
  async loadAtlas(id, pose) {
    const response = await fetch(deskAsset(id, pose, "webp"));
    if (!response.ok) throw Error("Missing desk texture");
    return response.arrayBuffer();
  },
};

// The bundled art is separate from the signed portrait library.
// Never substitute built-in artwork for a user's custom character directory.
export async function loadOfficeSheet(
  adapter: CharacterSourceAdapter,
  pack: SpeedCharacterPack | undefined,
  id: string,
  pose: OfficePose,
): Promise<Sheet> {
  const bundled = hasOfficeSheets(id) && pack?.origin !== "extra" ? sheets[id] : null;
  if (pack?.states.includes(pose)) {
    try {
      const [rig, bytes] = await Promise.all([
        adapter.loadRig(pack.id, pose),
        adapter.loadAtlas(pack.id, pose),
      ]);
      const key = pose === "office" ? "office" : "officeFront";
      const info = (rig as Record<string, FrameInfo>)?.[key];
      if (info?.version !== 1) throw Error("Unsupported office sheet");
      return await decodeSheet(info, new Blob([bytes], { type: "image/png" }),pose,bundled && hasOfficeSheets(id) ? id : undefined);
    } catch (error) {
      if (!bundled) throw error;
    }
  }
  if (!bundled) throw Error("No office sheet");
  const response = await fetch(`./office-motion/${id}-${bundled.version}-${pose}.webp`);
  if (!response.ok) throw Error("Missing bundled office sheet");
  return decodeSheet(bundled[pose], await response.blob(),pose, id as CharacterId);
}

async function decodeSheet(info: FrameInfo, image: Blob,pose:OfficePose,actor?:CharacterId): Promise<Sheet> {
  const mirror = info?.mirror ?? [];
  if (!Array.isArray(mirror) || !mirror.every((i) => Number.isInteger(i) && i >= 0 && i <= 3))
    throw Error("Invalid gait");
  const frames = info?.frames;
  if (!Array.isArray(frames) || frames.length !== 8) throw Error("Unsupported office sheet");
  const bitmap = await createImageBitmap(image);
  if (
    bitmap.width > 4096 ||
    bitmap.height > 4096 ||
    !frames.every(
      (r) =>
        Array.isArray(r) &&
        r.length === 5 &&
        r.every(Number.isSafeInteger) &&
        r[0] >= 0 &&
        r[1] >= 0 &&
        r[2] > 0 &&
        r[3] > 0 &&
        r[0] + r[2] <= bitmap.width &&
        r[1] + r[3] <= bitmap.height &&
        r[4] >= 0 &&
        r[4] <= r[2],
    )
  ) {
    bitmap.close();
    throw Error("Invalid office frame");
  }
  return { bitmap, actor, pose, frames: frames as Rect[], mirror };
}

export function chooseFrame(pos: Position, coffee: boolean, front?: Pick<Sheet, "mirror">) {
  if (pos.waiting) return coffee ? { mode: "coffee", index: 7, flip: false } : null;
  if (pos.seating > 0) {
    const progress = pos.seating;
    const index = progress < 0.21 ? 4 : progress < 0.48 ? 5 : progress < 0.78 ? 6 : 7;
    return { mode: "sit", index: front ? index : 6, flip: false };
  }
  const index = (Math.round((pos.phase * 2) / Math.PI) + 1) % 4;
  if (Math.abs(pos.facing) > 0.61) return { mode: "side", index, flip: pos.facing < 0 };
  if (pos.vertical < 0) return { mode: "back", index: 4 + (index % 2), flip: index >= 2 };
  return front ? { mode: "front", index, flip: front.mirror.includes(index) } : null;
}

// Cache only the selected style for each live sheet. The weak key lets the
// browser release generated cels when a desk is recycled or a room closes.
const tailored = new WeakMap<Sheet,{style:Style; frames:Map<number,HTMLCanvasElement>}>();
function fittedFrame(sheet:Sheet,index:number,style:Style) {
  if(!style || !sheet.actor) return;
  let entry=tailored.get(sheet);
  if(entry?.style!==style) {
    entry={style,frames:new Map()};
    tailored.set(sheet,entry);
  }
  const hit=entry.frames.get(index);
  if(hit) return hit;
  if(!pagesFor(style,"walk",sheet.actor).every(image=>image.naturalWidth)) return;
  const canvas=tailoredCel(sheet,sheet.actor,index,style);
  entry.frames.set(index,canvas);
  return canvas;
}

export function paintFrame(
  canvas: HTMLCanvasElement,
  sheet: Sheet,
  pose: NonNullable<ReturnType<typeof chooseFrame>>,
  closeUp = false,
  style:Style=0,
) {
  const { index, flip, mode } = pose;
  const dressed=fittedFrame(sheet,index,style);
  if(style && sheet.actor && !dressed && !pagesFor(style,"walk",sheet.actor).every(image=>image.complete)) return;
  const key = [sheet.actor,sheet.pose,mode,index,flip,closeUp,dressed?style:0].join(":");
  if (canvas.dataset.frame === key) return;
  const [x, y, w, h, pivot] = sheet.frames[index];
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const scale = mode === "sit" || closeUp ? 1 : Math.min(1, (262 * (window.devicePixelRatio || 1)) / h);
  canvas.width = Math.round((dressed?.width ?? w) * scale);
  canvas.height = Math.round(h * scale);
  ctx.imageSmoothingQuality = "high";
  if (flip) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }
  if(dressed) ctx.drawImage(dressed,0,0,canvas.width,canvas.height);
  else ctx.drawImage(sheet.bitmap, x, y, w, h, 0, 0, canvas.width, canvas.height);
  canvas.style.translate = dressed ? "-50% 0" : (-(flip ? w - pivot : pivot) * 100) / w + "% 0";
  canvas.dataset.frame = key;
  canvas.dataset.mode = mode;
}
