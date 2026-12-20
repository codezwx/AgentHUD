#!/usr/bin/env python3
"""将已签名的 AgentHUD 发行产物上传到 MinIO，校验后发布版本清单。"""

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.request import urlopen

from gen_latest import MAC_INSTALLERS, platform_entries, require_package

ENDPOINT = "https://oss.chacca.net"
BUCKET = "agenthud"


def publish(version: str, directory: Path) -> None:
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("版本号应为 x.y.z")

    prefix = f"releases/v{version}/"
    base = f"{ENDPOINT}/{BUCKET}/{prefix}"
    platforms = platform_entries(directory, base.rstrip("/"))
    packages = [directory / entry["url"].rsplit("/", 1)[-1] for entry in platforms.values()]
    files = packages + [file.with_name(file.name + ".sig") for file in packages]
    files.extend(require_package(directory, platform, pattern) for platform, pattern in MAC_INSTALLERS.items())

    with tempfile.TemporaryDirectory(prefix="agenthud-oss-") as tmp:
        config = Path(tmp) / "aws-config"
        config.write_text("[default]\nregion = us-east-1\ns3 =\n    addressing_style = path\n", encoding="utf-8")
        env = {
            **os.environ,
            "AWS_CONFIG_FILE": str(config),
            "AWS_REQUEST_CHECKSUM_CALCULATION": "when_required",
            "AWS_RESPONSE_CHECKSUM_VALIDATION": "when_required",
        }
        aws = ["aws", "--endpoint-url", ENDPOINT, "--cli-read-timeout", "120"]
        listing = subprocess.check_output(
            [*aws, "s3api", "list-objects-v2", "--bucket", BUCKET, "--prefix", prefix, "--output", "json"],
            env=env,
        )
        existing = {item["Key"] for item in json.loads(listing).get("Contents", [])}

        def upload_and_verify(file: Path) -> None:
            key = prefix + file.name
            if key not in existing:
                subprocess.run(
                    [*aws, "s3", "cp", str(file), f"s3://{BUCKET}/{key}", "--only-show-errors"],
                    check=True,
                    env=env,
                )
            with file.open("rb") as local, urlopen(base + file.name, timeout=120) as remote:
                if hashlib.file_digest(local, "sha256").digest() != hashlib.file_digest(remote, "sha256").digest():
                    raise ValueError(f"OSS 内容校验失败：{file.name}")
            print(f"已验证 OSS 下载：{file.name}", flush=True)

        for file in files:
            upload_and_verify(file)

        manifest = Path(tmp) / "latest.json"
        manifest.write_text(
            json.dumps({"version": version, "notes": f"AgentHUD {version}", "platforms": platforms}, indent=2) + "\n",
            encoding="utf-8",
        )
        upload_and_verify(manifest)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("用法: python3 scripts/publish_oss.py <版本号> <安装产物目录>")
    try:
        publish(sys.argv[1], Path(sys.argv[2]))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"发布 OSS 失败：{error}")
