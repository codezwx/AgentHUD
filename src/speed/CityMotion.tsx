import { memo, useEffect, useRef } from "react";
import { sites, flowRate, type Weather } from "./cityModel";
import { appearance, type Member } from "./roster";
import { characterPaint } from "./teams";

interface Lights {
  night: boolean;
  district: (Member | undefined)[];
  tps: number;
  weather: Weather;
  record: boolean;
}

// Keep the painting static. Only lights, reflections, precipitation and
// traffic use the transparent animation layer. Retain distance across samples.
export function HarborLights(props: Lights) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = useRef(props);
  current.current = props;
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const c = ctx;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let time = 0,
      distance = 0,
      last = 0,
      timer = 0,
      speed = 0;
    const mod = (v: number, n: number) => ((v % n) + n) % n;
    function stroke(x: number, y: number, u: number, v: number, color: string, width = 1) {
      c.lineWidth = width;
      c.strokeStyle = color;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(u, v);
      c.stroke();
    }
    function flare(x: number, y: number, r: number, color: string) {
      const glow = c.createRadialGradient(x, y, 0, x, y, r);
      glow.addColorStop(0, "#fff");
      glow.addColorStop(0.13, color);
      glow.addColorStop(1, "transparent");
      c.fillStyle = glow;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    function draw(now: number) {
      timer = 0;
      if (document.hidden) return;
      const { weather, record, tps, district, night } = current.current;
      const still = reduced.matches;
      const dt = still ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      speed += (flowRate(tps) - speed) * (still ? 1 : dt * 2);
      time += dt;
      distance += dt * (0.36 + speed * 1.5);
      c.clearRect(0, 0, 1536, 1024);
      c.globalCompositeOperation = "lighter";
      if (night)
        for (let i = 0; i < 42; i++) {
          const x = mod(i * 619, 1536),
            y = mod(i * 103, 310);
          c.globalAlpha = 0.33 + 0.28 * Math.sin(time * 1.7 + i * 23);
          flare(x, y, i % 5 ? 3 : 7, "#98caff");
        }
      // White-hot streaks fan out during a new daily throughput record.
      if (!still && night && weather === "clear")
        for (let i = 0; i < (record ? 10 : 1); i++) {
          const p = mod(time * (record ? 0.65 : 0.09) + i * 0.713, 1) * (record ? 1 : 6);
          if (p > 1) continue;
          const x = mod(1120 + i * 571, 1470) - p * 345,
            y = 30 + mod(i * 29, 116) + p * 178;
          c.globalAlpha = Math.sin(p * Math.PI);
          const tail = c.createLinearGradient(x, y, x + 167, y - 86);
          tail.addColorStop(0, "#fff");
          tail.addColorStop(1, "#67bfff00");
          c.fillStyle = tail;
          c.beginPath();
          c.moveTo(x, y - 1.8);
          c.lineTo(x + 167, y - 86);
          c.lineTo(x, y + 1.8);
          c.fill();
          flare(x, y, 14, "#66baff");
        }
      // Color each roof and the strip of water below it independently.
      district.forEach((m, i) => {
        if (!m) return;
        const [x, y] = sites[i];
        const ink = characterPaint(appearance(m)?.packId, m.color);
        const strength = flowRate(m.tps * 3);
        c.globalAlpha = 0.1 + 0.22 * strength;
        const beam = c.createLinearGradient(x, 626, x, y - 130);
        beam.addColorStop(0, "transparent");
        beam.addColorStop(0.6, ink);
        beam.addColorStop(1, "transparent");
        c.fillStyle = beam;
        c.fillRect(x - 4, y - 130, 8, 756 - y);
        flare(x, y, 37 + 16 * Math.sin(time * 2 + i), ink);
        for (let j = 0; j < 40; j++) {
          const h = mod(j * 89 + time * 15, 390);
          const dx = Math.sin(j * 412 + time * 2) * (15 + h * 0.13);
          c.globalAlpha = (0.14 + strength * 0.45) * (0.6 + 0.4 * Math.sin(j * 19 + time * 3));
          stroke(x + dx - 10, 629 + h, x + dx + 14 + (j % 7), 629 + h, ink, 2.4);
        }
      });
      // Show the active links to the central exchange as pulses on arcs.
      for (let i = 1; i < sites.length; i++) {
        const m = district[i];
        if (!m || !district[0]) continue;
        const [x, y] = sites[i],
          [u, v] = sites[0];
        const ink = characterPaint(appearance(m)?.packId, m.color);
        const mid = Math.min(y, v) - 185;
        c.globalAlpha = 0.25;
        c.lineWidth = 1.8;
        c.strokeStyle = ink;
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo((x + u) / 2, mid, u, v);
        c.stroke();
        if (still) continue;
        c.globalAlpha = 0.95;
        const p = mod(distance * 0.38 + i * 0.34, 1);
        flare(x + (u - x) * p, y * (1 - p) ** 2 + 2 * mid * p * (1 - p) + v * p * p, 13, ink);
      }
      c.globalCompositeOperation = "source-over";
      if (weather !== "clear") {
        const rain = weather === "rain";
        for (let i = 0; i < (rain ? 275 : 124); i++) {
          const k = 1 + (i % 6) * 0.25;
          const x =
            mod(i * 617 - time * (rain ? 115 : 19) * k + (rain ? 0 : 26 * Math.sin(time + i * 3)), 1580) - 22;
          const y = mod(i * 137 + time * (rain ? 660 : 50) * k, 1080) - 36;
          c.globalAlpha = (rain ? 0.12 : 0.3) + 0.16 * Math.sin(i + time) + k * 0.1;
          if (rain) stroke(x, y, x - 2.5 * k, y + 14 * k, "#b8dafc", 1.3);
          else {
            c.fillStyle = "#fff";
            c.beginPath();
            c.arc(x, y, 1.45 * k, 0, 2 * Math.PI);
            c.fill();
          }
        }
      }
      c.globalAlpha = 1;
      // A static snapshot is enough in reduced motion. Refresh the lamp colors
      // on the same cadence as the data, without running an animation loop.
      timer = window.setTimeout(() => draw(performance.now()), still ? 1000 : 1000 / 24);
    }
    function resume() {
      clearTimeout(timer);
      last = performance.now();
      if (!document.hidden) draw(last);
    }
    resume();
    reduced.addEventListener("change", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearTimeout(timer);
      reduced.removeEventListener("change", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  return <canvas className="city-lights" width={1536} height={1024} ref={canvas} aria-hidden />;
}

const Express = memo(function Express() {
  return (
    <g className="city-express">
      <path
        d="M0 28 Q10 8 59 3H435Q468 3 500 21L510 29V33H0Z"
        fill="url(#cityHull)"
        stroke="#293357"
        strokeWidth="1.5"
      />
      <path d="M9 22L44 11H460L497 22Z" fill="#0f2851" />
      <path d="M50 16.7H454" stroke="#fff1c4" strokeWidth="7.6" strokeDasharray="12 4" />
      <path d="M12 26H498" stroke="#0696da" strokeWidth="3" />
      <path d="M105 4V32M205 4V32M305 4V32M405 4V32" stroke="#1c2945" strokeWidth="4" />
      <path d="M3 27H19M494 26H509" stroke="#fff" strokeWidth="4" />
      <path d="M509 26L572 33H506Z" fill="#bdffffa8" />
      <path d="M3 28H-123" stroke="url(#cityTrail)" strokeWidth="5" />
    </g>
  );
});

function useTravelSpeed(rate: number) {
  const rail = useRef<SVGSVGElement>(null);
  useEffect(() => {
    // Adjust the running animation's playback speed without resetting its phase.
    for (const a of rail.current?.getAnimations({ subtree: true }) ?? []) a.updatePlaybackRate(rate);
  }, [rate]);
  return rail;
}

export function Ferry({ model }: { model?: Member }) {
  const boat = useTravelSpeed(0.65 + 1.05 * flowRate((model?.tps ?? 0) * 3));
  return (
    <svg
      className="city-ferry"
      ref={boat}
      viewBox="0 0 1536 140"
      aria-hidden
      style={{ color: model ? characterPaint(appearance(model)?.packId, model.color) : undefined }}
    >
      <defs>
        <linearGradient id="wake">
          <stop stopColor="#bcf8ff" />
          <stop offset="1" stopColor="#91f0ff00" />
        </linearGradient>
      </defs>
      <g>
        <path d="M7 74L300 66 162 73 345 83 165 79 193 86 22 77Z" fill="url(#wake)" />
        <path
          d="M6 56L42 52 67 25 116 25 135 41 160 42 174 63 155 73 30 73Z"
          fill="#071537"
          stroke="#101539"
          strokeWidth="3"
        />
        <path d="M79 26V7H83L89 25H124L144 44H160L166 53H22L47 49 62 29Z" fill="#dce4ff" />
        <path d="M57 40L66 31H119L132 40ZM39 55L49 45H157L164 55Z" fill="#10234e" />
        <path d="M52 49H157M72 35H121" stroke="#ffe2a2" strokeWidth="6" strokeDasharray="8 3" />
        <path d="M12 58H174L168 64H22Z" fill="currentColor" />
        <path d="M23 65L150 68H39Z" fill="#fff" />
        <circle cx="81" cy="7" r="3" fill="#ff7364" />
        <path d="M10 58H25M163 59H173" stroke="white" strokeWidth="4" />
        <path
          d="M32 76H164M47 83H145M32 92H88M116 95H152M53 104H121M96 113H131"
          stroke="currentColor"
          strokeWidth="4"
          strokeDasharray="24 5 13 8"
          opacity=".55"
        />
      </g>
    </svg>
  );
}

export function SkyRail({ tps }: { tps: number }) {
  const rail = useTravelSpeed(0.6 + 1.6 * flowRate(tps));
  return (
    <svg className="city-rail" viewBox="0 0 1536 130" ref={rail} aria-hidden>
      <defs>
        <linearGradient id="cityHull" x2="0" y2="1">
          <stop stopColor="white" />
          <stop offset=".45" stopColor="#7492c6" />
          <stop offset=".72" stopColor="#e6f3ff" />
          <stop offset="1" stopColor="#5b77a1" />
        </linearGradient>
        <linearGradient id="cityTrail">
          <stop stopColor="#ff548000" />
          <stop offset="1" stopColor="#ff5587" />
        </linearGradient>
        <pattern id="cityTruss" width="192" height="130" patternUnits="userSpaceOnUse">
          <path fill="#081735" d="M0 58h100l-30 21-9 51H39l-8-51Z" />
          <path fill="#394972" d="M0 59h100L69 72H29Z" />
          <path d="M45 76V130" stroke="#48bade" strokeWidth="2" />
          <path d="M0 44h192v18H0z" fill="#0a1934" />
          <path d="M0 49H192" stroke="#7589ab" strokeWidth="5" strokeDasharray="2 6" />
          <path d="M0 59H192" stroke="#4dc6ff" strokeWidth="2" strokeDasharray="42 6" />
          <path d="M0 45H192" stroke="#ffc482" strokeWidth="2" />
          <path d="M0 38H192" stroke="#142041" strokeWidth="6" />
        </pattern>
      </defs>
      <Express />
      <rect width="1536" height="130" fill="url(#cityTruss)" />
    </svg>
  );
}
