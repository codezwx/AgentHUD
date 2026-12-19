"""Device merge regressions using a private SQLite database."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import db


class DeviceMerge(unittest.TestCase):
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
        for device in ("a", "b", "other"):
            db.insert_device(device, device, device, 1)
        self.conn = db.get_conn()
        self.addCleanup(self.conn.close)

    def merge(self, source="a", target="b"):
        return self.client.post("/device/merge", json={
            "source_device_id": source, "target_device_id": target, "master_token": "fixture",
        })

    def test_stable_ids_and_account_scoped_snapshots(self):
        db.insert_usage_records("b", [{"local_rowid": 7, "started_at": 7}], 1)
        db.insert_usage_records("a", [
            {"local_rowid": i, "source": source, "started_at": i, "session_id": "keep"}
            for i, source in [(2, "codex"), (1, "zcode"), (1, "codex")]
        ], 1)
        db.insert_snapshots("b", [{"ts": 10, "account": "one", "weekly_pct": 42}], 1)
        db.insert_snapshots("a", [{"ts": 10, "account": a} for a in ("", "one", "two")], 1)
        self.assertEqual(self.merge().json, {"records_moved": 3, "snapshots_moved": 2})
        rows = self.conn.execute(
            "SELECT source, local_rowid, session_id FROM usage_records "
            "WHERE device_id='b' AND local_rowid>7 ORDER BY local_rowid"
        )
        self.assertEqual([tuple(r) for r in rows], [
            ("codex", 2000000008, "keep"), ("zcode", 2000000009, "keep"),
            ("codex", 2000000010, "keep"),
        ])
        snapshots = db.query_snapshots(0, 20, ["b"])
        self.assertEqual({r["account"]: r["weekly_pct"] for r in snapshots},
                         {None: 0, "one": 42, "two": 0})
        self.assertEqual(db.insert_usage_records("b", [{"local_rowid": 8, "started_at": 8}], 1), 1)
        self.assertEqual(set(db.list_device_ids()), {"b", "other"})

    def test_window_conflicts_span_batches_and_fill_empty_metadata(self):
        for device, pct in (("a", 60), ("b", 10)):
            db.insert_agent_quota_snapshots(device, [
                {"ts": i, "source": "codex", "plan_type": device,
                 "windows": [{"key": "weekly", "used_pct": pct, "reset_at": pct}]}
                for i in range(1025)
            ] + [{"ts": 1, "source": "codex", "label": "sentinel",
                  "plan_name": device, "message": "fill" if device == "a" else None}], 1)
        db.merge_devices("a", "b")
        rows = db.query_agent_quota_snapshots(0, 2000, ["b"])
        self.assertEqual(len(rows), 1026)
        for row in rows:
            if row["label"]:
                self.assertEqual((row["message"], row["plan_name"], row["windows"]), ("fill", "b", []))
            else:
                self.assertEqual(row["plan_type"], "a")
                self.assertEqual(row["windows"], [{"key": "weekly", "used_pct": 60, "reset_at": 60}])
        self.assertEqual(db.count_agent_quota_snapshots(0, 2000, ["a"]), 0)

    def test_overflow_and_invalid_devices_do_not_move_data(self):
        for source in ("b", "missing", 1):
            self.assertEqual(self.merge(source).status_code, 400)
        for device, i in (("a", 1), ("b", 2**63 - 1)):
            db.insert_usage_records(device, [{"local_rowid": i, "started_at": 1}], 1)
        self.assertEqual(self.merge().status_code, 400)
        self.assertEqual(db.max_rowid_of("a"), 1)
        self.assertIn("a", db.list_device_ids())

    def test_late_failure_rolls_back_all_tables(self):
        db.insert_usage_records("a", [{"local_rowid": 1, "started_at": 1}], 1)
        db.insert_snapshots("a", [{"ts": 10}], 1)
        self.conn.execute("""
            CREATE TRIGGER stop_merge BEFORE DELETE ON devices
            BEGIN SELECT RAISE(ABORT, 'fixture'); END
        """)
        with self.assertRaises(sqlite3.IntegrityError):
            db.merge_devices("a", "b")
        self.assertEqual(db.max_rowid_of("a"), 1)
        self.assertEqual(db.count_snapshots(0, 20, ["a"]), 1)
        self.assertIn("a", db.list_device_ids())

    def test_upload_authenticated_before_merge_cannot_recreate_history(self):
        db.merge_devices("a", "b")
        with patch.object(app, "require_device_token", return_value=(None, "a")):
            response = self.client.post("/sync", json={
                "records": [{"local_rowid": 1, "started_at": 1}], "snapshots": [{"ts": 1}],
            })
        self.assertEqual(response.status_code, 401)
        self.assertEqual(db.total_records(), 0)
        self.assertEqual(db.count_snapshots(0, 20, []), 0)
