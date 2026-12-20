#!/usr/bin/env bash
# ============================================================================
# 本地直发 Gitee：正式版 release + latest 更新源（国内网络直连，秒级完成）
#
# 背景：CI（GitHub 海外 runner）调 Gitee 附件接口对大文件偶发持续挂起
# （v0.5.0 实测同一文件 6 次重试全超时），而本机直连 Gitee 秒传。本脚本
# 作为 Gitee 侧发布/补发的主力通道：GitHub Release 由流水线发布，产物
# 从 GitHub 下载后直传 Gitee。
#
# 用法：scripts/publish_gitee.sh <版本号> [发行说明]
#   例：scripts/publish_gitee.sh 0.5.0
#   例：scripts/publish_gitee.sh 0.7.0 "ZBar v0.7.0：新增……"
#   发行说明（第二个参数）可选，缺省用"自动更新通道"默认文案；
#   与 GitHub Release 说明保持一致时传入相同文本
#   PUBLISH_GITEE_OSS=1 使用已发布的 OSS 安装包，在 Gitee 发布下载链接和更新清单
#
#   产物不全（payload ≠ 8 个）时默认拒绝发布：部分发布会让 latest.json 缺
#   平台条目、另一平台用户收不到更新（v1.7.0 踩坑）；确认要部分发布时
#   前置 ALLOW_PARTIAL=1 降级为警告继续
#
# 令牌来源（按优先级，绝不写入仓库文件）：
#   1. 环境变量 GITEE_TOKEN
#   2. Git 凭据助手保存的 https://gitee.com/codezwx/AgentHUD.git 登录令牌
#   3. macOS 钥匙串：security find-generic-password -s zbar-gitee-token -w
#   GH_TOKEN（可选）用于 GitHub API 认证，避免代理出口 IP 匿名限流；缺省匿名访问，行为不变
#
# GitHub 下载走代理（默认 http://127.0.0.1:33210，可用 GH_PROXY 覆盖，
# 置空则直连）；Gitee 始终直连。
#
# 流程：下载 GitHub Release 产物 → 创建/复用正式版 release（tag=v版本，
#   上传并校验程序附件）→ 重建 latest release → 上传并回读 latest.json。
# latest.json 指向正式版附件，同一版本只存一份程序附件。
#
# 正式版 release 永不删除，累积保留版本历史；latest 为滚动更新源，删旧
# 重建不触碰版本 tag。背景：脚本原逻辑只维护一个滚动复用的 latest release
# （URL releases/download/latest/latest.json 被已发布的应用
# 写死依赖，必须保持），删旧建新——导致 Gitee 上从无正式版 release、无
# 版本 tag 历史，老版本无法回溯；自 v0.8.1 起改造为每次发布同时创建正式版
# release（tag=v版本），任何 release 均不删除。
# ============================================================================
set -euo pipefail

VERSION="${1:-}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "用法: $0 <版本号> [发行说明]，例: $0 0.5.0"; exit 1; }
# Gitee release 的发行说明：第二个参数可选，缺省沿用默认文案；
# 与 GitHub Release 说明保持一致时传入相同文本
RELEASE_BODY="${2:-AgentHUD v${VERSION} 自动更新通道，保持最新版即可。}"

GH_REPO="codezwx/AgentHUD"
GITEE_REPO="codezwx/AgentHUD"
GH_PROXY="${GH_PROXY-http://127.0.0.1:33210}"   # 置 GH_PROXY="" 可禁用代理
API="https://gitee.com/api/v5/repos/$GITEE_REPO/releases"
OSS_MODE="${PUBLISH_GITEE_OSS:-0}"
OSS_BASE="https://oss.chacca.net/agenthud/releases/v$VERSION"
command -v jq >/dev/null 2>&1 || { echo '错误：缺少 jq（brew install jq）'; exit 1; }
if command -v cygpath >/dev/null 2>&1; then
  jq() { command jq -b "$@"; }
fi

# ---------------------------------------------------------------------------
# 令牌获取：环境变量 → macOS 钥匙串
# ---------------------------------------------------------------------------
git_token() {
  local host="$1" path="$2" credentials
  credentials=$(printf 'protocol=https\nhost=%s\npath=%s\n\n' "$host" "$path" |
    GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never git credential fill 2>/dev/null) || return 1
  printf '%s\n' "$credentials" | sed -n 's/^password=//p' | tr -d '\r'
}

TOKEN="${GITEE_TOKEN:-}"
if [[ -z "$TOKEN" ]]; then
  TOKEN=$(git_token gitee.com "$GITEE_REPO.git") || true
fi
if [[ -z "$TOKEN" ]] && command -v security >/dev/null 2>&1; then
  TOKEN=$(security find-generic-password -s zbar-gitee-token -w 2>/dev/null) || true
fi
if [[ ! "$TOKEN" =~ ^[a-zA-Z0-9._~-]+$ ]]; then
  echo '错误：请通过 GITEE_TOKEN、Git 凭据助手或 macOS 钥匙串提供有效的 Gitee API 令牌' >&2
  exit 1
fi

gitee_api() {
  local path="$1"
  shift
  printf 'url = "%s%s?access_token=%s"\n' "$API" "$path" "$TOKEN" |
    command curl -q --config - --noproxy '*' "$@"
}

gh_curl() {
  local arg token
  local -a opts=(-sS --connect-timeout 20)
  if [[ -n "$GH_PROXY" ]]; then opts+=(--proxy "$GH_PROXY"); fi
  for arg in "$@"; do
    if [[ "$arg" == "https://api.github.com/repos/$GH_REPO/releases/tags/v$VERSION" ]]; then
      token="${GH_TOKEN:-}"
      if [[ -z "$token" ]]; then token=$(git_token github.com "$GH_REPO.git") || true; fi
      if [[ "$token" =~ ^[a-zA-Z0-9._~-]+$ ]]; then
        printf 'header = "Authorization: Bearer %s"\n' "$token" |
          command curl -q --config - "${opts[@]}" "$@"
        return
      fi
    fi
  done
  command curl -q "${opts[@]}" "$@"
}

manifest_matches() {
  local manifest_url="$DOWNLOAD_BASE/latest/latest.json"
  if ! command curl -q --noproxy '*' -fsSL --connect-timeout 15 --max-time 40 \
    -H 'Cache-Control: no-cache' "$manifest_url" -o "$WORK/published.json"; then
    return 1
  fi
  jq -e --slurpfile expected "$WORK/latest.json" '
    .version == $expected[0].version and .platforms == $expected[0].platforms
  ' "$WORK/published.json" >/dev/null
}

WORK=$(mktemp -d "${TMPDIR:-/tmp}/zbar-gitee.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

# ---------------------------------------------------------------------------
# 附件辅助函数：均以 release id 为第一个参数，正式版与 latest 两处复用
# ---------------------------------------------------------------------------
attach_list() { # $1=release id
  gitee_api "/$1/attach_files" -sf --connect-timeout 20 --max-time 60 2>/dev/null || echo '[]'
}
attachment_exists() { # $1=release id $2=附件名
  attach_list "$1" | jq -e --arg n "$2" 'map(.name) | index($n) != null' >/dev/null
}

upload() { # $1=release id $2=本地文件 $3=附件名
  local rid="$1" file="$WORK/$2" name="$3" rc code resp i d max_time size upath
  size=$(wc -c < "$file")
  max_time=$(( size / 51200 + 90 )); (( max_time < 180 )) && max_time=180
  # Git Bash 的 mingw64 curl 是原生 Windows 程序，读不了 MSYS 的 /tmp 路径
  # （curl 错误 26 Failed to open/read local data）；有 cygpath 时转成
  # Windows 真实路径，macOS/Linux 无 cygpath 则原样
  if command -v cygpath >/dev/null 2>&1; then upath=$(cygpath -w "$file"); else upath="$file"; fi
  for i in 1 2 3 4; do
    echo "  上传 ${name}（第 $i/4 次，超时 ${max_time}s）"
    resp=$(printf '%s' "$TOKEN" | command curl -q --noproxy '*' -sS --connect-timeout 20 --max-time "$max_time" -w '\n%{http_code}' \
      -X POST "$API/$rid/attach_files" \
      -F 'access_token=<-' \
      -F "file=@$upath;filename=$name") && rc=0 || rc=$?
    code="${resp##*$'\n'}"
    if [[ $rc -eq 0 && "$code" == 2* ]]; then echo "  $name 上传成功"; return 0; fi
    echo "  $name 未确认（rc=$rc HTTP=${code:-无}），查询服务端"
    if attachment_exists "$rid" "$name"; then echo "  服务端已存在 ${name}，判定成功"; return 0; fi
    case $i in 1) d=5 ;; 2) d=10 ;; 3) d=20 ;; *) d=0 ;; esac
    [[ $i -lt 4 ]] && { echo "  ${d}s 后重试"; sleep "$d"; }
  done
  echo "错误：上传失败 $name"; return 1
}

# ---------------------------------------------------------------------------
# 1. 从 GitHub Release 下载产物（payload 8 个 + gitee-latest.json）
# ---------------------------------------------------------------------------
echo "[1/5] 核对 GitHub Release v$VERSION 产物"
DL_BASE="https://github.com/$GH_REPO/releases/download/v$VERSION"
RELEASE_META=$(gh_curl -fsSL --max-time 120 "https://api.github.com/repos/$GH_REPO/releases/tags/v$VERSION")
ASSETS=$(jq -r '.assets[].name' <<<"$RELEASE_META" \
  | grep -E '(-setup\.exe(\.sig)?|aarch64.*\.app\.tar\.gz(\.sig)?|x64\.app\.tar\.gz(\.sig)?|\.dmg|^gitee-latest\.json$)' || true)
[[ -n "$ASSETS" ]] || { echo '错误：GitHub Release 上未找到产物资产'; exit 1; }

PAYLOAD=()
while IFS= read -r name; do
  [[ -n "$name" ]] || continue
  if [[ "$OSS_MODE" == 1 && "$name" != gitee-latest.json ]]; then
    PAYLOAD+=("$name")
    continue
  fi
  echo "  下载 $name"
  gh_curl -fSL --retry 3 --retry-all-errors --retry-delay 2 --retry-max-time 360 \
    --max-time 300 -o "$WORK/$name" "$DL_BASE/$name"
  [[ "$name" == gitee-latest.json ]] || PAYLOAD+=("$name")
done <<< "$ASSETS"
# payload 必须齐 8 个（双平台安装包 + .sig 签名）：部分发布会让 latest.json
# 缺平台条目、另一平台用户收不到更新，默认硬性拒绝（v1.7.0 只发出 Windows
# 包的踩坑）；确认要部分发布时前置 ALLOW_PARTIAL=1 降级为警告
if [[ ${#PAYLOAD[@]} -ne 8 ]]; then
  if [[ "$OSS_MODE" != 1 && "${ALLOW_PARTIAL:-0}" == "1" ]]; then
    echo "警告：payload 数量 ${#PAYLOAD[@]}（预期 8），ALLOW_PARTIAL=1 下继续部分发布" >&2
  else
    echo "错误：GitHub Release 产物不全（payload 数量 ${#PAYLOAD[@]}，预期 8），通常是 CI 尚未完成或构建失败。" >&2
    echo "拒绝部分发布：latest.json 会缺平台条目，另一平台用户将收不到更新。请等 CI 产物齐全后重跑，确认要部分发布可前置 ALLOW_PARTIAL=1。" >&2
    exit 1
  fi
fi
[[ ${#PAYLOAD[@]} -gt 0 ]] || { echo '错误：未下载到任何程序附件'; exit 1; }
[[ -f "$WORK/gitee-latest.json" ]] || { echo '错误：缺少 gitee-latest.json（由 Release 流水线生成）'; exit 1; }

# 兼容历史 GitHub 产物里指向滚动 tag 的更新地址。
DOWNLOAD_BASE="https://gitee.com/$GITEE_REPO/releases/download"
if [[ "$OSS_MODE" == 1 ]]; then
  curl -fsSL --connect-timeout 15 --max-time 60 "$OSS_BASE/latest.json" -o "$WORK/oss-latest.json"
  jq -e --arg version "$VERSION" --arg base "$OSS_BASE/" \
    --slurpfile oss "$WORK/oss-latest.json" '
    select(.version == $version and $oss[0].version == $version)
    | select((.platforms | keys) == ["darwin-aarch64", "darwin-x86_64", "windows-x86_64"])
    | .platforms[].url |= ($base + (split("/") | last))
    | select(.platforms == $oss[0].platforms)
  ' "$WORK/gitee-latest.json" > "$WORK/latest.json"

  INSTALL_LINKS=""
  for name in "${PAYLOAD[@]}"; do
    expected_size=$(jq -er --arg n "$name" '.assets[] | select(.name == $n) | .size' <<<"$RELEASE_META")
    actual_size=$(curl -fsSLI --connect-timeout 15 --max-time 60 -o /dev/null \
      -w '%header{content-length}' "$OSS_BASE/$name")
    [[ "$actual_size" == "$expected_size" ]] \
      || { echo "错误：OSS 产物大小核对失败 $name"; exit 1; }
    case "$name" in
      *.dmg|*-setup.exe) INSTALL_LINKS+=$'\n'"- [$name]($OSS_BASE/$name)" ;;
    esac
  done
  RELEASE_BODY+=$'\n\n## 国内下载安装包\n'"$INSTALL_LINKS"
else
  jq -e --arg version "$VERSION" --arg rolling "$DOWNLOAD_BASE/latest/" \
  --arg official "$DOWNLOAD_BASE/v$VERSION/" '
  select(.version == $version and (.platforms | length) > 0)
  | .platforms[].url |= (
      if startswith($rolling) then $official + ltrimstr($rolling)
      elif startswith($official) then .
      else error("Gitee 更新地址无效") end
    )
' "$WORK/gitee-latest.json" > "$WORK/latest.json"
fi

# ---------------------------------------------------------------------------
# 2. 创建/复用正式版 release（tag=v版本）：正式版永不删除，累积保留版本
#    历史；latest.json 是更新器专用文件，不上传到正式版
# ---------------------------------------------------------------------------
echo "[2/5] 创建/复用正式版 release（tag=v${VERSION}）"
OFFICIAL_ID=''
OFF_RESP=$(gitee_api "/tags/v$VERSION" -sS --connect-timeout 20 --max-time 60 -w '\n%{http_code}') || true
OFF_CODE="${OFF_RESP##*$'\n'}"
OFF_BODY="${OFF_RESP%$'\n'*}"
if [[ "$OFF_CODE" == 2* ]]; then
  OFFICIAL_ID=$(echo "$OFF_BODY" | jq -r '.id // empty')
  if [[ -n "$OFFICIAL_ID" ]]; then
    echo "  正式版 release 已存在，复用补传 (id=$OFFICIAL_ID)"
  fi
  # Gitee 对"tag 存在但未挂 release"返回 200 + body null，与 404 一样走创建
elif [[ "$OFF_CODE" != 404 ]]; then
  echo "错误：查询正式版 release 失败 HTTP ${OFF_CODE:-网络错误}"; exit 1
fi
if [[ -z "$OFFICIAL_ID" ]]; then
  # 创建请求体走 UTF-8 JSON 文件 + jq 自检（同 latest release 的既有模式）。
  # body 先经 jq -Rs 转义成合法 JSON 字符串（自带引号与 \n 转义）再拼接：
  # 多行 Markdown 说明若原样拼进 heredoc 会产生非法 JSON（v1.1.0 发版踩坑）；
  # 走 stdin 字节流也顺带规避 Windows 命令行中文的 GBK 转码问题
  BODY_JSON=$(printf '%s' "$RELEASE_BODY" | jq -Rs .)
  cat > "$WORK/official.json" <<EOF
{"tag_name":"v${VERSION}","target_commitish":"master","name":"AgentHUD v${VERSION}","body":${BODY_JSON}}
EOF
  jq -e . "$WORK/official.json" >/dev/null
  OFF_CREATE=$(gitee_api '' -sS --connect-timeout 20 --max-time 120 -w '\n%{http_code}' -X POST \
    -H "Content-Type: application/json" \
    --data-binary @"$WORK/official.json")
  OFF_CREATE_CODE="${OFF_CREATE##*$'\n'}"
  OFF_CREATE_BODY="${OFF_CREATE%$'\n'*}"
  [[ "$OFF_CREATE_CODE" == 2* ]] || { echo "错误：创建正式版 release 失败 HTTP ${OFF_CREATE_CODE}"; exit 1; }
  OFFICIAL_ID=$(echo "$OFF_CREATE_BODY" | jq -r '.id // empty')
  [[ -n "$OFFICIAL_ID" ]] || { echo '错误：未解析到正式版 release id'; exit 1; }
  echo "  正式版 release 已创建 (id=$OFFICIAL_ID)"
fi
if [[ "$OSS_MODE" != 1 ]]; then
  for name in "${PAYLOAD[@]}"; do
    if attachment_exists "$OFFICIAL_ID" "$name"; then
      echo "  正式版已有 $name，跳过上传"
      continue
    fi
    upload "$OFFICIAL_ID" "$name" "$name" || exit 1
  done
  echo '[3/5] 校验正式版附件'
  OFFICIAL_ATTACHMENTS=$(attach_list "$OFFICIAL_ID")
  for name in "${PAYLOAD[@]}"; do
    jq -e --arg n "$name" 'map(.name) | index($n) != null' <<<"$OFFICIAL_ATTACHMENTS" >/dev/null \
      || { echo "错误：正式版缺少附件 $name，停止更新 latest"; exit 1; }
  done
else
  echo '[3/5] OSS 产物和三平台签名已与 GitHub 发行版核对'
  if manifest_matches; then
    echo "Gitee 正式版和公开更新清单已发布 v$VERSION"
    exit 0
  fi
fi

# ---------------------------------------------------------------------------
# 3. 删除旧 latest release（仅 404 视为不存在）
# ---------------------------------------------------------------------------
echo '[4/5] 重建 Gitee latest release'
OLD_RESP=$(gitee_api '/tags/latest' -sS --connect-timeout 20 --max-time 60 -w '\n%{http_code}') || true
OLD_CODE="${OLD_RESP##*$'\n'}"
OLD_BODY="${OLD_RESP%$'\n'*}"
if [[ "$OLD_CODE" == 404 ]]; then
  echo '  无旧 latest release，跳过删除'
elif [[ "$OLD_CODE" == 2* ]]; then
  OLD_ID=$(echo "$OLD_BODY" | jq -r '.id // empty')
  if [[ -z "$OLD_ID" ]]; then
    # Gitee 对"tag 存在但未挂 release"返回 200 + body null，视为不存在
    echo '  无旧 latest release（tag 未挂载 release），跳过删除'
  else
    gitee_api "/$OLD_ID" -sf --connect-timeout 20 --max-time 60 -X DELETE >/dev/null \
      && echo "  已删除旧 release (id=$OLD_ID)" \
      || { echo "错误：删除旧 release 失败（id=${OLD_ID}）"; exit 1; }
  fi
else
  echo "错误：查询旧 release 失败 HTTP ${OLD_CODE:-网络错误}"; exit 1
fi

# ---------------------------------------------------------------------------
# 继续创建 latest release
# ---------------------------------------------------------------------------
# 创建请求体走 UTF-8 JSON 文件：Windows 的原生 curl 会把命令行里的中文按本地
# 码页（GBK）转码发出，Gitee 报 invalid byte sequence in UTF-8；文件字节直传
# 三端（macOS/Linux/Git Bash）行为一致，jq 解析兼作 UTF-8 编码自检。
# body 同样经 jq -Rs 转义（多行说明的换行必须转成 \n，见上方正式版处的踩坑说明）
BODY_JSON=$(printf '%s' "$RELEASE_BODY" | jq -Rs .)
cat > "$WORK/release.json" <<EOF
{"tag_name":"latest","target_commitish":"master","name":"AgentHUD v${VERSION}","body":${BODY_JSON}}
EOF
jq -e . "$WORK/release.json" >/dev/null
RESP=$(gitee_api '' -sS --connect-timeout 20 --max-time 120 -w '\n%{http_code}' -X POST \
  -H "Content-Type: application/json" \
  --data-binary @"$WORK/release.json")
CODE="${RESP##*$'\n'}"
BODY="${RESP%$'\n'*}"
[[ "$CODE" == 2* ]] || { echo "错误：创建 release 失败 HTTP ${CODE}"; exit 1; }
LATEST_ID=$(echo "$BODY" | jq -r '.id // empty')
[[ -n "$LATEST_ID" ]] || { echo '错误：未解析到 latest release id'; exit 1; }
echo "  latest release 已创建 (id=$LATEST_ID)"

# ---------------------------------------------------------------------------
# 5. 提交更新清单 → 回读确认
# ---------------------------------------------------------------------------
echo '[5/5] 提交 latest.json'
upload "$LATEST_ID" latest.json latest.json || { echo '错误：latest.json 上传失败'; exit 1; }
attachment_exists "$LATEST_ID" latest.json || { echo '错误：latest.json 未确认'; exit 1; }
for delay in 0 2 5 10; do
  sleep "$delay"
  if manifest_matches; then
    echo '公开更新清单回读校验通过'
    break
  fi
  if [[ "$delay" == 10 ]]; then
    echo '错误：公开更新清单回读未匹配本次发行' >&2
    exit 1
  fi
done

echo ''
echo "发布成功：v$VERSION"
echo "  正式版 release：id=$OFFICIAL_ID / https://gitee.com/$GITEE_REPO/releases/tag/v$VERSION"
echo "  latest 更新源：id=$LATEST_ID / 附件 $(attach_list "$LATEST_ID" | jq 'length') 个"
attach_list "$LATEST_ID" | jq -r '.[].name' | sed 's/^/    /'
echo '更新源：https://gitee.com/codezwx/AgentHUD/releases/download/latest/latest.json'
