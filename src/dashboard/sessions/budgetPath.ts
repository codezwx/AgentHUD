// Match projects::normalize_cwd for absolute project paths, without touching
// the filesystem. Keep the original rule path for display and editing.
export function budgetPath(path: string, platform = globalThis.navigator?.platform ?? "") {
  const value = path.trim().replace(/\\/g, "/");
  if (!value) return "";
  const key = value.replace(/^\/private\/(tmp|var)(?=\/|$)/, "/$1").replace(/\/+$/, "") || "/";
  return /^(win|mac)/i.test(platform) || /^[a-z]:($|\/)/i.test(key) ? key.toLowerCase() : key;
}
