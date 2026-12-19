// Original SVG miniatures drawn for the office from the supplied pack previews.
// Illustration references & adaptation terms (including DeepSeek CC BY-NC-SA 4.0): doc/speed-hud-scenes.md.
import { memo, useId } from "react";
import { cast, characterId, type CharacterId, type Motion } from "./officeModel";
import "./officeActor.css";

const ink = "#332743";
function Gem({ x, y, fill = "#ffe999", size = 1 }: { x: number; y: number; fill?: string; size?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`} strokeWidth="1">
      <path fill={fill} d="M0-11L3-3 11 0 3 3 0 11-3 3-11 0-3-3Z" />
      <path stroke="none" fill="white" d="M0-6L1-1 6 0 0 1Z" />
    </g>
  );
}
function Flower({ x, y, color }: { x: number; y: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y})`} strokeWidth=".8">
      {[0, 60, 120, 180, 240, 300].map((a) => (
        <ellipse key={a} cy="-5" rx="4.3" ry="6" fill={color} transform={`rotate(${a})`} />
      ))}
      <circle r="4" fill="#ffc767" />
      <path d="M-1 1Q3 1 0-2" fill="none" />
    </g>
  );
}

function Crest({ id }: { id: CharacterId | null }) {
  switch (id) {
    case "deepseek":
    case "kimi":
    case "glm":
      return (
        <>
          <path
            fill={id === "glm" ? "#373345" : "#fffaff"}
            d="M19 35Q10 29 20 24Q15 15 28 15Q29 5 41 10Q45 0 56 7Q67 -2 72 9Q85 4 88 16Q100 14 98 27L95 34Q60-2 19 35Z"
          />
          <path
            d="M26 23l-4-5M37 16l-2-5M51 12V6M66 12l2-6M80 17l3-6M91 23l4-4"
            stroke="#a99bbe"
            fill="none"
          />
          {id === "deepseek" ? (
            <>
              <path d="M28 29Q32 -3 3 8Q24 4 25 34M93 30Q119 22 109 36L100 39L110 52L90 42Z" fill="#344e99" />
              <path d="M93 32l6 11" stroke="#86c8fa" strokeWidth="4" />
            </>
          ) : id === "kimi" ? (
            <>
              <path fill="#2f3768" d="M91 25L84 10L72 29L89 34L101 56L105 38L114 32L103 16Z" />
              <Gem x={93} y={30} />
            </>
          ) : (
            <>
              <path fill="none" stroke="#fff" strokeWidth="2" d="M28 22L38 13L48 19L59 9L70 17L80 12L91 24" />
              <Gem x={86} y={29} fill="#f3f6ff" />
            </>
          )}
        </>
      );
    case "gpt":
      return (
        <>
          {[0, 1].map((i) => (
            <g key={i} transform={i ? "translate(116 0) scale(-1 1)" : ""}>
              <path fill="#fffaf3" d="M31 30C20 34 12 16 26 0Q24 14 38 20Z" />
              <path stroke="#aa99be" strokeWidth="1.6" d="M19 18l10-4M21 24l12-5M22 10l4-1" />
            </g>
          ))}
          <Flower x={90} y={40} color="#d3cedd" />
          <path d="M86 40q8-7 9 0t-6 2q-1-3 3-3" fill="none" strokeWidth="1" />
        </>
      );
    case "claude":
      return (
        <>
          <path fill="#43212c" d="M95 32L104 27L100 41L113 79L101 73L95 86L92 43Z" />
          <Flower x={91} y={31} color="#582b2c" />
          <Flower x={99} y={43} color="#a04b2d" />
          <path d="M89 13L72 33M85 12L73 25" stroke="#ffcc91" strokeWidth="2" />
        </>
      );
    case "gemini":
      return (
        <>
          <Gem x={94} y={32} fill="#fff9ff" />
          <Gem x={103} y={49} fill="#74eeff" size={0.6} />
          <Gem x={13} y={56} fill="#fcd4ff" size={0.75} />
          <path d="M54 16Q59-4 68 3Q76 10 62 12" fill="none" />
        </>
      );
    case "grok":
      return (
        <>
          <path d="M52 17Q42-3 58 2Q66 5 59 9" fill="none" />
          {[0, 1].map((i) => (
            <g key={i} transform={i ? "translate(116 0) scale(-1 1)" : ""}>
              <path d="M28 25Q11 17 9 8Q2 29 17 36L4 52L26 39Z" fill="#392237" />
              <path d="M19 25l-1 11" stroke="#dfa65b" strokeWidth="4" />
            </g>
          ))}
        </>
      );
    case "hunyuan":
      return (
        <>
          <path d="M78 34L107 19M85 41L106 29" stroke="#ffd39e" strokeWidth="3" />
          <Gem x={84} y={31} size={0.58} />
        </>
      );
    case "jev":
      return (
        <>
          <path d="M32 31Q4 32 0 12L21 20L8 0Q32 4 32 31Z" fill="white" />
          <path fill="#f166ab" d="M0 12l13 5-6 5ZM8 0L21 4L15 10Z" />
          <path d="M32 77L88 69" strokeWidth="3" />
          <path d="M38 77l3-5 3 6m30-6l3-5 3 6" strokeWidth="1.6" />
        </>
      );
    case "llama":
      return (
        <path fill="none" d="M92 37C79 23 78 48 92 37S105 49 92 37Z" stroke="#477ac1" strokeWidth="3.5" />
      );
    case "minimax":
      return (
        <>
          <path d="M14 30Q7 20 27 12L60 2Q76-1 94 16L99 24Q65 13 14 36Z" fill="#fff8ee" />
          <path d="M17 33Q51 14 94 22" fill="none" stroke="#d54c50" strokeWidth="4" />
          <path fill="#f5766b" d="M69 14V7L75 11L80 6V15Z" />
          <Flower x={20} y={34} color="#f6626c" />
        </>
      );
    case "mistral":
      return (
        <>
          <path fill="#ad383b" d="M3 38Q9 27 24 25Q28-3 60 6L87 15Q116-1 110 21Q70 14 23 41Z" />
          <path d="M8 36Q55 24 101 15" stroke="#ffd490" strokeWidth="3" />
          <path d="M31 26Q18-11 0 13Q14 10 23 27Z" fill="white" />
          <Gem x={31} y={23} />
        </>
      );
    case "perplexity":
      return (
        <>
          <path d="M75 18Q106 26 98 56" stroke="#ebb577" fill="none" strokeWidth="3" />
          <path fill="none" stroke="#ffdda0" strokeWidth="3" d="M83 41V24Q99 25 88 33H84" />
          <rect x="93" y="44" width="10" height="21" rx="5" fill="#152d38" />
        </>
      );
    case "qwen":
      return (
        <>
          <path fill="#e3e6ff" d="M18 33Q9 22 31 10Q73-4 89 19Q46 11 25 39Z" />
          <path fill="#374269" d="M18 26L10 7L36 18L28 33L13 60L8 39Z" />
          <Flower x={23} y={27} color="#afb4ed" />
          <Gem x={15} y={45} size={0.66} />
        </>
      );
    case "rwkv":
      return (
        <g stroke="#1b1235">
          <path
            fill="none"
            strokeWidth="4"
            d="M9 51C3-5 105-5 105 51M16 26L6 18M30 15L27 5M46 12L43 1M67 12L72 0M84 17L92 8M99 29L111 24"
          />
          <path fill="#41238d" d="M91 32Q100 10 110 30L116 38L108 38L115 66L92 50Z" />
          <circle cx="105" cy="29" r="2" fill="#ae8bff" stroke="none" />
        </g>
      );
    case "seed":
      return (
        <>
          <path fill="#29c5e8" d="M77 18L95 7L104 18L95 27L107 45L88 37Z" />
          <Gem x={89} y={24} fill="white" size={0.74} />
          <path d="M26 32L35 26M28 38L38 31" stroke="#e8f5ff" strokeWidth="3" />
        </>
      );
    case "wenxin":
      return (
        <>
          <circle cx={92} cy={41} r={10} fill="#5a79dc" />
          <path d="M96 41C96 31 81 39 92 47L92 36L85 44H99" stroke="#c6ecff" strokeWidth="1.5" fill="none" />
        </>
      );
    default:
      return <Gem x={90} y={33} />;
  }
}

const bangs = [
  "M17 57C8 2 93-6 98 52Q83 46 75 31Q75 43 82 49Q60 45 54 28Q53 42 38 49L40 40Q31 54 17 57Z",
  "M16 59Q7 12 56 11Q94 9 99 56Q86 54 79 37L80 47Q68 44 67 30Q57 52 38 54L46 44Q27 56 16 59Z",
  "M16 60Q11 13 53 11Q95 7 99 59L88 50L83 40L83 49L63 49L59 39L58 51L32 50L29 42L25 54Z",
  "M16 53Q16 12 58 11Q97 10 99 53L88 51L83 43L82 51L57 50L49 37L51 51L33 51L29 39L26 51Z",
];
export const Chibi = memo(function Chibi({
  packId,
  color,
  motion = "work",
  dir = 1,
  standing = false,
  commute = false,
}: {
  packId?: string;
  color: string;
  motion?: Motion;
  dir?: number;
  standing?: boolean;
  commute?: boolean;
}) {
  const id = characterId(packId);
  const [tone, tips, iris, dress, trim, fringe, style] = id
    ? cast[id]
    : ([color, "#415575", color, "#33475a", "#b9ffed", 2, "bob"] as const);
  const uid = useId();
  const fill = "url(#" + uid + ")";
  const sleepy = motion === "nap" || motion === "pause";
  const smile = motion === "stretch" || motion === "reply" || motion === "wave";
  const ears = id === "glm" || id === "gemini" || id === "llama";
  return (
    <svg
      className={"chibi pose-" + motion}
      data-pack-id={id ?? "other"}
      data-direction={dir}
      viewBox={standing ? "0 0 116 168" : "0 0 116 119"}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={uid} x1="0" y1="0" x2=".18" y2="1">
          <stop stopColor={tone} />
          <stop offset=".25" stopColor={tone} />
          <stop offset=".5" stopColor={tips} stopOpacity=".86" />
          <stop offset="1" stopColor={tips} />
        </linearGradient>
        <radialGradient id={uid + "skin"} cx=".48" cy=".63" r=".58">
          <stop stopColor="#fff8ea" />
          <stop offset=".62" stopColor="#ffe7d8" />
          <stop offset="1" stopColor="#f8b69e" />
        </radialGradient>
        <linearGradient id={uid + "eye"} x2="0" y2="1">
          <stop stopColor={ink} />
          <stop offset=".58" stopColor={iris} />
          <stop offset="1" stopColor="#fff0b9" />
        </linearGradient>
        <radialGradient id={uid + "blush"}>
          <stop stopColor="#fe7080" stopOpacity=".85" />
          <stop offset="1" stopColor="#ff8a7a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={uid + "coat"} x2=".6" y2="1">
          <stop stopColor={dress} />
          <stop offset=".6" stopColor={dress} />
          <stop offset="1" stopColor={tips} />
        </linearGradient>
        <marker
          id={uid + "palm"}
          viewBox="-9 -9 18 18"
          markerUnits="userSpaceOnUse"
          refX="0"
          refY="0"
          markerWidth="19"
          markerHeight="19"
        >
          <circle r="7.3" fill="#ffe0c9" stroke={ink} strokeWidth="1.7" />
        </marker>
      </defs>
      <g stroke={ink} strokeWidth="1.9" strokeLinejoin="round" strokeLinecap="round">
        <g className="head rear-hair">
          {style !== "bob" &&
            [0, 1].map((i) => (
              <g key={i} transform={i ? "translate(116 0) scale(-1 1)" : ""}>
                <path
                  fill={fill}
                  d={
                    style === "tails"
                      ? "M33 32Q-4 12 6 60Q16 88-3 98Q23 106 23 76Q31 96 9 110Q39 104 32 70Z"
                      : style === "waves"
                        ? "M32 37C-4 42 21 72 4 85Q-6 96 11 106Q5 92 24 89Q9 110 34 110L49 66Z"
                        : "M29 36Q13 40 14 80Q13 109 4 108Q23 113 28 98L23 110L43 107L47 43Z"
                  }
                />
              </g>
            ))}
          <path
            fill={fill}
            d={
              style === "bob"
                ? "M19 44Q12 78 8 81L21 80L17 91L94 91L92 83L108 81L98 43Z"
                : "M16 56Q22 3 70 13Q105 17 100 71L102 104L13 108Z"
            }
          />
        </g>
        {id === "gpt" &&
          [0, 1].map((i) => (
            <g key={i} transform={i ? "translate(116 0) scale(-1 1)" : ""}>
              <path
                d="M39 94Q17 68-6 78Q7 81 4 101Q14 91 21 105Q28 97 39 110Z"
                fill="#f6f0ff"
                strokeWidth="1.5"
              />
              <path d="M4 82Q14 84 20 100L31 98Z" fill="#b4ace7" stroke="none" />
            </g>
          ))}
        {id === "deepseek" && (
          <path
            d="M29 109Q-3 112 7 80Q-6 72 -6 63Q6 61 11 71Q22 62 27 65Q24 79 14 81Q10 96 31 93Z"
            fill="#425898"
            strokeWidth="1.6"
          />
        )}
        {id === "gemini" && <path d="M76 104Q119 117 110 77" stroke="#db91ea" fill="none" strokeWidth="5" />}
        {standing && (
          <>
            {[0, 1].map((i) => (
              <g className={"leg foot" + i} key={i}>
                <rect x={i ? 62 : 39} y="126" width="14" height="31" rx="6" fill="#fff6ed" />
                <path d={i ? "M61 150H77Q89 154 84 163H61Z" : "M38 150H54Q65 154 61 163H38Z"} fill={tips} />
                <path stroke={trim} d={i ? "M64 155h10" : "M41 155h10"} />
              </g>
            ))}
            <g className="skirt">
              <path fill={"url(#" + uid + "coat)"} d="M34 103Q31 115 18 132Q55 147 98 132Q84 115 81 103Z" />
              <path stroke={trim} strokeWidth="4" d="M23 130Q57 142 93 130" fill="none" />
              {id === "deepseek" || id === "kimi" ? (
                <path
                  fill="#fff7ed"
                  d="M38 109H76L82 124Q80 132 73 129Q63 137 58 132Q51 137 44 129Q36 131 33 124Z"
                />
              ) : id === "gpt" || id === "claude" || id === "qwen" || id === "mistral" ? (
                <>
                  <path fill="#fff7e9" stroke={trim} d="M48 110L39 134Q57 140 75 134L66 110Z" />
                  <Gem x={57} y={122} fill={trim} size={0.65} />
                </>
              ) : (
                <path d="M29 122Q59 134 87 122" stroke={trim} opacity=".65" fill="none" />
              )}
              <path d="M34 110H82" stroke={trim} strokeWidth="3" />
              <circle cx="57" cy="110" r="3" fill="#ffe194" />
              <path stroke={ink} opacity=".32" d="M44 113L36 131M56 113L55 132M69 113L78 131" fill="none" />
            </g>
          </>
        )}
        <g className="body">
          <path fill={"url(#" + uid + "coat)"} d="M27 115Q22 83 56 82Q93 82 90 115Z" />
          <path fill={trim} d="M35 87L47 107L57 95L69 107L80 87Z" />
          <path fill={dress} d="M43 86L57 99L72 86L64 85L57 92L49 85Z" />
          <path stroke="#fff9" strokeWidth="1.6" d="M31 103l3-7M79 92l6 8" />
          {id === "hunyuan" ? (
            <path d="M30 82Q48 93 82 79L84 91L65 95L76 113L62 115L51 96Q27 98 30 82Z" fill="#cc3645" />
          ) : id === "llama" ? (
            <path
              fill="none"
              d="M57 101C42 88 42 114 57 101S73 115 57 101Z"
              stroke={trim}
              strokeWidth="2.8"
            />
          ) : (
            <>
              <path
                d="M44 93L57 97L70 93L68 105L57 100L45 105Z"
                fill={id === "deepseek" || id === "kimi" ? "#2e3864" : trim}
              />
              <Gem x={57} y={99} size={0.48} />
            </>
          )}
        </g>
        <g className="head">
          {ears &&
            [0, 1].map((i) => (
              <g key={i} transform={i ? "translate(116 0) scale(-1 1)" : ""}>
                <path fill={fill} d={id === "glm" ? "M23 42L-2 22L41 26Z" : "M17 44Q7 20 13 2Q29 7 40 22Z"} />
                <path
                  fill="#f4a3bf"
                  stroke="none"
                  d={id === "glm" ? "M21 36L7 26L28 28Z" : "M19 33L16 11L29 24Z"}
                />
              </g>
            ))}
          <path fill={"url(#" + uid + "skin)"} d="M18 50Q15 88 57 89Q103 89 98 49L71 29L35 32Z" />
          <path
            stroke="none"
            fill="#eea087"
            opacity=".6"
            d="M19 61L37 52L36 56L61 52L68 42L75 52L90 54L97 63L90 30L28 30Z"
          />
          <path
            fill={fill}
            d="M18 39Q9 55 21 86L27 92Q23 68 31 43M92 33Q110 51 95 87Q90 89 85 93Q93 71 83 49"
          />
          <path fill={fill} d={bangs[fringe]} />
          <g fill="none" strokeWidth="1.1">
            <path stroke="#fffc" d="M22 35Q34 13 59 13Q81 13 93 35M24 54Q20 64 24 78M92 54Q97 66 90 79" />
            <path
              stroke={tips}
              opacity=".8"
              d={
                fringe < 2
                  ? "M55 19Q51 34 32 46M65 23Q68 36 58 43M80 29Q84 41 91 45"
                  : "M43 22Q37 31 39 44M67 23L70 43M80 31L84 41"
              }
            />
            <path stroke="#fff7" strokeWidth="3.6" d="M19 61L20 66M94 59L94 65" />
          </g>
          <path
            stroke="white"
            opacity=".46"
            strokeWidth="4"
            d="M31 30Q37 24 45 23M51 21L54 21M77 24L83 29"
            fill="none"
          />
          <path stroke="#fff8ed" opacity=".8" strokeWidth="2" d="M35 24L39 22M81 23L84 25" />
          {[40, 76].map((x, i) => (
            <g key={x} transform={`translate(${x} 65)`}>
              <ellipse
                cx={i ? 8 : -8}
                cy="10"
                rx="11"
                ry="6.2"
                fill={"url(#" + uid + "blush)"}
                stroke="none"
              />
              <path
                transform={"translate(" + (i ? 6 : -10) + " 10)"}
                d="M0 0l1-2m2 2l1-2m2 2l1-2"
                stroke="#d95c68"
                opacity=".58"
                strokeWidth="1"
              />
              <path d="M-6-12q5-3 10-1" stroke={tips} strokeWidth="1.4" fill="none" />
              {sleepy || smile ? (
                <path d={sleepy ? "M-6 1q6 5 12 0" : "M-6 2q6-9 12 0"} strokeWidth="3.2" fill="none" />
              ) : (
                <g className="eyes">
                  <ellipse rx="8.4" ry="10" fill="white" stroke="none" />
                  <g style={{ translate: motion === "coffee" ? "-2px 1px" : "1px 0" }}>
                    <ellipse rx="7.5" ry="9.8" fill={ink} stroke="none" />
                    <ellipse cy="1.3" rx="6.6" ry="8.1" fill={"url(#" + uid + "eye)"} stroke="none" />
                    <ellipse cy="-.5" rx="3.5" ry="5" fill={ink} stroke="none" />
                    <circle cx="-3" cy="-4.4" r="3" fill="white" stroke="none" />
                    <path fill="white" stroke="none" d="M3 0L4 2.5 6 3.5 4 4.2 3 7 2 4.4 0 3.5 2 2.6Z" />
                    <circle cx="-3" cy="5" r="1.2" fill="white" stroke="none" />
                  </g>
                  <path
                    d={i ? "M-7-6Q0-12 10-7L12-10L9-5L12-6" : "M7-6Q0-12-10-7L-12-10L-9-5L-12-6"}
                    strokeWidth="2.4"
                    fill="none"
                  />
                </g>
              )}
            </g>
          ))}
          <path
            d={smile ? "M53 76Q58 78 63 76Q59 88 53 76Z" : sleepy ? "M55 79h5" : "M54 77q4 4 8 0"}
            fill={smile ? "#fb8991" : "none"}
            stroke="#733e50"
            strokeWidth="1.6"
          />
          <Crest id={id} />
        </g>
        {[0, 1].map((i) => (
          <g key={i} transform={i ? "translate(116 0) scale(-1 1)" : ""}>
            <g className={"arm arm" + i}>
              <path className="sleeve" stroke={ink} strokeWidth="16" fill="none" />
              <path
                className="sleeve"
                stroke={dress}
                strokeWidth="12"
                fill="none"
                markerEnd={"url(#" + uid + "palm)"}
              />
            </g>
          </g>
        ))}
        {commute && (
          <g className="satchel">
            <path d="M12 122v-5q6-6 12 0v5" strokeWidth="3" fill="none" />
            <rect x="4" y="122" width="30" height="22" rx="5" fill="#945742" />
            <path d="M5 128l14 6 14-6" stroke="#f5bc74" fill="none" />
            <rect x="16" y="130" width="6" height="6" fill="#ffd789" />
          </g>
        )}
        <g className="mug">
          <path d="M-9 4q-11-1-7 7q2 4 8 3" strokeWidth="4" stroke="#ffdabd" fill="none" />
          <path d="M-10 0H10L8 17Q0 23-8 17Z" fill="#fff4de" strokeWidth="1.4" />
          <ellipse rx="10" ry="3" fill="#754739" stroke="#ffcfaa" strokeWidth="2" />
          <path d="M-3 8q-2-4 3-1q5-3 3 1l-3 5Z" stroke="none" fill={tips} />
          <path
            className="steam"
            d="M-2 -6Q-6 -9-2 -12T-2 -18M3-6q-3-4 1-7"
            stroke="white"
            strokeWidth="1.5"
            fill="none"
          />
        </g>
      </g>
    </svg>
  );
});
