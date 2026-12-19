"""Conditional downloads on an isolated asset library."""
import gzip
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import db


class AssetDownload(unittest.TestCase):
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
        self.blob = b'{"test":"payload"}'
        asset = db.insert_agent_asset(
            reg["device_id"],
            dict(tool="codex", kind="skill", native_id="x", origin_scope="user",
                 native_format="md", display_name="demo", description=None),
            dict(bundle_sha256="a" * 64, manifest_sha256="b" * 64,
                 entry_count=1, total_size=7),
            self.blob, "key", 100, 10000,
        )
        self.asset_id = asset["asset"]["asset_id"]
        self.url = f"/agent-assets/{self.asset_id}/revisions/1/bundle"

    def test_revalidation_and_head_skip_blob(self):
        first = self.client.get(self.url, headers=self.headers)
        self.assertEqual(first.data, self.blob)
        tag = first.headers["ETag"]
        self.assertTrue(tag.startswith("W/"))
        self.assertIn("Authorization", first.vary)
        self.assertTrue(first.cache_control.private)
        self.assertTrue(first.cache_control.no_cache)
        sql = []
        connect = db.get_conn

        def traced():
            conn = connect()
            conn.set_trace_callback(sql.append)
            return conn

        with patch.object(db, "get_conn", traced):
            head = self.client.head(self.url, headers=self.headers)
            self.assertEqual(head.content_length, len(self.blob))
            self.assertEqual(head.data, b"")
            self.assertEqual(head.headers["ETag"], tag)
            for match in (tag, "*", '"other", ' + tag):
                response = self.client.get(self.url, headers={**self.headers, "If-None-Match": match})
                self.assertEqual(response.status_code, 304)
                self.assertEqual(response.data, b"")
                self.assertEqual(response.headers["ETag"], tag)
        self.assertFalse(any("SELECT bundle_blob" in statement for statement in sql))

    def test_missing_or_unauthorized_never_returns_cached_success(self):
        headers = {**self.headers, "If-None-Match": '"different"'}
        first = self.client.get(self.url, headers=headers)
        self.assertEqual(first.data, self.blob)
        match = {"If-None-Match": first.headers["ETag"]}
        self.assertEqual(self.client.get(self.url, headers=match).status_code, 401)
        db.delete_agent_asset(self.asset_id, 1)
        self.assertEqual(self.client.get(self.url, headers={**self.headers, **match}).status_code, 404)

    def test_large_download_negotiates_compression(self):
        blob = b'{"data":"' + b"abcd" * 50000 + b'"}'
        conn = db.get_conn()
        try:
            with conn:
                conn.execute("UPDATE agent_asset_revisions SET bundle_blob = ?", (blob,))
        finally:
            conn.close()
        headers = {**self.headers, "Accept-Encoding": "gzip"}
        encoded = self.client.get(self.url, headers=headers)
        self.assertEqual(encoded.headers["Content-Encoding"], "gzip")
        self.assertIn("Accept-Encoding", encoded.vary)
        self.assertEqual(gzip.decompress(encoded.data), blob)
        head = self.client.head(self.url, headers=headers)
        self.assertEqual(head.headers["Content-Encoding"], "gzip")
        self.assertEqual(head.data, b"")
        for accept in ("identity", "gzip;q=0", "identity;q=1, gzip;q=0.2"):
            plain = self.client.get(self.url, headers={**self.headers, "Accept-Encoding": accept})
            self.assertEqual(plain.data, blob)
            self.assertEqual(plain.headers["ETag"], encoded.headers["ETag"])

    def test_legacy_database_and_oversized_version(self):
        with patch.object(db, "read_agent_asset_download", None):
            self.assertEqual(self.client.get(self.url, headers=self.headers).data, self.blob)
        url = self.url.replace("/1/", f"/{2**63}/")
        self.assertEqual(self.client.get(url, headers=self.headers).status_code, 400)
