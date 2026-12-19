"""Offline regression for GET /usage optional clip_trend=1 (HUD hour opt-in)."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import db


HOUR = 3_600_000
MINUTE = 60_000
BASE = 1_797_386_400_000  # UTC 整点
FROM = BASE + 30 * MINUTE
TO = FROM + 24 * HOUR


def _record(rowid, started_at, tokens, source="codex"):
    return {
        "source": source,
        "local_rowid": rowid,
        "started_at": started_at,
        "model_id": "gpt-5-codex",
        "provider_id": "openai",
        "input_tokens": tokens,
        "output_tokens": 0,
        "cache_read_input_tokens": 0,
        "cache_creation_input_tokens": 0,
        "reasoning_tokens": 0,
        "computed_total_tokens": tokens,
        "service_tier": "fast" if source == "codex" else None,
    }


def _fast_sum(points):
    return sum(
        point.get("codex_modes", {}).get("fast", {}).get("total_tokens", 0)
        for point in points
    )


class UsageClipQuery(unittest.TestCase):
    def test_in_memory_hour_clip_and_default_modes(self):
        conn = sqlite3.connect(":memory:")
        conn.execute(
            """
            CREATE TABLE usage_records (
                device_id TEXT, source TEXT, started_at INTEGER,
                model_id TEXT, provider_id TEXT,
                input_tokens INTEGER DEFAULT 0,
                output_tokens INTEGER DEFAULT 0,
                cache_read_input_tokens INTEGER DEFAULT 0,
                cache_creation_input_tokens INTEGER DEFAULT 0,
                reasoning_tokens INTEGER DEFAULT 0,
                computed_total_tokens INTEGER DEFAULT 0,
                service_tier TEXT
            )
            """
        )
        rows = [
            ("remote-1", "codex", FROM - 1, 90, 90),
            ("remote-1", "codex", FROM, 10, 10),
            ("remote-1", "codex", TO - 1, 5, 5),
            ("remote-1", "codex", TO, 50, 50),
            ("remote-1", "zcode", FROM, 777, 777),
            ("remote-2", "codex", FROM, 888, 888),
        ]
        conn.executemany(
            """
            INSERT INTO usage_records
                (device_id, source, started_at, model_id, provider_id,
                 input_tokens, computed_total_tokens, service_tier)
            VALUES (?, ?, ?, 'gpt-5-codex', 'openai', ?, ?, 'fast')
            """,
            rows,
        )

        overall, by_model = db._query_overall_and_models(
            conn, FROM, TO, ["remote-1"], source="codex"
        )
        self.assertEqual(overall["total_tokens"], 15)
        self.assertEqual(overall["requests"], 2)
        self.assertEqual(sum(m["total_tokens"] for m in by_model), 15)

        clipped = db._query_trend(
            conn, FROM, TO, "hour", ["remote-1"], source="codex", clip_trend=True
        )
        self.assertEqual(len(clipped), 25)
        self.assertEqual(sum(p["total_tokens"] for p in clipped), 15)
        self.assertEqual(clipped[0]["total_tokens"], 10)
        self.assertEqual(clipped[-1]["total_tokens"], 5)
        self.assertEqual(_fast_sum(clipped), 15)
        self.assertEqual(clipped[0]["codex_modes"]["fast"]["total_tokens"], 10)
        self.assertEqual(clipped[-1]["codex_modes"]["fast"]["total_tokens"], 5)

        default = db._query_trend(
            conn, FROM, TO, "hour", ["remote-1"], source="codex"
        )
        self.assertEqual(len(default), 25)
        self.assertEqual(sum(p["total_tokens"] for p in default), 155)
        self.assertEqual(default[0]["total_tokens"], 100)
        self.assertEqual(default[-1]["total_tokens"], 55)
        self.assertEqual(_fast_sum(default), 155)

        aligned = db._query_trend(
            conn, BASE, BASE + 24 * HOUR, "hour", ["remote-1"],
            source="codex", clip_trend=True,
        )
        self.assertEqual(len(aligned), 24)
        self.assertEqual(sum(p["total_tokens"] for p in aligned), 100)
        self.assertEqual(aligned[0]["total_tokens"], 100)

        empty = db._query_trend(
            conn, FROM, FROM, "hour", ["remote-1"], source="codex", clip_trend=True
        )
        reverse = db._query_trend(
            conn, TO, FROM, "hour", ["remote-1"], source="codex", clip_trend=True
        )
        self.assertEqual(empty, [])
        self.assertEqual(reverse, [])

        day_default = db._query_trend(
            conn, FROM, TO, "day", ["remote-1"], source="codex"
        )
        day_clip = db._query_trend(
            conn, FROM, TO, "day", ["remote-1"], source="codex", clip_trend=True
        )
        self.assertEqual(day_clip, day_default)
        conn.close()


class UsageClipEndpoint(unittest.TestCase):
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
        self.device_id = reg["device_id"]
        self.headers = {"Authorization": "Bearer " + reg["device_token"]}
        records = [
            _record(1, FROM - 1, 90),
            _record(2, FROM, 10),
            _record(3, TO - 1, 5),
            _record(4, TO, 50),
            _record(1, FROM, 777, source="zcode"),
        ]
        db.insert_usage_records(self.device_id, records, BASE)

    def test_record_views_preserve_filters_paging_and_legacy_response(self):
        base = (f"/usage_records?from_ms={FROM}&to_ms={TO}&devices={self.device_id}"
                "&source=codex&model_id=gpt-5-codex&offset=1&limit=1")

        def query(suffix):
            response = self.client.get(base + suffix, headers=self.headers)
            self.assertEqual(response.status_code, 200)
            return response.json

        full = query("")
        self.assertEqual(full["total"], 2)
        self.assertEqual(full["by_model"][0]["requests"], 2)
        self.assertEqual(query("&view=unknown"), full)
        with patch.object(db, "USAGE_RECORD_VIEWS", ()):
            self.assertEqual(query("&view=keys"), full)
        self.assertEqual(query("&view=rows"), dict(full, by_model=[]))
        self.assertEqual(query("&view=keys"), {
            "total": 2, "by_model": [],
            "rows": [{"device_id": self.device_id, "source": "codex",
                      "local_rowid": 2, "started_at": FROM}],
        })
        empty = self.client.get(
            f"/usage_records?exclude_device={self.device_id}&view=keys",
            headers=self.headers,
        )
        self.assertEqual(empty.json, {"total": 0, "rows": [], "by_model": []})

    def test_record_views_skip_unused_sql(self):
        statements = []
        connect = db.get_conn

        def traced():
            conn = connect()
            conn.set_trace_callback(statements.append)
            return conn

        with patch.object(db, "get_conn", traced):
            for view in ("rows", "keys"):
                statements.clear()
                page = db.query_usage_records(FROM, TO, [], view=view)
                sql = " ".join(statements).upper()
                self.assertEqual(page["total"], 3)
                self.assertNotIn("GROUP BY", sql)
                self.assertNotIn("COUNT(*)", sql)
                self.assertEqual("SPEED_EVIDENCE" in sql, view == "rows")
                self.assertEqual([row["source"] for row in page["rows"]],
                                 ["codex", "codex", "zcode"])
            statements.clear()
            summary = db.query_usage_records(FROM, TO, [], limit=0)
            self.assertEqual(summary["total"], 3)
            self.assertEqual(summary["rows"], [])
            self.assertEqual(len(summary["by_model"]), 2)
            self.assertEqual(sum("FROM usage_records" in sql for sql in statements), 1)

    def test_record_page_counts_and_device_lookup(self):
        base = f"/usage_records?from_ms={FROM}&to_ms={TO}&view=keys"
        with patch.object(db, "list_devices", side_effect=AssertionError("unexpected stats")):
            for offset, limit, expected in (
                (0, 0, []), (0, 2, [3, 2]), (0, 3, [3, 2, 1]),
                (1, 2, [2, 1]), (2, 5, [1]), (3, 1, []), (2**64, 1, []),
            ):
                page = self.client.get(
                    f"{base}&limit={limit}&offset={offset}", headers=self.headers
                ).json
                self.assertEqual(page["total"], 3)
                self.assertEqual([r["local_rowid"] for r in page["rows"]], expected)
        with patch.object(db, "list_device_ids", None):
            self.assertEqual(self.client.get(base, headers=self.headers).json["total"], 3)

    def test_record_index_upgrade_and_stable_pages(self):
        # 模拟旧版本的两个时间索引，并检查重复启动。
        conn = db.get_conn()
        try:
            conn.executescript("""
                DROP INDEX idx_usage_page;
                DROP INDEX idx_device_page;
                CREATE INDEX idx_started ON usage_records(started_at);
                CREATE INDEX idx_device_started ON usage_records(device_id, started_at);
            """)
        finally:
            conn.close()
        db.init_db()
        db.init_db()
        conn = db.get_conn()
        try:
            indexes = {r["name"] for r in conn.execute("PRAGMA index_list(usage_records)")}
            self.assertTrue({"idx_usage_page", "idx_device_page"} <= indexes)
            self.assertFalse({"idx_started", "idx_device_started"} & indexes)
        finally:
            conn.close()

        db.insert_usage_records("second", [_record(i, FROM, 1) for i in range(12)], BASE)
        devices = [self.device_id, "second"]
        full = db.query_usage_records(FROM, TO, devices, view="keys")
        self.assertEqual(full["total"], 15)
        rows = []
        for offset in range(0, 16, 3):
            page = db.query_usage_records(FROM, TO, devices, offset=offset, limit=3, view="keys")
            self.assertEqual(page["total"], 15)
            rows.extend(page["rows"])
        self.assertEqual(rows, full["rows"])
        self.assertEqual(rows, sorted(rows, key=lambda r: (
            -r["started_at"], r["device_id"], r["source"], r["local_rowid"]
        )))

    def test_period_detail_overlaps_duplicates_and_hour_boundaries(self):
        db.insert_usage_records(self.device_id, [
            _record(10, FROM + 1, 3), _record(11, FROM + 2, 7),
        ], BASE)
        windows = [[FROM + 1, TO], [FROM, FROM + 2], [FROM, TO],
                   [FROM, TO], [TO, FROM], [TO, TO]]
        response = self.client.post("/period_detail", headers=self.headers, json={
            "periods": windows, "source": "codex", "devices": self.device_id,
        })
        self.assertEqual(response.status_code, 200)
        buckets = response.json["buckets"]
        self.assertEqual([[b["reset_at"], b["end_at"]] for b in buckets], windows)
        self.assertEqual([[(r["requests"], r["total_tokens"]) for r in b["rows"]]
                          for b in buckets], [
            [(2, 10), (1, 5)], [(2, 13)], [(3, 20), (1, 5)],
            [(3, 20), (1, 5)], [], [],
        ])
        self.assertEqual(buckets[2]["rows"][0]["started_at"], BASE)
        spans = [(s, e) for s, e, _ in db._period_segments({(1, 5): {}, (3, 7): {}, (9, 10): {}})]
        self.assertEqual(spans, [(1, 3), (3, 5), (5, 7), (9, 10)])

    def test_period_detail_validates_before_empty_device_response(self):
        for device in ("missing", self.device_id):
            for periods in ([1], [[0, True]], [[0, 2**63]], [[0, 1]] * 201):
                response = self.client.post("/period_detail", headers=self.headers, json={
                    "devices": device, "periods": periods,
                })
                self.assertEqual(response.status_code, 400)
        response = self.client.post("/period_detail", headers=self.headers, json={
            "devices": "missing", "periods": [[FROM, TO]],
        })
        self.assertEqual(response.json["buckets"][0]["rows"], [])

    def test_usage_reuses_exact_modes_and_preserves_partial_window(self):
        for clip, expected_calls in ((True, 1), (False, 2)):
            with patch.object(db, "_query_codex_modes", wraps=db._query_codex_modes) as modes:
                report = db.query_usage(FROM, TO, "hour", [], clip_trend=clip)
                self.assertEqual(modes.call_count, expected_calls)
            self.assertEqual(report["overall"]["total_tokens"], 792)
            self.assertEqual(report["overall"]["requests"], 3)
            self.assertEqual(report["codex_modes"]["fast"], {"requests": 2, "total_tokens": 15})
            self.assertEqual(_fast_sum(report["trend"]), 15 if clip else 155)

    def test_clip_trend_only_changes_hour_trend_and_codex_modes(self):
        base_url = (
            f"/usage?from_ms={FROM}&to_ms={TO}&bucket=hour"
            f"&devices={self.device_id}&source=codex"
        )
        default = self.client.get(base_url, headers=self.headers).json
        clipped = self.client.get(
            base_url + "&clip_trend=1", headers=self.headers
        ).json

        self.assertEqual(set(clipped.keys()), set(default.keys()))
        self.assertEqual(clipped["overall"], default["overall"])
        self.assertEqual(clipped["overall"]["total_tokens"], 15)
        self.assertEqual(clipped["codex_modes"], default["codex_modes"])
        self.assertEqual(clipped["codex_modes"]["fast"]["total_tokens"], 15)

        self.assertEqual(len(default["trend"]), 25)
        self.assertEqual(sum(p["total_tokens"] for p in default["trend"]), 155)
        self.assertEqual(_fast_sum(default["trend"]), 155)
        self.assertEqual(len(clipped["trend"]), 25)
        self.assertEqual(sum(p["total_tokens"] for p in clipped["trend"]), 15)
        self.assertEqual(_fast_sum(clipped["trend"]), 15)
        self.assertEqual(clipped["trend"][0]["total_tokens"], 10)
        self.assertEqual(clipped["trend"][-1]["total_tokens"], 5)

        day_url = base_url.replace("bucket=hour", "bucket=day")
        self.assertEqual(
            self.client.get(day_url + "&clip_trend=1", headers=self.headers).json,
            self.client.get(day_url, headers=self.headers).json,
        )
        for to_ms in (FROM, FROM - 1):
            empty = self.client.get(
                f"/usage?from_ms={FROM}&to_ms={to_ms}&bucket=hour"
                f"&devices={self.device_id}&source=codex&clip_trend=1",
                headers=self.headers,
            ).json
            self.assertEqual(empty["trend"], [])


if __name__ == "__main__":
    unittest.main()
