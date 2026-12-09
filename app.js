"use strict";
/* ============================================================
   Reliability Reporter
   Layer 1: Mock JIRA data layer — issues shaped exactly like the
            JIRA REST API v3 /search response objects.
   Layer 2: Aggregation layer — filters (JQL-like), group-bys,
            week-over-week math, Pareto, aging.
   Layer 3: Presentation — KPI cards, hand-rolled SVG charts,
            alert rules, and the auto-report generator.
   ============================================================ */

/* ---------- Seeded RNG (deterministic demo data) ---------- */
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261208);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const randInt = (min, max) => min + Math.floor(rand() * (max - min + 1));

/* ---------- Domain model ---------- */
const COMPONENTS = {
  "Battery Pack":   { color: "#0b6bcb", modes: ["Cell imbalance", "BMS fault code", "Range degradation", "Connector corrosion"] },
  "Drive Unit":     { color: "#7c4dbc", modes: ["Gear whine", "Inverter fault", "Oil seepage", "Bearing wear"] },
  "Thermal System": { color: "#c62f3b", modes: ["Coolant pump failure", "Radiator leak", "HVAC compressor fault", "Temp sensor drift"] },
  "Suspension":     { color: "#1c7c43", modes: ["Air spring leak", "Control arm wear", "Damper noise"] },
  "Brakes":         { color: "#b97a0c", modes: ["Pad wear sensor fault", "Caliper sticking", "Rotor scoring"] },
  "Infotainment":   { color: "#0e7c86", modes: ["Display freeze", "Connectivity drop", "Audio distortion"] },
  "Charging Port":  { color: "#555f6b", modes: ["Latch failure", "Pin damage", "Charge rate drop"] }
};
const MODELS = ["Model 3", "Model Y", "Model S", "Model X"];
const PRIORITIES = ["Critical", "High", "Medium", "Low"];
const PR_WEIGHTS = [0.10, 0.30, 0.38, 0.22];
const DAY = 86400000;
const WEEKS = 12;
const NOW = Date.now();
const WINDOW_START = NOW - WEEKS * 7 * DAY;

/* Component trend multipliers per week (index 0 = 11 weeks ago).
   Thermal climbs late (drives the headline), Battery eases off,
   Charging Port ticks up — so the commentary has something real to say. */
const TRENDS = {
  "Battery Pack":   [1.15, 1.12, 1.10, 1.05, 1.02, 1.00, 0.97, 0.95, 0.93, 0.92, 0.90, 0.90],
  "Drive Unit":     [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  "Thermal System": [0.72, 0.75, 0.78, 0.82, 0.86, 0.90, 0.95, 1.02, 1.10, 1.24, 1.48, 1.78],
  "Suspension":     [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  "Brakes":         [0.95, 0.97, 1, 1, 1.02, 1, 1, 1.03, 1.02, 1, 1, 1.02],
  "Infotainment":   [1.05, 1.03, 1, 1, 0.98, 1, 1.02, 1, 0.99, 1, 1.01, 1],
  "Charging Port":  [0.9, 0.92, 0.95, 0.97, 1, 1.02, 1.05, 1.08, 1.10, 1.13, 1.17, 1.22]
};
const BASE_RATE = { /* expected issues per week before trend + noise */
  "Battery Pack": 11, "Drive Unit": 8, "Thermal System": 9, "Suspension": 6,
  "Brakes": 6, "Infotainment": 8, "Charging Port": 5
};
/* One failure mode is the story: coolant pump failures in Model Y. */
const HOT_MODE = { component: "Thermal System", mode: "Coolant pump failure", model: "Model Y" };

function weightedPriority() {
  const r = rand(); let acc = 0;
  for (let i = 0; i < PRIORITIES.length; i++) { acc += PR_WEIGHTS[i]; if (r <= acc) return PRIORITIES[i]; }
  return "Low";
}

function generateIssues() {
  const issues = [];
  let n = 1000;
  const compNames = Object.keys(COMPONENTS);
  for (let week = 0; week < WEEKS; week++) {
    for (const comp of compNames) {
      const expected = BASE_RATE[comp] * TRENDS[comp][week];
      // Poisson-ish count via normal approximation
      const count = Math.max(0, Math.round(expected + (rand() + rand() + rand() - 1.5) * 2.4));
      for (let i = 0; i < count; i++) {
        const created = new Date(WINDOW_START + week * 7 * DAY + rand() * 7 * DAY);
        const hotP = { 9: 0.25, 10: 0.45, 11: 0.70 }[week] || 0;
        const isHot = comp === HOT_MODE.component && rand() < hotP;
        const mode = isHot ? HOT_MODE.mode : pick(COMPONENTS[comp].modes);
        const model = isHot && rand() < 0.75 ? HOT_MODE.model : pick(MODELS);
        const priority = weightedPriority();
        // Older issues are mostly resolved; recent ones mostly open.
        const ageDays = (NOW - created.getTime()) / DAY;
        const resolveP = ageDays > 45 ? 0.92 : ageDays > 21 ? 0.78 : ageDays > 7 ? 0.55 : 0.28;
        const resolved = rand() < resolveP;
        let status, resolutiondate = null, updated = created;
        if (resolved) {
          const days = Math.max(0.4, Math.round((2 + rand() * rand() * 38) * 10) / 10);
          const res = new Date(Math.min(created.getTime() + days * DAY, NOW - 3600000));
          resolutiondate = res.toISOString();
          updated = res;
          status = rand() < 0.72 ? "Closed" : "Resolved";
        } else {
          status = rand() < 0.55 ? "Open" : "In Progress";
          updated = new Date(created.getTime() + rand() * Math.max(1, NOW - created.getTime()) * 0.6);
        }
        n++;
        issues.push({
          id: String(10000 + n),
          key: "REL-" + n,
          self: "https://your-instance.atlassian.net/rest/api/3/issue/" + (10000 + n),
          fields: {
            summary: mode + " — " + model + " (" + comp + ")",
            issuetype: { name: rand() < 0.82 ? "Field Issue" : "Test Failure" },
            status: { name: status },
            priority: { name: priority },
            components: [{ name: comp }],
            labels: [mode.toLowerCase().replace(/[^a-z0-9]+/g, "-")],
            created: created.toISOString(),
            updated: updated.toISOString(),
            resolutiondate: resolutiondate,
            customfield_10042_vehicle_model: model,
            customfield_10043_mileage: randInt(800, 148000),
            customfield_10044_failure_mode: mode
          }
        });
      }
    }
  }
  return issues.sort((a, b) => new Date(a.fields.created) - new Date(b.fields.created));
}
const ALL_ISSUES = generateIssues();

/* ---------- Aggregation layer ---------- */
const state = { model: "ALL", component: "ALL", severity: "ALL", alertThreshold: 20 };

function filteredIssues() {
  return ALL_ISSUES.filter((it) => {
    const f = it.fields;
    if (state.model !== "ALL" && f.customfield_10042_vehicle_model !== state.model) return false;
    if (state.component !== "ALL" && f.components[0].name !== state.component) return false;
    if (state.severity !== "ALL" && f.priority.name !== state.severity) return false;
    return true;
  });
}
const isOpen = (it) => it.fields.status.name === "Open" || it.fields.status.name === "In Progress";
const weekIndex = (it) => Math.min(WEEKS - 1, Math.max(0, Math.floor((new Date(it.fields.created) - WINDOW_START) / (7 * DAY))));
const ageDays = (it) => (NOW - new Date(it.fields.created)) / DAY;

function groupCount(items, keyFn) {
  const m = new Map();
  for (const it of items) { const k = keyFn(it); m.set(k, (m.get(k) || 0) + 1); }
  return m;
}
function wow(items) {
  const cur = items.filter((it) => weekIndex(it) === WEEKS - 1).length;
  const prev = items.filter((it) => weekIndex(it) === WEEKS - 2).length;
  const pct = prev === 0 ? (cur > 0 ? 100 : 0) : ((cur - prev) / prev) * 100;
  return { cur, prev, pct };
}
function modeStats(items) {
  const byMode = groupCount(items, (it) => it.fields.customfield_10044_failure_mode);
  const cur = new Map(), prev = new Map();
  for (const it of items) {
    const m = it.fields.customfield_10044_failure_mode;
    if (weekIndex(it) === WEEKS - 1) cur.set(m, (cur.get(m) || 0) + 1);
    if (weekIndex(it) === WEEKS - 2) prev.set(m, (prev.get(m) || 0) + 1);
  }
  return [...byMode.entries()].map(([mode, total]) => {
    const c = cur.get(mode) || 0, p = prev.get(mode) || 0;
    const sample = items.find((it) => it.fields.customfield_10044_failure_mode === mode);
    return {
      mode, total, cur: c, prev: p,
      wowPct: p === 0 ? (c > 0 ? 100 : 0) : ((c - p) / p) * 100,
      component: sample.fields.components[0].name,
      topModel: (() => {
        const mm = groupCount(items.filter((i2) => i2.fields.customfield_10044_failure_mode === mode),
          (i2) => i2.fields.customfield_10042_vehicle_model);
        return [...mm.entries()].sort((a, b) => b[1] - a[1])[0][0];
      })()
    };
  }).sort((a, b) => b.total - a.total);
}
function computeAlerts(items) {
  return modeStats(items)
    .filter((s) => s.cur >= 4 && s.wowPct > state.alertThreshold)
    .sort((a, b) => b.cur - a.cur || b.wowPct - a.wowPct);
}

/* ---------- JQL rendering (mirrors what the filter state means) ---------- */
function currentJQL() {
  const parts = ["project = REL"];
  if (state.component !== "ALL") parts.push('component = "' + state.component + '"');
  if (state.model !== "ALL") parts.push('"Vehicle Model" = "' + state.model + '"');
  if (state.severity !== "ALL") parts.push("priority = " + state.severity);
  return parts.join(" AND ") + " ORDER BY created DESC";
}

/* ---------- SVG chart helpers ---------- */
const svgEl = (tag, attrs) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
};
function renderTrend(items) {
  const host = document.getElementById("trendChart");
  host.innerHTML = "";
  const comps = Object.keys(COMPONENTS);
  const perWeek = Array.from({ length: WEEKS }, () => ({}));
  let maxTotal = 1;
  items.forEach((it) => {
    const w = weekIndex(it), c = it.fields.components[0].name;
    perWeek[w][c] = (perWeek[w][c] || 0) + 1;
  });
  perWeek.forEach((w) => { const t = Object.values(w).reduce((a, b) => a + b, 0); if (t > maxTotal) maxTotal = t; });
  const W = 640, H = 260, L = 36, B = 26, T = 10;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Stacked bar chart of issues per week by component" });
  const bw = (W - L - 10) / WEEKS;
  for (let g = 0; g <= 4; g++) {
    const y = T + (H - T - B) * (1 - g / 4);
    svg.appendChild(svgEl("line", { x1: L, x2: W - 4, y1: y, y2: y, stroke: "#e3e9ef", "stroke-width": 1 }));
    const t = svgEl("text", { x: L - 6, y: y + 4, "text-anchor": "end", "font-size": 10, fill: "#5b6b77" });
    t.textContent = Math.round((maxTotal * g) / 4); svg.appendChild(t);
  }
  perWeek.forEach((w, wi) => {
    let yCursor = H - B;
    for (const c of comps) {
      const v = w[c] || 0; if (!v) continue;
      const h = (v / maxTotal) * (H - T - B);
      yCursor -= h;
      const r = svgEl("rect", { x: L + wi * bw + 3, y: yCursor, width: bw - 6, height: Math.max(h, 1), fill: COMPONENTS[c].color, rx: 1.5 });
      const title = svgEl("title", {}); title.textContent = `${c} — week ${wi + 1}: ${v} issues`;
      r.appendChild(title); svg.appendChild(r);
    }
    const t = svgEl("text", { x: L + wi * bw + bw / 2, y: H - 8, "text-anchor": "middle", "font-size": 10, fill: "#5b6b77" });
    t.textContent = "W" + (wi + 1); svg.appendChild(t);
  });
  host.appendChild(svg);
  document.getElementById("trendLegend").innerHTML =
    comps.map((c) => `<span><span class="sw" style="background:${COMPONENTS[c].color}"></span>${c}</span>`).join("");
}
function renderPareto(items) {
  const host = document.getElementById("paretoChart");
  host.innerHTML = "";
  const stats = modeStats(items).slice(0, 8);
  const total = items.length || 1;
  const max = stats.length ? stats[0].total : 1;
  const W = 640, rowH = 27, H = stats.length * rowH + 34, L = 168;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Pareto chart of failure modes" });
  let cum = 0;
  stats.forEach((s, i) => {
    cum += s.total;
    const y = 8 + i * rowH;
    const label = svgEl("text", { x: L - 8, y: y + 13, "text-anchor": "end", "font-size": 11.5, fill: "#17222b" });
    label.textContent = s.mode; svg.appendChild(label);
    svg.appendChild(svgEl("rect", { x: L, y: y, width: Math.max(2, (s.total / max) * (W - L - 86)), height: 17, fill: "#0b6bcb", rx: 2 }));
    const v = svgEl("text", { x: L + (s.total / max) * (W - L - 86) + 7, y: y + 13, "font-size": 11.5, fill: "#17222b" });
    v.textContent = `${s.total} (${Math.round((s.total / total) * 100)}%) · cum ${Math.round((cum / total) * 100)}%`;
    svg.appendChild(v);
  });
  host.appendChild(svg);
  const topCount = stats.reduce((a, s) => a + s.total, 0);
  document.getElementById("paretoNote").textContent = stats.length
    ? `Top ${stats.length} failure modes account for ${Math.round((topCount / total) * 100)}% of all filtered issues — the vital few to attack first.`
    : "No issues match the current filters.";
}
function renderStatusDonut(items) {
  const host = document.getElementById("statusChart");
  host.innerHTML = "";
  const counts = groupCount(items, (it) => it.fields.status.name);
  const order = [["Open", "#c62f3b"], ["In Progress", "#b97a0c"], ["Resolved", "#0b6bcb"], ["Closed", "#1c7c43"]];
  const total = items.length || 1;
  const R = 74, C = 2 * Math.PI * R;
  const svg = svgEl("svg", { viewBox: "0 0 340 190", role: "img", "aria-label": "Donut chart of issues by status" });
  let offset = 0;
  for (const [name, color] of order) {
    const v = counts.get(name) || 0; if (!v) continue;
    const frac = v / total;
    const circle = svgEl("circle", {
      cx: 95, cy: 95, r: R, fill: "none", stroke: color, "stroke-width": 24,
      "stroke-dasharray": `${frac * C - 2} ${C}`, "stroke-dashoffset": -offset * C,
      transform: "rotate(-90 95 95)"
    });
    const title = svgEl("title", {}); title.textContent = `${name}: ${v}`;
    circle.appendChild(title); svg.appendChild(circle);
    offset += frac;
  }
  const center = svgEl("text", { x: 95, y: 92, "text-anchor": "middle", "font-size": 20, "font-weight": 700, fill: "#17222b" });
  center.textContent = items.length; svg.appendChild(center);
  const sub = svgEl("text", { x: 95, y: 110, "text-anchor": "middle", "font-size": 10.5, fill: "#5b6b77" });
  sub.textContent = "issues"; svg.appendChild(sub);
  order.forEach(([name, color], i) => {
    const y = 48 + i * 34;
    svg.appendChild(svgEl("rect", { x: 205, y: y - 10, width: 12, height: 12, fill: color, rx: 2 }));
    const t = svgEl("text", { x: 224, y: y + 1, "font-size": 12, fill: "#17222b" });
    t.textContent = `${name} — ${counts.get(name) || 0} (${Math.round(((counts.get(name) || 0) / total) * 100)}%)`;
    svg.appendChild(t);
  });
  host.appendChild(svg);
}
function renderHist(items) {
  const host = document.getElementById("histChart");
  host.innerHTML = "";
  const buckets = [["0–3 d", 0, 3], ["4–7 d", 4, 7], ["8–14 d", 8, 14], ["15–30 d", 15, 30], ["31+ d", 31, 1e9]];
  const counts = buckets.map(() => 0);
  items.forEach((it) => {
    if (!it.fields.resolutiondate) return;
    const d = (new Date(it.fields.resolutiondate) - new Date(it.fields.created)) / DAY;
    buckets.forEach((b, i) => { if (d >= b[1] && d <= b[2]) counts[i]++; });
  });
  const max = Math.max(...counts, 1);
  const W = 640, H = 240, L = 34, B = 26, T = 12;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Histogram of resolution times" });
  const bw = (W - L - 12) / buckets.length;
  counts.forEach((v, i) => {
    const h = (v / max) * (H - T - B);
    svg.appendChild(svgEl("rect", { x: L + i * bw + 12, y: H - B - h, width: bw - 24, height: h, fill: "#0e7c86", rx: 2 }));
    const t = svgEl("text", { x: L + i * bw + bw / 2, y: H - B - h - 5, "text-anchor": "middle", "font-size": 11.5, fill: "#17222b" });
    t.textContent = v; svg.appendChild(t);
    const lab = svgEl("text", { x: L + i * bw + bw / 2, y: H - 8, "text-anchor": "middle", "font-size": 11, fill: "#5b6b77" });
    lab.textContent = buckets[i][0]; svg.appendChild(lab);
  });
  host.appendChild(svg);
}

/* ---------- KPIs, alerts, connection panel ---------- */
function renderAll() {
  const items = filteredIssues();
  const open = items.filter(isOpen);
  const critical = open.filter((it) => it.fields.priority.name === "Critical");
  const resolved = items.filter((it) => it.fields.resolutiondate);
  const mttr = resolved.length
    ? resolved.reduce((a, it) => a + (new Date(it.fields.resolutiondate) - new Date(it.fields.created)) / DAY, 0) / resolved.length
    : 0;
  const w = wow(items);
  document.getElementById("kpiOpen").textContent = open.length;
  document.getElementById("kpiOpenSub").textContent = `of ${items.length} issues in the filtered set`;
  document.getElementById("kpiCritical").textContent = critical.length;
  document.getElementById("kpiCriticalSub").textContent =
    critical.length ? `oldest open critical: ${Math.floor(Math.max(...critical.map(ageDays)))} days` : "no open criticals";
  document.getElementById("kpiMttr").textContent = resolved.length ? mttr.toFixed(1) + " d" : "–";
  document.getElementById("kpiWow").textContent = (w.pct >= 0 ? "+" : "") + Math.round(w.pct) + "%";
  document.getElementById("kpiWowSub").textContent = `${w.cur} new this week vs ${w.prev} last week`;
  document.getElementById("connTotal").textContent = ALL_ISSUES.length;
  document.getElementById("connFiltered").textContent = items.length;
  document.getElementById("jqlLine").textContent = currentJQL();
  renderTrend(items); renderPareto(items); renderStatusDonut(items); renderHist(items);
  const alerts = computeAlerts(items);
  const list = document.getElementById("alertList");
  list.innerHTML = alerts.length
    ? alerts.map((a) => `<li>⚠ <span class="a-mode">${a.mode}</span> (${a.component}) grew <strong>+${Math.round(a.wowPct)}%</strong> WoW — ${a.cur} issues this week vs ${a.prev} last week. Top model: ${a.topModel}.</li>`).join("")
    : `<li class="none">No failure mode is above the ${state.alertThreshold}% WoW growth threshold right now.</li>`;
}

/* ---------- Report generator ---------- */
let lastReportMarkdown = "";
function buildReport(items) {
  const today = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  const open = items.filter(isOpen);
  const critical = open.filter((it) => it.fields.priority.name === "Critical");
  const w = wow(items);
  const stats = modeStats(items);
  const topRisk = [...stats].filter((s) => s.cur >= 2).sort((a, b) => b.wowPct - a.wowPct)[0] || stats[0];
  const compTotals = [...groupCount(items, (it) => it.fields.components[0].name).entries()].sort((a, b) => b[1] - a[1]);
  const total = items.length || 1;
  let cum = 0; const paretoRows = stats.slice(0, 8).map((s) => { cum += s.total; return { ...s, cumPct: Math.round((cum / total) * 100) }; });
  const aging = critical.filter((it) => ageDays(it) > 14).sort((a, b) => ageDays(b) - ageDays(a)).slice(0, 8);
  const scope = [
    state.model !== "ALL" ? state.model : "all models",
    state.component !== "ALL" ? state.component : "all components",
    state.severity !== "ALL" ? state.severity + " severity" : "all severities"
  ].join(" · ");

  /* Auto-written trend commentary, generated from the numbers. */
  const risers = stats.filter((s) => s.cur >= 3 && s.wowPct > 10).sort((a, b) => b.wowPct - a.wowPct).slice(0, 2);
  const fallers = stats.filter((s) => s.prev >= 3 && s.wowPct < -10).sort((a, b) => a.wowPct - b.wowPct).slice(0, 1);
  const commentary = [];
  for (const r of risers) commentary.push(`${r.component} issues rose ${Math.round(r.wowPct)}% WoW, driven by ${r.mode.toLowerCase()} in ${r.topModel} (${r.cur} this week vs ${r.prev} last week).`);
  for (const f of fallers) commentary.push(`${f.component}'s ${f.mode.toLowerCase()} eased ${Math.abs(Math.round(f.wowPct))}% WoW (${f.cur} vs ${f.prev}), the clearest improvement in the fleet this week.`);
  if (!commentary.length) commentary.push("No failure mode moved more than 10% week-over-week; the fleet picture is stable.");

  const md = [
    `# Weekly Reliability Report — ${today}`,
    ``,
    `**Scope:** ${scope} · Source: JIRA project REL (simulated feed) · ${items.length} issues in scope`,
    ``,
    `## Executive summary`,
    `- **${items.length} total issues** in scope; **${open.length} open**, of which **${critical.length} are critical**.`,
    `- New issues this week: **${w.cur}** vs ${w.prev} last week (**${w.pct >= 0 ? "+" : ""}${Math.round(w.pct)}% WoW**).`,
    topRisk ? `- **Top risk:** ${topRisk.mode} (${topRisk.component}) — ${topRisk.cur} issues this week, ${topRisk.wowPct >= 0 ? "+" : ""}${Math.round(topRisk.wowPct)}% WoW, concentrated in ${topRisk.topModel}.` : `- **Top risk:** none identified.`,
    ``,
    `## Trend commentary`,
    ...commentary.map((c) => `- ${c}`),
    ``,
    `## Pareto — failure modes`,
    `| # | Failure mode | Component | Issues | Share | Cumulative | WoW |`,
    `|---|--------------|-----------|--------|-------|------------|-----|`,
    ...paretoRows.map((s, i) => `| ${i + 1} | ${s.mode} | ${s.component} | ${s.total} | ${Math.round((s.total / total) * 100)}% | ${s.cumPct}% | ${s.wowPct >= 0 ? "+" : ""}${Math.round(s.wowPct)}% |`),
    ``,
    `## Top 5 components by issue volume`,
    `| # | Component | Issues | Share |`,
    `|---|-----------|--------|-------|`,
    ...compTotals.slice(0, 5).map(([c, v], i) => `| ${i + 1} | ${c} | ${v} | ${Math.round((v / total) * 100)}% |`),
    ``,
    `## Aging open critical issues (> 14 days)`,
    aging.length
      ? `| Key | Summary | Model | Age (days) |\n|-----|---------|-------|------------|\n` +
        aging.map((it) => `| ${it.key} | ${it.fields.customfield_10044_failure_mode} | ${it.fields.customfield_10042_vehicle_model} | ${Math.floor(ageDays(it))} |`).join("\n")
      : `None — no open critical issue is older than 14 days.`,
    ``,
    `## Recommended actions`,
    topRisk ? `- Escalate **${topRisk.mode}** (${topRisk.component}, ${topRisk.topModel}) for root-cause review this week.` : `- Continue routine monitoring.`,
    aging.length ? `- Clear or formally re-triage the ${aging.length} aging critical issue(s) listed above.` : `- No aging-critical cleanup required.`,
    `- Re-run this report after the next JIRA sync to confirm the WoW trend holds.`,
    ``,
    `_Generated automatically by Reliability Reporter from the JIRA-shaped data layer. Simulated data — no live fleet information._`
  ].join("\n");

  const html = md
    .replace(/^# (.*)$/m, "<h3>$1</h3>")
    .replace(/^## (.*)$/gm, "<h3>$1</h3>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/^- (.*)$/gm, "<li>$1</li>")
    .replace(/((?:<li>.*<\/li>\n?)+)/g, "<ul>$1</ul>")
    .replace(/\|(.+)\|\n\|[-| ]+\|\n((?:\|.*\|\n?)+)/g, (m, head, rows) => {
      const th = head.split("|").map((c) => `<th>${c.trim()}</th>`).join("");
      const trs = rows.trim().split("\n").map((r) =>
        "<tr>" + r.split("|").slice(1, -1).map((c) => `<td>${c.trim()}</td>`).join("") + "</tr>").join("");
      return `<table><tr>${th}</tr>${trs}</table>`;
    })
    .replace(/^_([^_]+)_$/gm, "<p><em>$1</em></p>")
    .replace(/^(?!<[hutl]|<li|<tr|<td)(.+)$/gm, "<p>$1</p>");
  return { md, html };
}

document.getElementById("generateReportBtn").addEventListener("click", () => {
  const { md, html } = buildReport(filteredIssues());
  lastReportMarkdown = md;
  document.getElementById("reportBody").innerHTML = html;
  const panel = document.getElementById("reportPanel");
  panel.hidden = false;
  panel.scrollIntoView({ behavior: "smooth" });
});
document.getElementById("downloadReportBtn").addEventListener("click", () => {
  if (!lastReportMarkdown) return;
  const blob = new Blob([lastReportMarkdown], { type: "text/markdown" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "weekly-reliability-report.md";
  a.click();
  URL.revokeObjectURL(a.href);
});
document.getElementById("closeReportBtn").addEventListener("click", () => {
  document.getElementById("reportPanel").hidden = true;
});

/* ---------- Wiring ---------- */
const compSelect = document.getElementById("componentFilter");
Object.keys(COMPONENTS).forEach((c) => {
  const o = document.createElement("option"); o.textContent = c; compSelect.appendChild(o);
});
document.getElementById("modelFilter").addEventListener("change", (e) => { state.model = e.target.value; renderAll(); });
compSelect.addEventListener("change", (e) => { state.component = e.target.value; renderAll(); });
document.getElementById("severityFilter").addEventListener("change", (e) => { state.severity = e.target.value; renderAll(); });
document.getElementById("alertThreshold").addEventListener("input", (e) => {
  state.alertThreshold = Math.max(0, Number(e.target.value) || 0); renderAll();
});
renderAll();
