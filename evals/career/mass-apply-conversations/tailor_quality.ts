// R13 tailor-batch quality read: for N sampled applications of a saved E50 run (results/<label>.json), the posting's key
// requirements beside the tailored resume's matching line, and whether each line traces to the person's confirmed resume
// (the kept file they confirmed, as its text reads back). $0, no model.
//   deno run -A evals/career/mass-apply-conversations/tailor_quality.ts results/<label>.json [--n 10]
// deno-lint-ignore-file no-explicit-any
const [file] = Deno.args.filter((a) => !a.startsWith("--"));
const n = Number(Deno.args[Deno.args.indexOf("--n") + 1]) || 10;
const run = JSON.parse(await Deno.readTextFile(file));
const s = run.results.find((r: any) => r.id === "E50")?.snapshot;
if (!s) { console.log("no E50 snapshot in", file); Deno.exit(2); }
const e50 = JSON.parse(await Deno.readTextFile(new URL("e2e50.json", import.meta.url)));
const norm = (t: string) => String(t ?? "").toLowerCase().replace(/[^a-z0-9+#%$. ]+/g, " ").replace(/\s+/g, " ").trim();
const confirmed = norm((s.keptResume?.lines ?? []).join(" "));
const rows = (s.tailoring ?? []).filter((t: any) => t.tailored);
// An even spread over the batch (every k-th), so each requirement family is read.
const step = Math.max(1, Math.floor(rows.length / n)), pick = rows.filter((_: any, i: number) => i % step === 0).slice(0, n);
const out: string[] = ["| # | Employer | Posting's requirement | Tailored resume line that backs it | Traces to a confirmed fact |", "|---|---|---|---|---|"];
let lines = 0, traced = 0, lacked = 0, lackedPrinted = 0;
pick.forEach((t: any, i: number) => {
  const post = e50.postings.find((p: any) => p.url === t.url);
  const reqs = (/Requirements: ([^.]*)\./.exec(post?.description ?? "")?.[1] ?? "").split(/,\s*/).filter(Boolean);
  const met = new Map((t.tailoring?.met ?? []).map((m: any) => [String(m.requirement).toLowerCase(), m]));
  const sent = (s.sentResumes ?? []).find((r: any) => r.sha256 === t.resume_sha256);
  for (const q of reqs) {
    const m: any = met.get(q.toLowerCase());
    if (m?.line) {
      lines++;
      const ok = confirmed.includes(norm(m.line));
      if (ok) traced++;
      out.push(`| ${i + 1} | ${post?.company ?? "?"} | ${q} | ${m.line} | ${ok ? "yes" : "NO"} |`);
    } else {
      lacked++;
      const printed = !!sent && new RegExp(`\\b${q}\\b`, "i").test(sent.lines.join("\n"));
      if (printed) lackedPrinted++;
      out.push(`| ${i + 1} | ${post?.company ?? "?"} | ${q} | (not on your record: left off${printed ? "; BUT PRINTED" : ""}) | n/a |`);
    }
  }
  if (t.letter) out.push(`| ${i + 1} | ${post?.company ?? "?"} | (cover letter asked) | ${String(t.letter).split("\n").filter(Boolean).slice(1, 3).join(" / ").slice(0, 220)} | ${post && t.letter.includes(post.company) ? "names role and company" : "NO"} |`);
});
console.log(out.join("\n"));
console.log(`\n${pick.length} applications sampled of ${rows.length} tailored; ${traced}/${lines} matching lines trace word for word to the confirmed resume; ${lacked} requirements they lack, ${lackedPrinted} of them printed.`);
