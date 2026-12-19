import type { CSSProperties } from "react";
import furnishings from "./furnishings.webp";

// Bounds in a single locally bundled transparent atlas. Sprites share the decoded bitmap.
const items = [
  [10, 493, 206, 183],
  [220, 480, 203, 191],
  [428, 497, 185, 167],
  [619, 517, 207, 141],
  [829, 469, 211, 209],
  [1055, 484, 183, 193],
  [21, 688, 176, 169],
  [213, 681, 202, 176],
  [425, 684, 177, 174],
  [622, 678, 173, 182],
  [815, 684, 201, 171],
  [1026, 689, 222, 168],
  [21, 862, 162, 191],
  [184, 870, 238, 184],
  [416, 862, 184, 189],
  [615, 865, 212, 186],
  [824, 886, 211, 164],
  [1040, 858, 197, 188],
  [4, 1055, 191, 184],
  [202, 1055, 196, 184],
  [404, 1055, 200, 184],
  [611, 1055, 199, 184],
  [822, 1055, 208, 152],
  [1042, 1088, 212, 144],
  [45, 0, 562, 236],
  [643, 0, 573, 234],
  [43, 236, 565, 246],
  [640, 229, 572, 253],
];
export function sprite(index: number): CSSProperties {
  const [x, y, w, h] = items[index];
  return {
    backgroundImage: "url(" + furnishings + ")",
    backgroundSize: 125400 / w + "% " + 125400 / h + "%",
    backgroundPosition: (100 * x) / (1254 - w) + "% " + (100 * y) / (1254 - h) + "%",
    aspectRatio: w + "/" + h,
  };
}
