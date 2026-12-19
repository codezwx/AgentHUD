import { memo, useId } from "react";
import type { CharacterId } from "./officeModel";
import { teams } from "./teams";

// Each engraving is drawn from the outside towards the badge, then reflected
// around the dialogue. A second path cuts fine markings into the main enamel.
const skins = {
  gpt: [
    "#34285a",
    "#171632",
    "#fff1ff",
    "M55 5Q79 18 61 46L45 54 33 48Q51 37 35 18L18 9Q44 4 55 16Z",
    "M64 30Q45 1 2 5Q13 14 8 34Q21 24 23 44Q34 32 40 53Q52 41 64 45L54 34Z M44 19Q39 6 32 2Q51 3 56 23Z",
    "M5 6Q32 11 54 32L39 51Q40 27 20 14L23 42Q23 23 8 12M41 9l5-3M45 14l6-4M48 18l6-3M47 43l10-7",
  ],
  deepseek: [
    "#104474",
    "#071b42",
    "#8df7ff",
    "M21 5Q10 17 35 22C63 19 31 55 55 55L77 42 73 8Z",
    "M66 29Q52 50 37 38C25 27 36 10 3 11Q7 22 21 28Q7 27 1 42Q21 46 30 33C31 56 51 61 69 44ZM38 12a5 5 0 1 0 .1 0M20 49a3 3 0 1 0 .1 0M51 5a2 2 0 1 0 .1 0",
    "M6 13Q24 17 29 31Q21 28 5 41M35 41Q46 54 60 42M39 16l1-1",
  ],
  claude: [
    "#673524",
    "#281422",
    "#ffe2a1",
    "M36 3H78V56H36L41 50V9Z",
    "M9 44Q18 30 35 33L32 12Q45 16 55 30L59 55Q44 43 35 50Q26 40 9 44ZM27 18C8 21 6 8 21 11C23 -4 36 2 32 13C44 5 49 21 33 21C40 33 24 34 26 22C12 34 7 20 27 18Z",
    "M12 39Q27 35 35 48L51 36M14 35Q25 32 33 39M36 45L34 18Q44 22 51 33M26 16a3 3 0 1 0 .1 0M46 48v10l5-3 4 2-2-7",
  ],
  gemini: [
    "#593280",
    "#201b48",
    "#97eaff",
    "M34 30L27 2 52 13 71 8 78 49 48 56Z",
    "M32 6L38 22 53 29 38 36 32 53 25 36 10 29 25 22ZM10 3L13 11 21 14 13 17 10 25 7 17 1 14 7 11ZM44 14L55 1 61 20 56 36Z",
    "M32 9V50M12 29H50M26 23L38 35M26 35L38 23M50 14L55 7 57 18M48 44l4 5-4 6-4-6Z",
  ],
  glm: [
    "#3e394e",
    "#131421",
    "#fffdf4",
    "M26 10L61 2 78 17 73 47 34 57 21 42Z",
    "M4 18Q28 10 54 18L49 37Q43 49 30 35Q15 49 9 36ZM14 18L9 4 27 15M39 16L53 3 49 17M23 42L20 56 30 51 39 56 35 41Z",
    "M13 27Q19 33 25 27M34 27Q40 33 46 27M12 29l-2 3M46 29l2 3M30 18V34M15 21L42 21M26 46l4 4 4-4",
  ],
  grok: [
    "#662143",
    "#210f22",
    "#ffcc76",
    "M61 4L72 17 76 47 44 56 30 30Z",
    "M6 2Q17 12 38 15L31 26 40 38Q22 40 7 54Q16 27 6 2ZM32 17L52 4Q45 27 54 48L33 36 39 26ZM25 24L31 19 61 48 54 54Z",
    "M10 8Q23 30 11 47M14 13L31 19 26 26 32 34 14 42M48 11L39 19 44 26 40 33 49 41M31 25L55 49",
  ],
  hunyuan: [
    "#563043",
    "#10223a",
    "#ff726d",
    "M27 7L72 6V51L43 57 20 38Z",
    "M8 35Q29 23 39 33T68 30L60 43Q50 52 34 43T8 48ZM44 37L28 53 37 58 53 42ZM22 2L25 11 34 6 29 16 39 19 29 21 34 30 25 25 22 34 19 25 10 30 15 21 5 19 15 16 10 6 19 11Z",
    "M10 38Q27 26 38 36T65 33M16 33L16 44M19 32L19 42M33 51l4 3M22 10V26M13 19H31",
  ],
  jev: [
    "#692047",
    "#210f28",
    "#ffe2ee",
    "M29 19L50 3 72 15V48L48 55Z",
    "M56 28Q38 7 12 3L20 14 4 11 17 24 3 24 18 35 11 37Q28 51 52 38ZM16 40Q29 62 42 40Z",
    "M29 12V37M11 19L29 15 46 19M16 40L29 17 42 40M29 4L34 10 29 16 24 10ZM20 43H38M39 15L52 24",
  ],
  kimi: [
    "#302969",
    "#111531",
    "#f5e8ce",
    "M34 7Q70 10 75 31L56 53 20 51Z",
    "M34 3A25 25 0 1 0 53 39A23 23 0 0 1 34 3ZM18 40L54 8 58 12 22 44ZM42 2L45 9 52 11 45 13 42 20 39 13 32 11 39 9Z",
    "M22 39L54 11M31 28l3 3M36 24l3 3M41 20l3 3M46 16l3 3M12 24Q9 44 33 49M50 28v7M46 31h8",
  ],
  llama: [
    "#486186",
    "#222a44",
    "#fff1cf",
    "M23 10Q30 -1 43 10Q60 -2 74 12L68 45Q58 57 46 50Q34 64 21 48Z",
    "M7 19Q0 6 19 10Q25 0 34 11Q50 5 49 20Q64 30 48 41Q46 56 32 48Q21 61 13 45Q-1 45 6 32Q0 24 7 19Z",
    "M29 29C5 0 6 57 29 29C54 1 54 57 29 29ZM13 18q4-5 8-2M37 42q3 2 6-2",
  ],
  minimax: [
    "#8c4942",
    "#342030",
    "#ffe0af",
    "M38 7H74V53H42L30 41Z",
    "M7 23H55V51H7ZM5 11L51 1 53 11 7 21Z",
    "M7 32H55M14 13l7 4M25 10l7 4M36 8l7 4M14 24l6 7M26 24l6 7M38 24l6 7M13 39H48M13 44H38M30 35v12",
  ],
  mistral: [
    "#86292a",
    "#341328",
    "#ffda72",
    "M26 5H71L76 38 48 55 25 31Z",
    "M48 48L5 14Q-2 0 14 5L54 41ZM15 49L42 19Q49 10 55 18Q58 24 48 29L20 54ZM32 44Q42 28 58 26L60 31Q44 34 36 48Z",
    "M12 9l5 9M22 16l5 9M32 24l5 9M42 31l4 6M21 48L49 21M41 46l10 9 6-5-10-9M9 37l6-5-6-5-5 5Z",
  ],
  perplexity: [
    "#145257",
    "#071f2c",
    "#ffd084",
    "M37 7H69L77 39 50 55 25 38Z",
    "M9 29A21 21 0 1 0 51 29A21 21 0 1 0 9 29M30 1L35 20 58 29 35 33 30 57 25 34 2 29 25 24Z",
    "M13 29A17 17 0 1 0 47 29A17 17 0 1 0 13 29M16 44L27 25 44 14 33 33ZM17 16L43 42M30 25l4 4-4 4-4-4Z",
  ],
  qwen: [
    "#38417d",
    "#19204b",
    "#ffdf95",
    "M34 14Q50 0 66 6L76 37 52 51 30 44Z",
    "M40 49L2 27Q15 1 49 3L54 10 63 13ZM38 46L33 55 42 53Z",
    "M40 47L9 19M40 47L17 11M40 47L27 7M40 47L38 4M40 47L49 4M40 47L55 10M7 30Q23 9 59 16M12 33Q30 14 55 21M42 46Q52 43 51 55",
  ],
  rwkv: [
    "#421c74",
    "#110e2e",
    "#c9a2ff",
    "M40 5L70 11 72 40 52 54 30 18Z",
    "M62 29Q43 10 5 1L22 18 2 12 24 29 6 25 32 43 19 41Q30 53 49 53ZM23 17Q27 4 40 13L53 15 45 20 50 36 19 50 33 29Z",
    "M8 3L39 29 36 39M14 19L30 31M20 33L26 36M36 17l2-1M25 45L43 31 41 24M39 47l16-11",
  ],
  seed: [
    "#3d3280",
    "#0d214e",
    "#73fff9",
    "M37 3H56L72 17V43L55 55H41Z",
    "M6 28A24 24 0 0 1 54 28V41H48V27A18 18 0 0 0 12 27V41H6ZM3 26H16V46H3ZM44 26H57V46H44Z",
    "M8 30V42M52 30V42M20 33V39M25 26V45M30 20V50M35 29V41M40 24V45M15 50l4 4H34",
  ],
  wenxin: [
    "#283985",
    "#121536",
    "#b6ddff",
    "M42 2H68L74 34 60 56 26 48Z",
    "M5 9Q17 4 30 14Q43 4 55 9V45Q41 41 30 50Q17 41 5 45ZM2 13V49Q18 46 30 54Q43 46 58 49V13",
    "M30 14V46M5 30H16L21 21 26 39 35 16 40 30H55M11 15h9M41 15h8M10 39h11M39 39h11",
  ],
} satisfies Record<CharacterId, string[]>;

export const BubbleFrame = memo(function BubbleFrame({ id }: { id: CharacterId }) {
  const key = useId().replace(/:/g, "");
  const [base, deep, trim, shield, art, lines] = skins[id];
  const ink = teams[id].paint;
  const paint = (name: string) => "url(#" + key + name + ")";
  const block = ["minimax", "grok", "seed", "wenxin"].includes(id);
  const page = ["claude", "qwen", "mistral"].includes(id);
  const edge = block
    ? "M69 3H487L515 29 487 55H289L278 62 267 55H69L41 29Z"
    : page
      ? "M58 5Q175 0 278 6Q380 0 498 5V53Q385 49 289 56L278 62 267 56Q171 49 58 53Z"
      : "M72 3H484A26 26 0 0 1 484 55H289L278 62 267 55H72A26 26 0 0 1 72 3Z";
  return (
    <svg aria-hidden className="bubble-frame" viewBox="0 0 556 64">
      <defs>
        <linearGradient id={key + "paper"} x1="0" y1="0" x2="1" y2=".3">
          <stop stopColor={base} />
          <stop offset=".44" stopColor={deep} />
          <stop offset=".8" stopColor={deep} />
          <stop offset="1" stopColor={base} />
        </linearGradient>
        <linearGradient id={key + "metal"} x2="0" y2="1">
          <stop stopColor="white" />
          <stop offset=".22" stopColor={trim} />
          <stop offset=".6" stopColor={ink} />
          <stop offset=".78" stopColor={base} />
          <stop offset="1" stopColor={trim} />
        </linearGradient>
        <linearGradient id={key + "glass"} x1="0" x2=".85" y2=".75">
          <stop stopColor={trim} />
          <stop offset=".41" stopColor={id === "hunyuan" ? trim : ink} />
          <stop offset=".96" stopColor={base} />
        </linearGradient>
        <g id={key + "crest"} strokeWidth="1.45" strokeLinejoin="round" strokeLinecap="round">
          <path d={shield} fill={base} opacity=".48" />
          <path d={art} fill={paint("glass")} stroke={deep} strokeWidth="3.5" />
          <path d={art} fill={paint("glass")} stroke={paint("metal")} />
          <path
            d={lines}
            fill="none"
            stroke={id === "llama" ? "#2864b4" : id === "wenxin" || id === "rwkv" ? trim : deep}
            strokeWidth={id === "llama" ? 3.6 : 1.65}
          />
        </g>
      </defs>
      <path d={edge} fill={paint("paper")} stroke={paint("metal")} strokeWidth="1.75" />
      <path d="M94 8H145M411 8H462M100 50H178M378 50H456" stroke={trim} opacity=".44" />
      {["", "translate(556 0) scale(-1 1)"].map((transform, i) => (
        <g key={i} transform={transform}>
          <use href={"#" + key + "crest"} />
          <path d="M101 3l5 4-5 4-5-4Z M92 5l2 2-2 2-2-2ZM178 48l3 2-3 2-3-2Z" fill={trim} />
        </g>
      ))}
      <path d="M250 53L268 53 278 57 288 53H306L290 55 278 63 266 55Z" fill={paint("metal")} />
      <path d="M278 52L281 56 278 60 275 56Z" fill={base} />
    </svg>
  );
});
