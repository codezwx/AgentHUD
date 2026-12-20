# 发布 AgentHUD

推送 `vX.Y.Z` 标签后，GitHub Actions 构建并签名 Windows x64、macOS Intel 和 macOS Apple Silicon 安装包，然后发布 GitHub Release。等正式版的三平台产物齐全后，在发版机的项目目录执行以下命令。

```powershell
pwsh -File scripts/publish_local.ps1 X.Y.Z
```

本机脚本通过 Actions 申请限定文件的短时上传授权，下载并校验 GitHub 产物，直传 OSS，再发布 Gitee 正式版和滚动更新清单，最后从公开地址核对清单的版本、签名和下载链接。已有且校验一致的 OSS 文件会跳过。网络中断后可用同一个版本重跑。

- 发版机需要 PowerShell 7.4 或以上、Bash、curl 和 jq，Windows 使用 Git Bash。工具未在默认位置时可传 `-BashPath` 或 `-JqDirectory`。已有下载文件时可传 `-Directory`。
- GitHub 登录使用已有的 Git 凭据助手或进程环境中的 `GH_TOKEN`，需有访问发行版和触发工作流的权限。签名私钥和 OSS 长期密钥继续由 GitHub Secrets 管理。
- Gitee 发布需要有发行权限的 API 令牌。脚本可用进程环境中的 `GITEE_TOKEN`、Git 凭据助手中对应 Gitee 仓库的令牌，或 macOS 钥匙串中的 `zbar-gitee-token`。发版机配置一次即可复用。凭据仅通过安全渠道配置。
- 云端 OSS 补传是备用入口。在 GitHub Actions 的 Release 工作流里从 `main` 手动运行，并填写 `oss_version`。等补传成功后，在本机重新运行统一入口，校验已有 OSS 文件并完成 Gitee 发布。
- 需要清理前一版 OSS 时，先验证新版本的国内公开更新清单和下载，再使用专门的清理工作流。清理依赖 OSS 删除权限。

## 可直接交给 Agent 的发版提示词

```text
在当前 AgentHUD 工作区，正式发布版本 X.Y.Z。请完整执行以下流程并等到发布和回读核验完成。

1. 检查 GitHub main、Gitee master、工作区和目标标签。审查待发布改动，排除密钥、私密数据和无关文件。保留其他人的改动。同步 package.json、package-lock.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml 和 src-tauri/Cargo.lock 中的应用版本号，按实际改动填写发行说明。
2. 提交已确认的发版改动，推送 GitHub main 和 Gitee master。把同一提交的带 v 前缀版本标签推送到两个远端。标签已存在时先核对指向和发布状态，一致就接续，冲突就报告。避免强推、移动标签和覆盖已有发行。
3. 等 GitHub Actions 完成 Windows x64、macOS Intel 和 macOS Apple Silicon 的构建、签名和 GitHub Release。核对三平台产物齐全。
4. 在本机运行 scripts/publish_local.ps1，参数传本次版本号。确认 OSS 文件校验通过、Gitee 正式版存在、国内 latest.json 已回读且三个平台的下载地址和签名匹配。默认使用本机直传。确实需要备用通道时，在 GitHub Actions 的 Release 工作流从 main 手动填写 oss_version，完成后继续本机核验和 Gitee 发布。
5. 使用已配置的凭据。签名和 OSS 长期密钥留在 GitHub Secrets，Gitee 令牌走发版机的安全凭据。凭据不足时报告缺哪一项。请勿索要明文到聊天或将密钥写入仓库、命令参数和日志。
6. 确认国内新版本的公开清单与三个平台的安装包均可用后，核对上一正式发布版本，只通过清理工作流删除该版本 OSS 目录下的发行文件。版本无法明确核对或 OSS 拒绝删除时，保留文件并报告。
7. 最后报告两边的提交和标签、Release 链接、国内更新清单、各平台的实际验证结果和旧 OSS 清理状态。
```
