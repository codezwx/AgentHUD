"""Asset library pagination, revision reads and atomic quota checks."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import db


class AssetQueries(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        for change in (patch.object(db, "DATA_DIR", root), patch.object(db, "DB_PATH", root / "test.db")):
            change.start()
            self.addCleanup(change.stop)
        db.init_db()
        self.meta = dict(tool="codex", kind="skill", native_id="test", origin_scope="global",
                         native_format="md", display_name="Example_10%", description=None)

    def revision(self, n):
        return dict(bundle_sha256=f"b{n}", manifest_sha256=f"m{n}", total_size=n, entry_count=1)

    def create(self, key="first", size=10):
        return db.insert_agent_asset("dev", self.meta, self.revision(size), b"x" * size,
                                     key, 100, 100000)

    def update(self, asset, version, size, keep=2, quota=100):
        return db.update_agent_asset(asset, "dev", version, self.meta, self.revision(size),
                                     b"x" * size, 200, keep, quota)

    def test_paging_ties_literals_and_out_of_range(self):
        ids = []
        for i in range(6):
            self.meta["native_id"] = f"item{i}"
            ids.append(self.create(str(i))["asset"]["asset_id"])
        query = dict(tool="codex", kind="skill", scope="global", q="EXAMPLE_10%", page_size=3)
        pages = [db.query_agent_assets(page=p, **query) for p in (1, 2, 3, 2**64)]
        self.assertEqual([p["total"] for p in pages], [6] * 4)
        self.assertEqual([a["asset_id"] for p in pages for a in p["items"]], sorted(ids))
        self.assertEqual(db.query_agent_assets(q="Example_1%")["total"], 0)
        self.assertEqual(db.query_agent_assets(tool="missing")["total"], 0)

    def test_metadata_reads_never_load_bundle(self):
        connect = db.get_conn

        def metadata_only():
            conn = connect()
            def authorize(action, table, column, *_):
                if action == sqlite3.SQLITE_READ and column == "bundle_blob":
                    return sqlite3.SQLITE_DENY
                return sqlite3.SQLITE_OK
            conn.set_authorizer(authorize)
            return conn

        with patch.object(db, "get_conn", metadata_only):
            asset = self.create()["asset"]["asset_id"]
            self.assertTrue(self.create()["replayed"])
            self.assertTrue(self.create("other")["deduplicated"])
            self.assertTrue(self.update(asset, 1, 10)["deduplicated"])
            self.assertEqual(self.update(asset, 1, 20)["revision"]["version"], 2)
            self.assertEqual(db.agent_asset_library_bytes(), 30)
            self.assertEqual([r["version"] for r in db.query_agent_asset_revisions(asset)], [2, 1])
        self.assertEqual(db.get_agent_asset_bundle(asset, 2), b"x" * 20)

    def test_eviction_quota_conflict_and_deletion(self):
        asset = self.create()["asset"]["asset_id"]
        self.update(asset, 1, 20)
        with self.assertRaises(db.AgentAssetVersionConflict):
            self.update(asset, 1, 20)
        with self.assertRaises(db.AgentAssetQuotaExceeded):
            self.update(asset, 2, 30, quota=49)
        self.assertEqual(db.agent_asset_library_bytes(), 30)
        self.update(asset, 2, 30, quota=50)
        self.assertIsNone(db.get_agent_asset_bundle(asset, 1))
        self.assertEqual(db.agent_asset_library_bytes(), 50)
        self.update(asset, 3, 40, keep=1, quota=40)
        db.init_db()
        self.assertEqual(db.agent_asset_library_bytes(), 40)
        self.assertEqual([r["version"] for r in db.query_agent_asset_revisions(asset)], [4])
        db.delete_agent_asset(asset, 4)
        self.assertEqual(db.agent_asset_library_bytes(), 0)
        self.assertIsNone(db.query_agent_asset_revisions(asset))
