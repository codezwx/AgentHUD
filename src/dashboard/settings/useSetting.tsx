import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";

// read 使用模块级函数。只共享正在进行的请求，重新打开时始终读取最新配置。
const pending = new Map<() => Promise<unknown>, Promise<unknown>>();

function readOnce<T>(read: () => Promise<T>): Promise<T> {
  const existing = pending.get(read);
  if (existing) return existing as Promise<T>;
  const request = Promise.resolve().then(read).finally(() => pending.delete(read));
  pending.set(read, request);
  return request;
}

export function useSetting<T>(read: () => Promise<T>) {
  const { t } = useI18n();
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    readOnce(read).then(
      (result) => { if (active) setValue(result); },
      (reason) => { if (active) setError(String(reason)); },
    );
    return () => { active = false; };
  }, [read, attempt]);

  const status = value !== null ? null : error === null ? (
    <p className="db-set-note">{t("settings.readingState")}</p>
  ) : (
    <p className="db-set-note db-set-note--error" role="alert">
      {error}{" "}
      <button type="button" className="db-btn" onClick={() => {
        setError(null);
        setAttempt((n) => n + 1);
      }}>{t("common.retry")}</button>
    </p>
  );
  return { value, setValue, status };
}
