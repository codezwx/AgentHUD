"""Issue encrypted, object-specific PUT grants for an existing GitHub release."""

import base64
import hashlib
import json
import os
import re
from pathlib import Path

from botocore.config import Config
from botocore.session import get_session
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from gen_latest import platform_entries
from publish_oss import BUCKET, ENDPOINT


def main():
    version = os.environ["VERSION"]
    release = json.loads(Path("release.json").read_text())
    if not re.fullmatch(r"\d+\.\d+\.\d+", version) or release["tag_name"] != f"v{version}":
        raise ValueError("Invalid release")
    public = serialization.load_der_public_key(base64.b64decode(os.environ["RECIPIENT"], validate=True))
    if not isinstance(public, rsa.RSAPublicKey) or public.key_size != 3072:
        raise ValueError("Invalid recipient")
    prefix = f"releases/v{version}/"
    directory = Path("out")
    expected = {item["name"]: item["digest"] for item in release["assets"]}
    packages = [f"AgentHUD_{version}_x64-setup.exe", "AgentHUD_aarch64.app.tar.gz", "AgentHUD_x64.app.tar.gz"]
    files = packages + [name + ".sig" for name in packages] + [
        f"AgentHUD_{version}_{arch}.dmg" for arch in ("aarch64", "x64")
    ]
    platforms = platform_entries(directory, f"{ENDPOINT}/{BUCKET}/{prefix}".rstrip("/"))
    manifest = json.dumps({"version": version, "notes": f"AgentHUD {version}", "platforms": platforms}, indent=2) + "\n"
    (directory / "latest.json").write_text(manifest, encoding="utf-8")
    client = get_session().create_client(
        "s3", endpoint_url=ENDPOINT, region_name="us-east-1",
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )
    grants = []
    for name in [*files, "latest.json"]:
        path = directory / name
        with path.open("rb") as stream:
            sha = hashlib.file_digest(stream, "sha256").hexdigest()
            stream.seek(0)
            md5 = hashlib.file_digest(stream, "md5").digest()
        if name != "latest.json" and expected.get(name) != "sha256:" + sha:
            raise ValueError(f"Unexpected release file: {name}")
        checksum = base64.b64encode(md5).decode("ascii")
        url = client.generate_presigned_url("put_object", ExpiresIn=1800, Params={
            "Bucket": BUCKET, "Key": prefix + name, "ContentMD5": checksum,
            "ContentLength": path.stat().st_size, "IfNoneMatch": "*",
        })
        grants.append({"name": name, "sha": sha, "md5": checksum, "url": url})
    # The runner never receives the private key. Only an encrypted envelope
    # leaves this process. Grant URLs are never included in workflow logs.
    key = AESGCM.generate_key(bit_length=256)
    nonce = os.urandom(12)
    wrapped = public.encrypt(key, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
    payload = json.dumps({"manifest": manifest, "grants": grants}).encode()
    Path("delivery.bin").write_bytes(wrapped + nonce + AESGCM(key).encrypt(nonce, payload, None))


if __name__ == "__main__":
    main()
