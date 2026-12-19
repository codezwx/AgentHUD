import type { SpeedHudConfig } from "../../speed/types";
import { ToggleSwitch } from "./controls";

export function AmbientSettings({
  config,
  disabled,
  update,
  zh,
}: {
  config: SpeedHudConfig;
  disabled: boolean;
  update: (patch: Partial<SpeedHudConfig>) => Promise<void>;
  zh: boolean;
}) {
  const title = zh ? "桌面动态壁纸 · 霓虹都市" : "Desktop wallpaper · Neon City";
  return (
    <>
      {/Windows/i.test(navigator.userAgent) && (
        <section className="db-set-row">
          <div className="db-set-row__text">
            <h2 className="db-set-row__title">{title}</h2>
            <p className="db-set-row__desc">
              {zh
                ? "实验功能，仅主屏。跟随速度悬浮窗启停，关闭后恢复原桌面。"
                : "Experimental, primary screen only. Stops with the HUD."}
            </p>
          </div>
          <ToggleSwitch
            checked={!!config.wallpaper}
            disabled={disabled}
            title={title}
            onChange={(wallpaper) => void update({ wallpaper })}
          />
        </section>
      )}
    </>
  );
}
