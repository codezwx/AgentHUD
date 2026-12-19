import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";
import type { WallpaperEntry } from "../types";
import {
  peekWallpaperThumb,
  registerThumbMount,
  requestWallpaperThumb,
  type WallpaperThumbResult,
} from "./wallpaperThumb";

type Settlement = { entry: WallpaperEntry; state: WallpaperThumbResult["state"] };

interface PreviewProps {
  entry: WallpaperEntry;
  label: string;
  hovered: boolean;
}

// 同一滚动容器共用观察器。窗口隐藏时仅通知预取范围内的卡片卸载媒体。
function createPool(root: Element | null) {
  const cards = new Map<Element, (near: boolean) => void>();
  const nearby = new Set<Element>();
  const visibility = () => {
    for (const card of nearby) cards.get(card)?.(!document.hidden);
  };
  document.addEventListener("visibilitychange", visibility);
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const update = cards.get(target);
      if (!update) continue;
      if (isIntersecting) nearby.add(target);
      else nearby.delete(target);
      update(isIntersecting && !document.hidden);
    }
  }, { root, rootMargin: "480px 0px" });
  return { cards, nearby, observer, visibility };
}

const pools = new Map<Element | null, ReturnType<typeof createPool>>();

export function WallpaperThumbPreview(props: PreviewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  // 只记状态，不让离屏卡片继续引用已被缓存淘汰的图片。
  const settled = useRef<Settlement | null>(null);
  const path = props.entry.previewPath;
  useEffect(() => registerThumbMount(path), [path]);
  useEffect(() => {
    const card = rootRef.current;
    if (!card) return;
    const root = card.closest(".overflow-y-auto, .db-main");
    const pool = pools.get(root) ?? createPool(root);
    pools.set(root, pool);
    pool.cards.set(card, setNear);
    pool.observer.observe(card);
    return () => {
      pool.observer.unobserve(card);
      pool.nearby.delete(card);
      pool.cards.delete(card);
      if (!pool.cards.size) {
        pool.observer.disconnect();
        document.removeEventListener("visibilitychange", pool.visibility);
        pools.delete(root);
      }
    };
  }, []);

  return (
    <div className="db-wpthumb" ref={rootRef}>
      {near && <NearbyPreview key={path} {...props} settled={settled} />}
    </div>
  );
}

// React 19 回调 ref 在视频卸载时释放媒体源。稳定引用避免普通重渲染重启解码。
function bindVideo(video: HTMLVideoElement | null) {
  if (!video) return;
  video.muted = true;
  video.src = video.dataset.src!;
  return () => {
    video.pause();
    video.removeAttribute("src");
    video.load();
  };
}

function NearbyPreview({ entry, label, hovered, settled }: PreviewProps & {
  settled: React.RefObject<Settlement | null>;
}) {
  const { t } = useI18n();
  const url = convertFileSrc(entry.previewPath);
  const isVideo = entry.kind === "video";
  const [result, setResult] = useState<WallpaperThumbResult | null>(() =>
    peekWallpaperThumb(entry.previewPath),
  );
  const [imgIn, setImgIn] = useState(false);
  const [preview, setPreview] = useState(false);
  const [livePlaying, setLivePlaying] = useState(false);
  const directVideoRef = useRef<HTMLVideoElement | null>(null);
  const bindDirectVideo = useCallback((video: HTMLVideoElement | null) => {
    directVideoRef.current = video;
    return bindVideo(video);
  }, []);

  useEffect(() => {
    const last = settled.current;
    const cached = peekWallpaperThumb(entry.previewPath);
    if (last?.entry === entry && last.state === "failed") {
      setResult({ state: "failed" });
      return;
    }
    if (cached) {
      setResult(cached);
      if (last?.entry === entry && last.state === "ready") return;
    }
    let active = true;
    const request = requestWallpaperThumb(entry);
    void request.promise.then((next) => {
      if (!active || !next) return;
      settled.current = { entry, state: next.state };
      setResult(next);
    });
    return () => {
      active = false;
      request.cancel();
    };
  }, [entry, settled]);

  // ready 首次出现 160ms 淡入：先绘制一帧再加 is-in，保证过渡生效
  useEffect(() => {
    if (result?.state !== "ready") return;
    const timer = window.setTimeout(() => setImgIn(true), 30);
    return () => window.clearTimeout(timer);
  }, [result]);

  // 快速划过卡片时不启动视频解码，离开时立即卸载。
  useEffect(() => {
    if (!hovered || !isVideo) {
      setPreview(false);
      setLivePlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setPreview(true), 120);
    return () => window.clearTimeout(timer);
  }, [hovered, isVideo]);

  // direct 退回 <video> 现状写法时，hover 播放 / 离开暂停并回 0 同现状
  useEffect(() => {
    const v = directVideoRef.current;
    if (!v) return;
    if (hovered && preview) {
      v.currentTime = 0;
      // 静默失败：自动播放被拒时保留首帧静态预览即可
      v.play().catch(() => {});
    } else {
      v.pause();
      v.currentTime = 0;
    }
  }, [hovered, preview, result]);

  return (
    <>
      {result?.state === "ready" ? (
        <>
          <img
            src={result.src}
            alt={label}
            decoding="async"
            className={`db-wpthumb__img${imgIn ? " is-in" : ""}`}
          />
          {isVideo && hovered && preview && (
            <video
              ref={bindVideo}
              className={`db-wpthumb__live${livePlaying ? " is-playing" : ""}`}
              data-src={url}
              muted
              loop
              playsInline
              autoPlay
              preload="auto"
              onPlaying={() => setLivePlaying(true)}
            />
          )}
        </>
      ) : result?.state === "failed" ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-slate-400">
          <span
            className="text-[14px] leading-none"
            title={t(isVideo ? "theme.libraryKindVideo" : "theme.libraryKindImage")}
          >
            {isVideo ? "🎬" : "🖼"}
          </span>
          <span className="text-[8px]">{t("theme.previewUnavailable")}</span>
        </div>
      ) : result?.state === "direct" ? (
        isVideo ? (
          <video
            ref={bindDirectVideo}
            data-src={`${url}#t=0.1`}
            muted
            loop
            playsInline
            preload="metadata"
            onError={() => setResult({ state: "failed" })}
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <img
            src={url}
            alt={label}
            loading="lazy"
            onError={() => setResult({ state: "failed" })}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )
      ) : (
        <span className="db-wpthumb__skeleton">
          {isVideo ? (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              {/* 视频线条图标：胶片框 + 播放三角 */}
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <path d="m10 9 5 3-5 3z" />
            </svg>
          ) : (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              {/* 图片线条图标：相框 + 太阳 + 山形 */}
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <circle cx="9" cy="10" r="1.5" />
              <path d="m21 15-4.5-4.5L9 18" />
            </svg>
          )}
        </span>
      )}
    </>
  );
}
