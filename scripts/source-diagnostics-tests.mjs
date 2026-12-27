import assert from "node:assert/strict";
import { withDesktopModule } from "./desktop-ssr-loader.mjs";

await withDesktopModule("/src/dashboard/settings/SourceDiagnostics.tsx", ({ diagnosticStatus, diagnosticReport }) => {
  const root = { path: "/Users/private-account/secret", present: true, unreadable: false, files: 31,
    latest_ms: 1730000000000, skipped_copies: 5 };
  const data = { source: "pi", roots: [root], index: { records: 99, sessions: 30, latest_ms: 1790000000000,
    duplicate_events: 2, private: "secret" }, index_error: false, import_error: false };
  assert.equal(diagnosticStatus(null), "error");
  assert.equal(diagnosticStatus(data), "ready");
  assert.equal(diagnosticStatus({ ...data, index: null }), "empty");
  assert.equal(diagnosticStatus({ ...data, index_error: true }), "indexError");
  assert.equal(diagnosticStatus({ ...data, import_error: true }), "importError");
  assert.equal(diagnosticStatus({ ...data, roots: [{ ...root, unreadable: true }] }), "blocked");
  assert.equal(diagnosticStatus({ ...data, roots: [] }), "history");
  assert.equal(diagnosticStatus({ ...data, roots: [], index: null }), "absent");
  for (const locale of ["zh", "en"]) {
    const report = diagnosticReport({ pi: data, secret: data, claude: null }, locale);
    assert.match(report, /Cindy Pi/);
    assert.match(report, /99/);
    assert.match(report, /31/);
    assert.doesNotMatch(report, /secret|Users|private-account|173000|179000/);
  }
});
console.log("Local diagnostics states and redacted reports passed.");
