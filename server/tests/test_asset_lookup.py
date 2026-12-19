"""Asset detail and exact identity filters on a temporary database."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import db
from test_asset_upload import bundle_for


class AssetLookup(unittest.TestCase):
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

    def test_preview_has_no_contents_and_checks_access(self):
        bundle = bundle_for([b"abc" * 50000])
        result = self.client.post("/agent-assets", headers=self.headers, json={
            "client_request_id": "create", "bundle": bundle,
        }).json
        asset_id = result["asset"]["asset_id"]
        path = f"/agent-assets/{asset_id}/revisions/1/bundle?view=manifest"
        self.assertEqual(self.client.get(path).status_code, 401)
        response = self.client.get(path, headers=self.headers)
        self.assertEqual(response.headers["X-AgentHUD-View"], "manifest")
        self.assertEqual(response.json, {k: v for k, v in bundle.items() if k != "contents"})
        self.assertLess(len(response.data), 2048)
        with patch.object(db, "get_agent_asset_manifest", None):
            self.assertEqual(self.client.get(path, headers=self.headers).json, bundle)
        db.delete_agent_asset(asset_id, 1)
        self.assertEqual(self.client.get(path, headers=self.headers).status_code, 404)

    def test_exact_identity_filter_across_pages(self):
        conn = db.get_conn()
        try:
            with conn:
                conn.executemany("""
                    INSERT INTO agent_assets VALUES
                    (?, 'codex', 'skill', ?, ?, 'md', 'name', NULL, 1, 'b', 'm', 0, 0, 1, 1, 'd')
                """, [(str(i), "x%_+中文" if i < 101 else "other", "user") for i in range(102)]
                    + [("extra", "x%_+中文", "project"), ("prefix", "x%_+中文2", "user")])
        finally:
            conn.close()
        query = dict(tool="codex", kind="skill", scope="user", page_size=100,
                     native_id=["x%_+中文", "other"])
        def page(n):
            return self.client.get("/agent-assets", headers=self.headers,
                                   query_string=dict(query, page=n)).json
        first, last = page(1), page(2)
        self.assertEqual((first["total"], len(last["items"])), (102, 2))
        self.assertEqual({a["asset_id"] for a in first["items"] + last["items"]},
                         {str(i) for i in range(102)})
        with patch.object(db, "AGENT_ASSET_NATIVE_FILTER", False):
            self.assertEqual(page(1)["total"], 103)
        self.assertEqual(self.client.get("/agent-assets", headers=self.headers,
                         query_string={"native_id": ["x"] * 101}).status_code, 400)
