"""Mixed sync batches on an isolated SQLite database."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import db


class SyncBatch(unittest.TestCase):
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
        registration = self.client.post("/register", json={
            "master_token": "fixture", "device_name": "offline"
        }).json
        self.headers = {"Authorization": "Bearer " + registration["device_token"]}
        self.record = {"local_rowid": 1, "started_at": 10, "computed_total_tokens": 5}
        self.snapshot = {"ts": 10, "account": "test"}
        self.agent = {"ts": 10, "source": "codex", "label": "sample",
                      "windows": [{"key": "weekly", "used_pct": 5}]}

    def send(self, **changes):
        payload = dict(records=[self.record], snapshots=[self.snapshot],
                       agent_quota_snapshots=[self.agent], last_rowid=42,
                       last_snapshot_ts=99, last_agent_quota_snapshot_ts=100)
        payload.update(changes)
        return self.client.post("/sync", json=payload, headers=self.headers)

    def test_one_transaction_and_replay(self):
        statements = []
        connect = db.get_conn

        def traced():
            conn = connect()
            conn.set_trace_callback(statements.append)
            return conn

        with patch.object(db, "get_conn", traced):
            first = self.send().json
        self.assertEqual(statements.count("COMMIT"), 1)
        retry = self.send().json
        for name in ("accepted", "accepted_snapshots", "accepted_agent_quota_snapshots"):
            self.assertEqual((first[name], retry[name]), (1, 0))
        for response in (first, retry):
            self.assertEqual(response["max_rowid"], 42)
            self.assertEqual(response["max_snapshot_ts"], 99)
            self.assertEqual(response["max_agent_quota_snapshot_ts"], 100)

    def test_last_table_failure_rolls_back_without_cursor(self):
        response = self.send(agent_quota_snapshots=[dict(self.agent, ts=2**64)])
        self.assertEqual(response.status_code, 400)
        self.assertNotIn("max_rowid", response.json)
        self.assertEqual(db.total_records(), 0)
        self.assertEqual(db.count_snapshots(0, 20, []), 0)
        self.assertEqual(self.send().json["accepted"], 1)

    def test_ordered_revisions_and_legacy_sqlite(self):
        revised = dict(self.record, computed_total_tokens=8)
        for device, version in (("old", (3, 23, 0)), ("new", sqlite3.sqlite_version_info)):
            agents = [dict(self.agent, windows=[{"key": "weekly", "used_pct": pct}])
                      for pct in (5, 5, 15, 10, 20)]
            with patch.object(sqlite3, "sqlite_version_info", version):
                counts = db.insert_sync_batch(
                    device, [self.record, revised, self.record], [self.snapshot] * 2, agents, 1
                )
            self.assertEqual(counts, (2, 1, 3))
            rows = db.query_agent_quota_snapshots(0, 20, [device])
            self.assertEqual(rows[0]["windows"][0]["used_pct"], 20)
            self.assertEqual(db.query_usage_records(0, 20, [device])["rows"][0]["computed_total_tokens"], 8)

    def test_invalid_batch_does_not_write(self):
        for records in ([None], [{}], [dict(self.record, source="bad")]):
            self.assertEqual(self.send(records=records).status_code, 400)
        self.assertEqual(db.count_snapshots(0, 20, []), 0)
        self.assertEqual(db.count_agent_quota_snapshots(0, 20, []), 0)
