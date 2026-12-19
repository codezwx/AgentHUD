"""History cleanup on isolated SQLite databases."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import db


class Cleanup(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        for change in (
            patch.object(db, "DATA_DIR", root),
            patch.object(db, "DB_PATH", root / "test.db"),
            patch.object(db, "_CLEANUP_BATCH_SIZE", 2),
            patch.object(app, "MASTER_TOKEN", "fixture"),
        ):
            change.start()
            self.addCleanup(change.stop)
        db.init_db()
        self.client = app.app.test_client()
        self.conn = db.get_conn()
        self.addCleanup(self.conn.close)
        with self.conn:
            for ts in range(7):
                self.conn.execute(
                    "INSERT INTO usage_records(device_id, local_rowid, started_at, uploaded_at) "
                    "VALUES ('d', ?, ?, 1)", (ts, ts))
                self.conn.execute(
                    "INSERT INTO quota_snapshots(device_id, ts, account) VALUES ('d', ?, ?)",
                    (ts, "a" if ts % 2 else ""))
                self.conn.execute(
                    "INSERT INTO agent_quota_snapshots(device_id, ts, source, window_key) "
                    "VALUES ('d', ?, 'codex', 'weekly')", (ts,))

    def times(self, table):
        field = "started_at" if table == "usage_records" else "ts"
        return [r[0] for r in self.conn.execute(f"SELECT {field} FROM {table} ORDER BY 1")]

    def test_batches_release_both_locks_and_keep_boundary(self):
        writes = []

        def upload(_):
            self.assertFalse(db._db_lock.locked())
            if not writes:
                with self.conn:
                    self.conn.execute(
                        "INSERT INTO usage_records(device_id,local_rowid,started_at,uploaded_at) "
                        "VALUES ('new',1,1,1)")
                writes.append(True)

        with patch.object(db.time, "sleep", upload):
            self.assertEqual(db.purge_expired(5), 5)
        self.assertEqual(self.times("usage_records"), [1, 5, 6])
        for table in ("quota_snapshots", "agent_quota_snapshots"):
            self.assertEqual(self.times(table), [5, 6])
        self.assertEqual(db.purge_expired(5), 1)
        self.assertEqual(db.purge_expired(5), 0)

    def test_unattributed_only_and_repeat(self):
        self.assertEqual(db.purge_unattributed(), 4)
        self.assertEqual(db.purge_unattributed(), 0)
        self.assertEqual(self.times("quota_snapshots"), [1, 3, 5])
        self.assertEqual(db.total_records(), 7)
        self.assertEqual(len(self.times("agent_quota_snapshots")), 7)

    def test_manual_rollback_and_background_resume(self):
        self.conn.execute("""
            CREATE TRIGGER stop_cleanup BEFORE DELETE ON quota_snapshots
            BEGIN SELECT RAISE(ABORT, 'fixture'); END
        """)
        with self.assertRaises(sqlite3.IntegrityError):
            db.delete_before(5)
        self.assertEqual(db.total_records(), 7)
        with self.assertRaises(sqlite3.IntegrityError):
            db.purge_expired(5)
        self.assertEqual(db.total_records(), 2)
        self.conn.execute("DROP TRIGGER stop_cleanup")
        self.assertEqual(db.purge_expired(5), 0)
        self.assertEqual(self.times("quota_snapshots"), [5, 6])
        self.assertEqual(self.times("agent_quota_snapshots"), [5, 6])

    def test_invalid_days_cannot_clear_history(self):
        for days in (0, -1, 0.5, True, "1", 2**32):
            response = self.client.post("/cleanup", json={
                "master_token": "fixture", "action": "before", "days": days,
            })
            self.assertEqual(response.status_code, 400)
        self.assertEqual(db.total_records(), 7)
        for enabled, days in (("false", 1), (True, 0), (True, 0.5)):
            response = self.client.post("/cleanup/config", json={
                "master_token": "fixture", "auto_enabled": enabled, "auto_days": days,
            })
            self.assertEqual(response.status_code, 400)
        self.assertIsNone(db.get_config(app.CLEANUP_CONFIG_KEY))

    def test_worker_isolates_errors_and_rechecks_config(self):
        app._save_cleanup_config({"auto_enabled": True, "auto_days": 1})
        with patch.object(db, "now_ms", return_value=86_400_005), patch.object(
            db, "purge_unattributed", side_effect=sqlite3.OperationalError("busy")
        ), self.assertLogs(level="ERROR"):
            app._run_auto_cleanup()
        self.assertEqual(self.times("usage_records"), [5, 6])
        db.set_config(app.CLEANUP_CONFIG_KEY, '{"auto_enabled":"false","auto_days":1}')
        with self.assertLogs(level="WARNING"):
            app._run_auto_cleanup()
        self.assertEqual(self.times("usage_records"), [5, 6])
