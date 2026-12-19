import type { ComponentProps } from "react";
import { useI18n } from "../../i18n";
import { GeneralSettings } from "./GeneralSettings";
import { PanelSettings } from "./PanelSettings";
import { SourcesSettings } from "./SourcesSettings";

export default function PreferenceGroups(props: ComponentProps<typeof SourcesSettings>) {
  const { t } = useI18n();
  return (
    <>
      <GeneralSettings />

      {/* 悬浮窗：悬浮窗开关 / 面板透明度 */}
      <h3 className="db-set-group">{t("dashboard.settings.groupPanel")}</h3>
      <PanelSettings />

      {/* 数据来源：Agent 展示开关组 */}
      <h3 className="db-set-group">{t("dashboard.settings.groupSources")}</h3>
      <SourcesSettings {...props} />
    </>
  );
}
