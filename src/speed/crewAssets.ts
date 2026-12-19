import type { CharacterSourceAdapter, SpeedCharacterPack } from "./types";
import { POSE_BANDS } from "./speedModel";
import { VENDORS } from "./vendors";
import { characterId } from "./officeModel";
import { WORK_POSES } from "./rig/motion";
import packs from "./crewPacks.json";

// Offline stage assets do not participate in the installed library or its updater.
const builtins = new Map<string, SpeedCharacterPack>();
for (const v of VENDORS) {
  const id = characterId(v.packId);
  if (!id) continue;
  const { version, motion } = packs[id];
  builtins.set(id, {
    id,
    dir: "crew/" + id,
    packVersion: version,
    origin: "crew",
    motion,
    name: { en: v.en, "zh-Hans": v.zh },
    vendors: v.manifestVendors,
    accent: v.accent,
    artist: null,
    license: null,
    poses: [...POSE_BANDS],
    states: ["greet", ...WORK_POSES],
    previewPath: null,
  });
}
export function crewPack(id: string) {
  return builtins.get(id);
}
export function crewAsset(id: string, pose: string, ext: "rig" | "webp") {
  const pack = crewPack(id);
  if (!pack || !(pack.poses.includes(pose) || pack.states.includes(pose))) throw Error("Invalid crew pose");
  return "./crew-rig/" + pack.id + "-" + pack.packVersion + "-" + pose + "." + ext;
}
export const crewAdapter: CharacterSourceAdapter = {
  async listPacks() {
    return Array.from(builtins.values());
  },
  async loadRig(id, pose) {
    const response = await fetch(crewAsset(id, pose, "rig"));
    if (!response.ok || !response.body) throw Error("Missing crew rig");
    return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json();
  },
  async loadAtlas(id, pose) {
    const response = await fetch(crewAsset(id, pose, "webp"));
    if (!response.ok) throw Error("Missing crew texture");
    return response.arrayBuffer();
  },
};

// Route a pose's rig and atlas together. Never mix a custom character with
// artwork selected by a vendor alias, even when the folder has a familiar id.
export function workStage(
  id: string,
  installed: SpeedCharacterPack | null,
  local: CharacterSourceAdapter,
): { pack: SpeedCharacterPack | null; adapter: CharacterSourceAdapter } {
  const builtin = crewPack(id);
  if (!builtin) return { pack: installed, adapter: local };
  if (!installed) return { pack: builtin, adapter: crewAdapter };
  if (installed.origin !== "agenthud" || installed.id !== id || installed.packVersion > builtin.packVersion)
    return { pack: installed, adapter: local };
  const missing = WORK_POSES.filter(pose => !installed.states.includes(pose));
  if (!missing.length) return { pack: installed, adapter: local };
  const source = (packId: string, pose: string) =>
    packId === id && missing.some(key => key === pose) ? crewAdapter : local;
  return {
    pack: { ...installed, states: [...installed.states, ...missing] },
    adapter: {
      ...local,
      loadRig: (packId, pose) => source(packId, pose).loadRig(packId, pose),
      loadAtlas: (packId, pose) => source(packId, pose).loadAtlas(packId, pose),
    },
  };
}
