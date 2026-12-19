"""Run with Python + server/requirements.txt and a Rust lib test executable.

Usage: python scripts/asset-migration-test.py PATH_TO_LIB_TEST_BINARY
Build the binary with cargo test --locked --lib --no-run in src-tauri.
"""
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import threading

from werkzeug.serving import make_server


def main(binary):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
    with tempfile.TemporaryDirectory(prefix="asset-migration-") as directory:
        # config.py resolves the database path when imported.
        os.environ["DATA_DIR"] = directory
        import app
        import db

        assert db.DB_PATH.parent.resolve() == Path(directory).resolve()
        db.init_db()
        app.MASTER_TOKEN = secrets.token_hex(32)
        server = make_server("127.0.0.1", 0, app.app, threaded=False)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            for role in ("source", "destination"):
                registration = app.app.test_client().post("/register", json={
                    "master_token": app.MASTER_TOKEN, "device_name": role,
                })
                env = dict(os.environ, ASSET_TEST_ROLE=role,
                           ASSET_TEST_PORT=str(server.server_port),
                           ASSET_TEST_TOKEN=registration.get_json()["device_token"])
                result = subprocess.run(
                    [binary, "--ignored", "--exact", "agent_assets::migration_test::loopback_migration"],
                    env=env, timeout=90, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                )
                print(role, result.stdout.decode("utf-8", errors="replace"))
                if result.returncode or b"1 passed" not in result.stdout:
                    raise RuntimeError(f"Migration failed for {role}")
        finally:
            server.shutdown()
            worker.join()
            server.server_close()


if __name__ == "__main__":
    main(str(Path(sys.argv[1]).resolve(strict=True)))
