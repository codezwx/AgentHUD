// Optional browser regression. Run with Playwright and Chrome installed.
// Only the Tauri command boundary is simulated. No native files are modified.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

const { chromium } = createRequire(import.meta.url)("playwright");
const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { I18nProvider } from "./src/i18n";
      import { BatchDialog } from "./src/dashboard/agentAssets/BatchDialog";
      const nothing = () => {};
      const root = createRoot(document.getElementById("root"));
      window.openBatch = (mode, localAssets, capabilities) => root.render(
        <I18nProvider><BatchDialog key={Math.random()} mode={mode} localAssets={localAssets}
          localScopeContext={{tool:"claude",kind:"skill",scope:"project",query:""}}
          localProjectRoot="D:/source" defaultProjectRoot="D:/target" defaultDestDir="D:/download"
          remoteFilter={{}} capabilities={capabilities} dirHint={null}
          onUploadCompleted={nothing} onDestDirUsed={nothing} onClose={nothing}
          pickDirectory={callback => callback("D:/other")} /></I18nProvider>);
    `,
  },
  jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  bundle: true, write: false, loader: { ".svg": "dataurl", ".png": "dataurl" },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ locale: "en-US" });
page.setDefaultTimeout(5000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const local = { tool: "claude", kind: "skill", scope: "project", native_id: "demo", display_name: "Demo" };
const asset = { ...local, asset_id: "a_demo", origin_scope: "project", latest_version: 1,
  latest_manifest_sha256: "manifest", latest_bundle_sha256: "bundle", native_format: "skill-dir" };
const caps = [{ ...local, native_format: "skill-dir", status: "verified", installable: true,
  native_exportable: true, verified_versions: ["test"] }];
const button = name => page.getByRole("button", { name });
const open = mode => page.evaluate(args => window.openBatch(...args), [mode, [local], caps]);
let remote = [], attempts = [], loseResponse = false;
try {
  await page.exposeFunction("invokeFixture", async (command, args) => {
    switch (command) {
      case "agent_assets_preview_batch":
        return [{ Ok: { plan: { files: [], warnings: [], external_references: [], sensitive_fields: [] },
          baseline: { manifest_sha256: "manifest", bundle_sha256: "bundle" } } }];
      case "agent_assets_list_remote":
        return { items: remote, total: remote.length, page: 1, page_size: 100 };
      case "agent_assets_upload_local":
        attempts.push(args.target);
        if (loseResponse) {
          loseResponse = false;
          remote = [asset];
          throw new Error("Connection lost after commit");
        }
        return { revision: { version: 1 }, replayed: true };
      case "agent_assets_preview_remote":
        return { manifest: { files: [], native_id: args.assetId }, manifest_sha256: "manifest", bundle_sha256: "bundle" };
      case "agent_assets_preview_install":
        return { path: "D:/target/shared", directory: true, shared: true, exists: true, stamp: "old" };
      case "agent_assets_install_remote":
        attempts.push(args);
        return { installed_paths: ["D:/target/shared/SKILL.md"], skipped: [], warnings: [] };
      case "agent_assets_preview_destinations":
        return args.items.map(item => ({ Ok: { path: item.dest_dir + "/demo",
          identity: item.dest_dir + "/demo", exists: false, stamp: null } }));
      case "agent_assets_export_source":
        attempts.push(args);
        return { written: [args.destDir + "/demo/SKILL.md"], skipped: [], warnings: [] };
      default: throw new Error("Unexpected command " + command);
    }
  });
  await page.setContent('<div id="root"></div>');
  await page.evaluate(() => { window.__TAURI_INTERNALS__ = { invoke: window.invokeFixture }; });
  await page.addScriptTag({ content: outputFiles[0].text });
  await open("upload");
  loseResponse = true;
  await button(/Start upload/).click();
  await button(/Retry failed/).click();
  await page.locator("span").filter({ hasText: /^Succeeded$/ }).waitFor();
  assert.equal(attempts[0].mode, "create");
  assert.deepEqual(attempts[1], attempts[0], "Retry must replay the original creation request");
  attempts = [];
  await open("upload");
  await button(/Start upload/).waitFor();
  remote = [{ ...asset, latest_version: 2 }];
  await button(/Start upload/).click();
  await page.locator("span").filter({ hasText: /^Failed$/ }).waitFor();
  assert.equal(attempts.length, 0, "Do not overwrite a newer revision");

  remote = [asset, { ...asset, asset_id: "a_second", display_name: "Other" }];
  await open("install");
  await button("Use this source").first().click();
  await page.getByRole("searchbox").fill("Other");
  await button(/Exclude matches/).click();
  await button("Undo last change").click();
  await page.getByRole("checkbox").check();
  await button(/Start install/).click();
  await page.locator("span").filter({ hasText: /^Succeeded$/ }).waitFor();
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].assetId, asset.asset_id);
  assert.equal(attempts[0].expected.stamp, "old");
  assert.equal(attempts[0].overwrite, true);

  attempts = [];
  await open("download");
  await button(/Choose another folder/).last().click();
  await button(/Start download/).click();
  await page.locator("span").filter({ hasText: /^Succeeded$/ }).first().waitFor();
  assert.deepEqual(attempts.map(a => a.destDir), ["D:/download", "D:/other"]);
  assert.ok(attempts.every(a => !a.overwrite));
  assert.deepEqual(errors, []);
  console.log("Upload replay, revision change, conflict choice, undo and redirected download passed.");
} catch (error) {
  console.error(errors, (await page.locator("body").innerText()).slice(0, 800));
  throw error;
} finally {
  await browser.close();
}
