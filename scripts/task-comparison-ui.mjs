// Optional Playwright + Chrome regression. Uses synthetic local records only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

const { chromium } = createRequire(import.meta.url)("playwright");
async function pick(trigger, label) {
  await trigger.click();
  const options = trigger.locator("..").getByRole("option");
  await (typeof label === "number" ? options.nth(label) : options.filter({hasText:label})).click();
}
const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { I18nProvider } from "./src/i18n";
      import { TaskTimeline } from "./src/dashboard/sessions/TaskTimelinePanel";
      import { BudgetProvider } from "./src/dashboard/sessions/BudgetProvider";
      import { BudgetPanel } from "./src/dashboard/sessions/BudgetPanel";
      const root = createRoot(document.getElementById("root"));
      const sessions = Array.from({ length: 8 }, (_, i) => {
        const cost = i === 7 ? 2 : 1;
        const totals = { requests: 1, total_tokens: 100, cost_usd: cost, cost_cny: cost*7,
          unpriced_requests: 0, retries: 2 };
        const ts = 200 - i;
        const model_id = i === 7 ? "child-model" : "root-model";
        const request = { ...totals, ts, row_key: "r"+i, model_id, retry_count: 2, status: "completed" };
        return { ...totals, session_id: "task"+i, parent_session_id: i === 7 ? "task0" : null,
          source: i === 5 ? "claude" : "codex", project: i === 7 ? "/agent" : i === 5 ? "/two" : "/one", started_at: ts, last_at: ts, input_tokens: 100, cache_read_tokens: i ? 20 : 80,
          task_models: [{ ...totals, model_id }], recent_requests: [request], top_requests: [request],
          retry_stats: totals };
      });
      window.snapshot = [sessions.slice(0, 1), sessions].map((items, i) => {
        const from = 1700000000000 + i * 21600000;
        const to = from + 21600000;
        const day = { start: from, end: to, usd: 0, cny: 0, requests: 0, missing: 0 };
        return { from, to, days: [day], sessions: items, daily: items.map(s => [
          { ...day, usd: s.cost_usd, cny: s.cost_cny, requests: 1 }
        ]) };
      });
      window.showTasks = (n, today = true) => root.render(<I18nProvider><TaskTimeline sessions={sessions.slice(0,n)}
        generatedAt={1700043200000} today={today} windowHours={6} currency="usd" onDismiss={()=>{}} onOpen={()=>{}} /></I18nProvider>);
      window.showBudget = key => root.render(<I18nProvider>
        <BudgetProvider key={key} onOpen={()=>{}}><BudgetPanel currency="usd" sessions={sessions} /></BudgetProvider>
      </I18nProvider>);
      window.showTasks(8);
    `,
  },
  jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  bundle: true, write: false, outdir:"out", loader: { ".svg": "dataurl", ".png": "dataurl" },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const [locale, width] of [["en-US", 1100], ["zh-CN", 560]]) {
    const page = await browser.newPage({ locale, viewport: { width, height: 850 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("https://budget.invalid/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
    await page.goto("https://budget.invalid/");
    await page.addStyleTag({ path: "src/dashboard.css" });
    await page.evaluate(() => {
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => { window.call = [cmd, args]; return null; } };
    });
    await page.addStyleTag({ content: outputFiles.find(f => f.path.endsWith(".css")).text });
    await page.addScriptTag({ content: outputFiles.find(f => f.path.endsWith(".js")).text });
    const compare = page.locator(".db-compare");
    const choose = compare.locator(".db-btn");
    await choose.waitFor();
    assert.match(await choose.innerText(), locale === "en-US" ? /Compare costs/ : /成本对比/);
    await choose.click();
    await page.locator(".db-sessions__picks .db-pager button").last().click();
    await choose.click();
    const change = compare.locator("tbody tr:first-child td").last();
    assert.equal(await change.innerText(), "−$2.00");
    assert.match(await compare.locator("p strong").innerText(), /child-model/);
    assert.match(await compare.innerText(), /50\.0%/);
    await compare.getByRole("button", { name: /Swap|交换/ }).click();
    assert.equal(await change.innerText(), "+$2.00");
    await compare.getByRole("button", { name: /child-model/ }).click();
    assert.equal(await change.innerText(), "+$2.00");
    const selected = page.locator(".db-task__request--selected");
    await selected.locator("button").click();
    await selected.locator("[role=status]").waitFor();
    assert.deepEqual(await page.evaluate(() => window.call),
      ["get_task_request_log", { source: "codex", rowKey: "r7", startedAt: 193, sessionId: "task7" }]);
    await page.evaluate(() => window.showTasks(6));
    await compare.locator("[role=status]").waitFor();
    assert.equal(await compare.locator("table").count(), 0);
    await compare.getByRole("button", { name: /End comparison|结束对比/ }).click();
    await choose.waitFor();
    await page.evaluate(() => window.showTasks(8));
    const rank = page.locator(".db-ranking");
    await rank.locator("summary").click();
    const filters = rank.locator('[aria-haspopup="listbox"]');
    const rows = rank.locator("tbody tr");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 6);
    assert.match(await rows.first().innerText(), /task0/);
    await pick(filters.nth(1), "child-model");
    assert.equal(await rows.count(), 1);
    assert.match(await rows.first().innerText(), /\$3.00/);
    await rows.first().getByText("A", { exact: true }).click();
    await pick(filters.nth(0), "/two");
    assert.equal(await rows.count(), 0);
    await pick(filters.nth(1), 0);
    await pick(filters.nth(2), /claude/i);
    assert.match(await rows.first().innerText(), /task5/);
    await rank.locator(".db-ranking__filters > button").click();
    const headers = rank.locator("th button");
    await headers.nth(2).click();
    assert.match(await rows.first().innerText(), /20.0%/);
    await headers.nth(1).click();
    assert.match(await rows.first().innerText(), /task0/);
    await rank.locator(".db-pager button").last().click();
    assert.equal(await rows.count(), 1);
    await rows.first().getByText("B", { exact: true }).click();
    assert.equal(await change.innerText(), "−$2.00");
    await rank.locator(".db-pager button").first().click();
    await rows.first().locator("td .db-linkbtn").click();
    assert.match(await page.locator("h3.db-sessions__detail-title").innerText(), /task0/);
    assert.equal(await change.innerText(), "−$2.00");
    const projects = page.locator(".db-project-cost");
    await projects.locator("summary").click();
    const search = projects.getByRole("searchbox");
    await search.fill("/agent");
    await projects.locator("[role=status]").waitFor();
    await search.fill("ONE");
    const project = projects.locator("tbody tr").first();
    assert.deepEqual(await project.locator("td").allInnerTexts(), ["/one", "6", "700", "$8.00", "$2.00"]);
    await project.locator("button").click();
    const detail = projects.locator(".db-project-detail");
    assert.equal(await detail.locator(".db-project-task").count(), 6);
    assert.deepEqual(await detail.locator("tbody tr").first().locator("td").allInnerTexts(),
      ["root-model", "6", "600", "$6.00"]);
    await detail.getByRole("button", { name: /task1/ }).click();
    assert.match(await page.locator("h3.db-sessions__detail-title").innerText(), /task1/);
    await page.evaluate(() => { window.call = null; });
    await detail.getByRole("button", { name: /child-model/ }).click();
    await selected.locator("button").click();
    await selected.locator("[role=status]").waitFor();
    assert.deepEqual(await page.evaluate(() => window.call),
      ["get_task_request_log", { source: "codex", rowKey: "r7", startedAt: 193, sessionId: "task7" }]);
    await search.fill("/two");
    assert.equal(await detail.count(), 0);
    await project.locator("button").click();
    await page.evaluate(() => window.showTasks(4));
    await projects.locator("[role=status]").waitFor();
    assert.equal(await detail.count(), 0);
    await page.evaluate(() => {
      window.showTasks(8, false);
      window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
        window.call = [cmd, args];
        if (!window.retried) { window.retried = true; throw Error("offline"); }
        return window.snapshot;
      };
    });
    const trends = page.locator(".db-trends");
    await trends.locator("summary").click();
    await trends.locator("button:enabled").first().click();
    const first = trends.locator("tbody tr").first();
    await first.waitFor();
    assert.deepEqual(await page.evaluate(() => window.call),
      ["get_project_trends", { windowHours: 6, endMs: 1700043200000 }]);
    assert.deepEqual(await first.locator("td").allInnerTexts(), ["/one", "$1.00", "$8.00", "+$7.00", "+700.0%"]);
    assert.equal(await trends.locator("tbody tr").last().locator("td").last().innerText(), "—");
    await first.locator("button").click();
    assert.equal(await trends.locator(".db-trends__bar").count(), 2);
    assert.match(await trends.locator(".db-project-detail").innerText(), /child-model/);
    await trends.getByRole("button", { name: /task1/ }).click();
    assert.match(await page.locator("h3.db-sessions__detail-title").innerText(), /task1/);
    await page.evaluate(() => {
      window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
        window.call = [cmd, args];
        const snapshot = window.snapshot[1];
        if (cmd === "get_task_request_log") return null;
        if (cmd === "get_budget_spend_evidence") {
          if (window.changedEvidence) return [];
          const request = { ...snapshot.sessions[7].top_requests[0], ts: args.start + 1, cost_usd: 9, cost_cny: 63 };
          const model = (i, cost) => ({ ...snapshot.sessions[i].task_models[0], cost_usd: cost, cost_cny: cost * 7 });
          return [
            { source: "codex", session_id: "task0", before: [model(0, 7)], current: [model(0, 1)],
              top: [{ ...snapshot.sessions[0].top_requests[0], ts: args.start, retry_count: 0 }], retried: [] },
            { source: "codex", session_id: "task7", before: [], current: [model(7, 9)], top: [request], retried: [request] },
          ];
        }
        if (cmd === "get_budget_backtest") {
          const start = d => new Date(args.year, args.month - 1, d).getTime();
          const n = new Date(args.year, args.month, 0).getDate();
          const days = Array.from({ length: n }, (_, i) => ({ start: start(i+1), end: start(i+2) }));
          const sessions = window.emptyMonth ? [] : [snapshot.sessions[0], snapshot.sessions[7]];
          const primary = days.map(d => ({ ...d, usd: 1, cny: 7, requests: 1, missing: 0, project: "/one" }));
          return { from: start(1), to: start(n+1), days, sessions, daily: [primary,
            [{ ...primary[8], usd: 9, cny: 63, project: "/agent" }]] };
        }
        const day = d => new Date(2026, 2, d).getTime();
        const days = Array.from({ length: 8 }, (_, i) => ({ start: day(i+1), end: day(i+2) }));
        const monthly = { ...snapshot, from: day(1), to: new Date(2026, 2, 8, 12).getTime(), days,
          daily: snapshot.sessions.map((s, i) => [{
            ...days[i], usd: s.cost_usd, cny: s.cost_cny, requests: 1, missing: 0,
          }]) };
        return [args.daily ? snapshot : null, args.monthly ? monthly : null];
      };
      window.showBudget(1);
    });
    const budget = page.locator(".db-budgets");
    await budget.locator("summary").click();
    const path = budget.locator("input").first(), limit = budget.locator("input[type=number][aria-label]");
    const save = budget.locator("button[type=submit]");
    await path.fill("/one");
    await limit.fill("0");
    assert.ok(await save.isDisabled());
    await limit.fill("10");
    await save.click();
    const alert = page.locator(".db-budget-alert");
    await alert.waitFor();
    assert.equal(await alert.getAttribute("data-level"), "1");
    assert.equal(await budget.locator(".db-budget-tasks details").count(), 6);
    await budget.locator(".db-budget-tasks summary").first().click();
    assert.match(await budget.locator(".db-budget-tasks details").first().innerText(), /child-model/);
    await alert.locator("button").last().click();
    await page.evaluate(() => window.showBudget(2));
    await budget.locator("summary").click();
    await budget.locator("progress").waitFor();
    assert.equal(await alert.count(), 0);
    const rule = budget.locator(".db-budget-row");
    await rule.locator("button").first().click();
    await limit.fill("8");
    await save.click();
    await alert.waitFor();
    assert.equal(await alert.getAttribute("data-level"), "2");
    await alert.locator("button").last().click();
    await path.fill("/one");
    await pick(budget.locator('[aria-haspopup="listbox"]').first(),1);
    await limit.fill("20");
    await save.click();
    await budget.locator("progress").nth(1).waitFor();
    assert.deepEqual(await page.evaluate(() => window.call), ["get_project_budgets", { daily: true, monthly: true }]);
    const forecast = budget.locator(".db-budget-forecast");
    assert.equal(await forecast.count(), 1);
    assert.match(await forecast.innerText(), /\$0.50/);
    assert.match(await forecast.innerText(), /\$28.14/);
    assert.match(await forecast.innerText(), /\$8.14/);
    assert.match(await forecast.innerText(), /Mar 22|3月22日/);
    assert.equal(await alert.count(), 0);
    const test = budget.locator(".db-backtest");
    assert.equal(await test.count(), 1);
    await test.locator("summary").click();
    await test.locator("table").waitFor();
    const monthTrigger = test.locator('[aria-haspopup="listbox"]');
    await monthTrigger.click();
    assert.equal(await test.getByRole("option").count(), 12);
    await monthTrigger.press("Escape");
    assert.match(await test.innerText(), /平均绝对误差|Mean absolute error/);
    assert.match(await test.locator("tbody tr").nth(8).innerText(), /突增|Spike/);
    assert.match(await test.locator("tbody tr").nth(8).innerText(), /−\$9.00/);
    await test.locator("tbody tr").nth(8).locator("button").click();
    const spend = test.locator(".db-attribution");
    await spend.locator("table").waitFor();
    assert.match(await spend.locator("tbody tr").first().innerText(), /child-model/);
    assert.equal(await spend.locator(".db-spend-row").count(), 2);
    await spend.getByRole("checkbox").check();
    assert.equal(await spend.locator(".db-spend-row").count(), 1);
    const controls = spend.locator(".db-ranking__filters button");
    await controls.nth(1).click();
    assert.match(await spend.locator("tbody tr").first().innerText(), /task0/);
    await controls.nth(2).click();
    assert.match(await spend.locator("tbody tr").first().innerText(), /task7/);
    await spend.locator("tbody button").first().click();
    await spend.locator(".db-spend-row button").click();
    await spend.locator(".db-spend-row [role=status]").waitFor();
    assert.equal(await page.evaluate(() => window.call[1].sessionId), "task7");
    await page.evaluate(() => { window.changedEvidence = true; });
    await test.locator("tbody tr").nth(7).locator("button").click();
    await spend.getByText(/账本与回测金额不一致|Ledger amounts changed/).waitFor();
    assert.equal(await spend.locator(".db-spend-row").count(), 0);
    await page.evaluate(() => { window.emptyMonth = true; });
    await pick(test.locator('[aria-haspopup="listbox"]'),1);
    assert.equal(await spend.count(), 0);
    await test.getByText(/没有请求记录|No requests/).waitFor();
    assert.equal(await test.locator("table").count(), 0);
    await test.locator("summary").click();
    await rule.last().locator("button").nth(1).click();
    await rule.last().locator("button").nth(1).click();
    assert.equal(await rule.count(), 1);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Task comparison, project costs, budget thresholds, monthly forecast, backtest, spending attribution and deletion passed.");
} finally {
  await browser.close();
}
