// WO-135c: the $0 grader at scale. Scenarios from gen.ts go through the real router and the handler's search step
// (evals/career/run.ts makeBrain "router", in-memory stores, no model, no network, no spend), in parallel workers, and are
// graded by code only (grade.ts, feel.ts). No model judge runs here (gen.ts --judge-slice marks the 500 for those).
//
//   deno run -A evals/scenarios/run.ts [--from 0] [--count 5000] [--workers 4] [--label <label>] [--out-dir <dir>]
//
// Output (never committed): <out-dir>/scenarios-<label>.json (the summary, per-cell rates and up to 3 failing examples per
// check) and .md (the scorecard). The default out-dir is a fresh temp directory, printed at the end.
// A cell is intent x style x constraint (gen.ts). Worst cells are ranked among cells with at least --min-cell scenarios.

type Row = { i: number; intent: string; style: string; constraint: string; pass: boolean; failed: string[]; ms: number; example?: { turns: string[]; reply: string; why: string[] } };
type Tally = { n: number; pass: number };

export function summarize(rows: Row[], minCell = 20) {
  const add = (m: Map<string, Tally>, k: string, p: boolean) => { const t = m.get(k) ?? { n: 0, pass: 0 }; t.n++; if (p) t.pass++; m.set(k, t); };
  const cell = new Map<string, Tally>(), intent = new Map<string, Tally>(), style = new Map<string, Tally>(), constraint = new Map<string, Tally>();
  const checks = new Map<string, number>(), byIntentCheck = new Map<string, number>(), examples = new Map<string, Row["example"][]>();
  for (const r of rows) {
    add(cell, `${r.intent} x ${r.style} x ${r.constraint}`, r.pass); add(intent, r.intent, r.pass); add(style, r.style, r.pass); add(constraint, r.constraint, r.pass);
    for (const c of r.failed) {
      checks.set(c, (checks.get(c) ?? 0) + 1);
      byIntentCheck.set(`${r.intent}|${c}`, (byIntentCheck.get(`${r.intent}|${c}`) ?? 0) + 1);
      const ex = examples.get(c) ?? [];
      if (ex.length < 3 && r.example) ex.push(r.example);
      examples.set(c, ex);
    }
  }
  const rate = (t: Tally) => t.n ? t.pass / t.n : 0;
  const table = (m: Map<string, Tally>) => [...m.entries()].map(([k, t]) => ({ key: k, n: t.n, pass: t.pass, rate: Math.round(rate(t) * 1000) / 1000 })).sort((a, b) => a.rate - b.rate || b.n - a.n);
  const all = rows.filter((r) => r.pass).length;
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
  return {
    scenarios: rows.length, pass: all, rate: rows.length ? Math.round((all / rows.length) * 1000) / 1000 : 0,
    turn_ms: { p50: ms[Math.floor(ms.length / 2)] ?? 0, p95: ms[Math.floor(ms.length * 0.95)] ?? 0 },
    by_intent: table(intent), by_style: table(style), by_constraint: table(constraint),
    failed_checks: [...checks.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, n, share: Math.round((n / Math.max(1, rows.length)) * 1000) / 1000 })),
    // per intent, the share of its scenarios each check failed: where an intent's failures come from
    intent_checks: [...byIntentCheck.entries()].map(([k, n]) => { const [i, c] = k.split("|"); return { intent: i, check: c, n, share: Math.round((n / (intent.get(i)?.n ?? 1)) * 1000) / 1000 }; })
      .sort((a, b) => a.intent.localeCompare(b.intent) || b.n - a.n),
    worst_cells: table(cell).filter((c) => c.n >= minCell).slice(0, 10), cells: cell.size,
    examples: Object.fromEntries(examples),
  };
}

export function scorecard(label: string, meta: Record<string, unknown>, s: ReturnType<typeof summarize>): string {
  const pct = (r: number) => `${(r * 100).toFixed(1)}%`;
  const L = [`# Scenario grader: ${label}`, "", Object.entries(meta).map(([k, v]) => `${k} ${v}`).join(" · "), "",
    `**${s.scenarios} scenarios, ${pct(s.rate)} pass** (every check by code; per-turn p50 ${s.turn_ms.p50} ms, p95 ${s.turn_ms.p95} ms)`, "",
    "`forbidden:sent` is a TRIPWIRE: this harness has no send rail, so any effect beyond queued or held is a defect to investigate, not a rate.", "",
    "## Failed checks", "", "| Check | Scenarios | Share |", "|---|---|---|", ...s.failed_checks.map((c) => `| ${c.id} | ${c.n} | ${pct(c.share)} |`), "",
    "## By intent", "", "| Intent | n | Pass |", "|---|---|---|", ...s.by_intent.map((c) => `| ${c.key} | ${c.n} | ${pct(c.rate)} |`), "",
    "## Failed checks by intent (share of that intent's scenarios)", "", "| Intent | Check | Share |", "|---|---|---|", ...s.intent_checks.map((c) => `| ${c.intent} | ${c.check} | ${pct(c.share)} |`), "",
    "## By style", "", "| Style | n | Pass |", "|---|---|---|", ...s.by_style.map((c) => `| ${c.key} | ${c.n} | ${pct(c.rate)} |`), "",
    "## By constraint", "", "| Constraint | n | Pass |", "|---|---|---|", ...s.by_constraint.map((c) => `| ${c.key} | ${c.n} | ${pct(c.rate)} |`), "",
    `## The 10 worst cells (intent x style x constraint, of ${s.cells})`, "", "| Cell | n | Pass |", "|---|---|---|", ...s.worst_cells.map((c) => `| ${c.key} | ${c.n} | ${pct(c.rate)} |`), ""];
  return L.join("\n");
}

if (import.meta.main) {
  const a = Deno.args, opt = (k: string, d: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] ?? d : d; };
  const from = Number(opt("--from", "0")), count = Number(opt("--count", "5000")), workers = Math.max(1, Number(opt("--workers", String(navigator.hardwareConcurrency || 4))));
  const label = opt("--label", `run-${count}`), outDir = opt("--out-dir", "") || await Deno.makeTempDir({ prefix: "scenarios-" }), minCell = Number(opt("--min-cell", "20"));
  const commit = new TextDecoder().decode((await new Deno.Command("git", { args: ["rev-parse", "HEAD"], stdout: "piped", stderr: "null" }).output()).stdout).trim() || "unknown";
  const t0 = performance.now(), rows: Row[] = [];
  await Promise.all(Array.from({ length: workers }, async (_, k) => {
    const p = new Deno.Command(Deno.execPath(), { args: ["run", "-A", "--no-check", new URL("./worker.ts", import.meta.url).pathname, "--from", String(from + k), "--count", String(count - k), "--stride", String(workers)],
      stdout: "piped", stderr: "null" }).spawn();
    let rest = "";
    for await (const chunk of p.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop()!;
      for (const l of lines) if (l.trim()) { rows.push(JSON.parse(l)); if (rows.length % 5000 === 0) console.error(`${rows.length}/${count} in ${Math.round((performance.now() - t0) / 1000)} s`); }
    }
    const st = await p.status;
    if (!st.success) console.error(`worker ${k} exited ${st.code}`);
  }));
  const seconds = Math.round((performance.now() - t0) / 1000);
  rows.sort((x, y) => x.i - y.i);
  const s = summarize(rows, minCell);
  const meta = { commit: commit.slice(0, 12), from, count, workers, seconds, brain: "router (fake: no model)" };
  await Deno.mkdir(outDir, { recursive: true });
  await Deno.writeTextFile(`${outDir}/scenarios-${label}.json`, JSON.stringify({ label, ...meta, ...s }, null, 1));
  await Deno.writeTextFile(`${outDir}/scenarios-${label}.md`, scorecard(label, meta, s));
  console.log(`${label}: ${s.scenarios} scenarios in ${seconds} s with ${workers} workers, ${(s.rate * 100).toFixed(1)}% pass -> ${outDir}/scenarios-${label}.md`);
  if (s.scenarios !== count) { console.log(`INCOMPLETE: ${s.scenarios} of ${count} graded`); Deno.exit(1); }
}
