"""Offline upload, replay and request-size checks."""
import base64
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import db


def bundle_for(parts):
    files, contents = [], []
    digest = hashlib.sha256()
    for i, data in enumerate(parts):
        path = f"file-{i:03d}.md"
        digest.update(path.encode() + bytes(1) + data)
        files.append(dict(path=path, size=len(data), sha256=hashlib.sha256(data).hexdigest(),
                          executable=False, binary=False))
        contents.append(dict(path=path, content_base64=base64.b64encode(data).decode()))
    manifest = dict(schema_version=1, tool="codex", kind="skill", origin_scope="user",
                    native_format="md", native_id="example", display_name="示例",
                    files=files, entry_path=files[0]["path"])
    canonical = json.dumps(manifest, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return dict(manifest=manifest, contents=contents, bundle_sha256=digest.hexdigest(),
                manifest_sha256=hashlib.sha256(canonical.encode()).hexdigest())


class AssetUpload(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        for change in (
            patch.object(db, "DATA_DIR", root),
            patch.object(db, "DB_PATH", root / "test.db"),
            patch.object(app, "MASTER_TOKEN", "fixture"),
        ):
            change.start()
            self.addCleanup(change.stop)
        db.init_db()
        self.client = app.app.test_client()
        reg = self.client.post("/register", json={
            "master_token": "fixture", "device_name": "offline"
        }).json
        self.headers = {"Authorization": "Bearer " + reg["device_token"]}
        self.device = reg["device_id"]

    def upload(self, bundle):
        return self.client.post("/agent-assets", headers=self.headers,
                                json={"bundle": bundle, "client_request_id": "key"})

    def test_chunk_boundaries_round_trip_and_update(self):
        parts = [b"a" * n for n in (0, 1, 2, 49151, 49152, 49153, 98305)]
        bundle = bundle_for(parts)
        result = self.upload(bundle)
        self.assertEqual(result.status_code, 200, result.json)
        self.assertEqual(result.json["revision"]["total_size"], sum(map(len, parts)))
        url = "/agent-assets/" + result.json["asset"]["asset_id"]
        self.assertEqual(self.client.get(url + "/revisions/1/bundle", headers=self.headers).json, bundle)
        updated = self.client.put(url, headers=self.headers, json={
            "expected_version": 1, "bundle": bundle_for([b"new"]),
        })
        self.assertEqual(updated.json["revision"]["version"], 2)

    def test_manifest_first_and_strict_chunks(self):
        bundle = bundle_for([b"x" * 49153])
        bundle["manifest_sha256"] = "0" * 64
        with patch.object(app.base64, "b64decode", side_effect=AssertionError("decoded")):
            self.assertEqual(self.upload(bundle).status_code, 400)
        bundle = bundle_for([b"x" * 49153])
        item = bundle["contents"][0]
        original = item["content_base64"]
        for bad in (original[:-4], original[:65535] + "=" + original[65536:],
                    original[:-1] + "!", "A" + original[1:]):
            item["content_base64"] = bad
            self.assertEqual(self.upload(bundle).status_code, 400)
        self.assertEqual(db.agent_asset_library_bytes(), 0)

    def test_replay_is_read_only_and_expires(self):
        with patch.object(db, "now_ms", return_value=100):
            result = self.upload(bundle_for([b"one"])).json
        expiry = 100 + db.AGENT_ASSET_IDEMPOTENCY_TTL_MS
        with patch.object(db, "now_ms", return_value=expiry), patch.object(
            app, "_parse_asset_bundle", side_effect=AssertionError("revalidated")
        ):
            with patch.object(db, "_db_lock") as lock:
                self.assertTrue(self.upload({}).json["replayed"])
                lock.__enter__.assert_not_called()
        self.assertIsNone(db.get_agent_asset_idempotent_result("other", "key", 101))
        self.assertIsNone(db.get_agent_asset_idempotent_result(self.device, "key", expiry + 1))
        db.delete_agent_asset(result["asset"]["asset_id"], 1)
        with patch.object(db, "now_ms", return_value=expiry):
            self.assertEqual(self.upload({}).status_code, 404)
        self.assertEqual(db.purge_expired_agent_asset_idempotency(expiry + 1), 1)

    def test_unknown_length_and_invalid_unicode(self):
        for size in (99, 100, 101):
            with app.app.test_request_context("/", method="POST", data=b"{}" + b" " * (size - 2)):
                payload, error = app._read_asset_json_body({"max_request_bytes": 100})
                if size > 100:
                    self.assertEqual(error[1], 413)
                else:
                    self.assertEqual(payload, {})
        with app.app.test_request_context("/", method="POST"):
            stream = io.BytesIO(b"x" * 1000)
            app.request.environ.update({"wsgi.input": stream, "wsgi.input_terminated": True})
            app.request.environ.pop("CONTENT_LENGTH", None)
            _, error = app._read_asset_json_body({"max_request_bytes": 100})
            self.assertEqual(error[1], 413)
            self.assertEqual(stream.tell(), 101)
        response = self.client.post("/agent-assets", headers=self.headers,
                                    data=br'{"client_request_id":"key","extra":"\ud800"}')
        self.assertEqual(response.status_code, 400)
        self.assertIn("UTF-8", response.json["error"]["message"])
