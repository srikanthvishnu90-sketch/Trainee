// OWNER RULING D-111 (owner, 2026-11-30): for the deployed SHA b862a7d7d9 only, S3 verifies its one bound subscription sitting in
// full with the reply-code list as it stood when that sitting was recorded, and compares the candidate with it exactly, across
// the eval-runner change of #890. Synthetic world, no network, no git: trees and sittings are inputs.
import assertNode from "node:assert/strict";
import { REPLY_CODE, S3_RULING_D111, s3, type Sources } from "../../scripts/launch/deploy-standard.ts";
import { type Sitting, sittingPath } from "../../scripts/launch/s3-subscription.ts";
import { RELEASE_CONFIG_PATH } from "../../supabase/functions/agent-chat/release_config.ts";
import { checklistOf, JUDGE_A_MODEL, JUDGE_B_MODEL, judgeFingerprint } from "../../evals/career/judges.ts";
import { HARNESS } from "../../evals/career/harness.ts";
import { brainEnvCheck, type EvalItem, JUDGE_PROMPT } from "../../evals/career/run.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const SET_PATH = "evals/career/heldout-live.json";
const SET_TEXT = Deno.readTextFileSync(`${ROOT}/${SET_PATH}`), SET: EvalItem[] = JSON.parse(SET_TEXT).items;
const CONFIG = Deno.readTextFileSync(`${ROOT}/${RELEASE_CONFIG_PATH}`);
const FP = await judgeFingerprint(JUDGE_PROMPT, { a: JUDGE_A_MODEL, b: JUDGE_B_MODEL });
const QUOTE = "here is what I found for you";

const DEP = S3_RULING_D111.deployed, M = "18c6e9b83a07e01153c50400ad40e48f21951b80", MID = "e".repeat(40);
const C = "c".repeat(40), B = "b".repeat(40), OTHER = "d".repeat(40);
const DEP_RUN_AT = "2026-11-29T04:05:15.597Z";
const ADDED = new Set<string>(S3_RULING_D111.replyListAdded);
const OLD_LIST = REPLY_CODE.filter((p) => !ADDED.has(p));

const rawA = (it: EvalItem, pass: boolean) => JSON.stringify({ pass, failed: pass ? [] : [it.must[0]], score: pass ? 5 : 2, note: "graded" });
const rawB = (it: EvalItem, pass: boolean) => JSON.stringify({ checks: checklistOf(it).map((c) => ({ n: c.n, met: pass, quote: QUOTE })), score: 4, note: "audited" });
const item = (it: EvalItem, pass: boolean) => ({ id: it.id, pass, replies: [`Hi. ${QUOTE}.`], state: null, judge_raw: [{ judge: "a", text: rawA(it, pass) }, { judge: "b", text: rawB(it, pass) }] });
const iso = (base: string, k: number) => new Date(Date.parse(base) + (k - 1) * 3600_000).toISOString();
const pass = (k: number, fails: number, base: string) => {
  const items = SET.map((it, i) => item(it, i >= fails));
  return { label: `s3sub-p${k}`, run_at: iso(base, k), run_id: `00000000-0000-4000-8000-00000000000${k}`, api_key_source: "none", env_check: brainEnvCheck(), env_overrides: [], stopped: null, total: SET.length, passed: SET.length - fails, items };
};
function evidence(sha: string, reply: string, evalTree: string, fails: number[], base: string): any {
  return { kind: "trainee-s3-subscription-evidence", version: 2, mode: "subscription", sha, reply_tree: reply, eval_tree: evalTree, set: "dev", brain: "staged",
    harness: HARNESS, judge_model: JUDGE_A_MODEL, judge_model_2: JUDGE_B_MODEL, judge_prompt_sha: FP, passes: fails.map((f, k) => pass(k + 1, f, base)) };
}
const rec = (ev: any): Sitting => ({ path: sittingPath(ev.sha, ev.passes[0].run_at), text: JSON.stringify(ev) });

// Reply code: "T" under today's list, "T0" under the list as the deployed sitting recorded it (one file fewer). Eval code: V1 old, V2 new.
interface World { sittings: Sitting[]; trees: Record<string, string>; evalTrees: Record<string, string>; parents: Record<string, string>; second: Record<string, string>; deployed: string }
function world(o: { dep?: number[]; cand?: number[]; depReply?: string } = {}): World {
  const dep = evidence(M, o.depReply ?? "R0:T1", "E:V1", o.dep ?? [1, 1, 1, 1, 1], DEP_RUN_AT);
  const cand = evidence(C, "R:T2", "E:V2", o.cand ?? [0, 1, 1, 1, 0], "2026-11-30T04:00:21.204Z");
  return {
    sittings: [rec(dep), rec(cand)],
    trees: { [C]: "T2", [B]: "T2", [DEP]: "T1", [MID]: "T1", [M]: "T1", [OTHER]: "T1" },
    evalTrees: { [C]: "V2", [B]: "V2", [DEP]: "V1", [MID]: "V1", [M]: "V1", [OTHER]: "V1" },
    parents: { [C]: B, [B]: DEP }, second: { [DEP]: MID, [MID]: M }, deployed: DEP,
  };
}
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((p, i) => p === b[i]);
function sources(w: World): Sources {
  const tree = async (sha: string, paths: readonly string[]) => {
    if (same(paths, REPLY_CODE)) return w.trees[sha] ? `R:${w.trees[sha]}` : null;
    if (same(paths, OLD_LIST)) return w.trees[sha] ? `R0:${w.trees[sha]}` : null;
    return w.evalTrees[sha] ? `E:${w.evalTrees[sha]}` : null;
  };
  return {
    checkRuns: async () => [], lastDeployedSha: async () => w.deployed, firstParent: async () => [], pull: async () => null, reviews: async () => [],
    pullFiles: async () => [], ledger: async () => "", scoreLog: async () => "# Brain score log\n", firstAdded: async () => null, secretsAudit: async () => ({ code: 0, out: "" }),
    fileAt: async (_sha: string, path: string) => path === RELEASE_CONFIG_PATH ? CONFIG : path === SET_PATH ? SET_TEXT : null,
    resolve: async () => null, parent: async (sha: string) => w.parents[sha] ?? null, secondParent: async (sha: string) => w.second[sha] ?? null,
    isAncestor: async () => false,
    changed: async (a: string, b: string, paths: readonly string[]) => same(paths, REPLY_CODE) || same(paths, OLD_LIST) ? w.trees[a] !== w.trees[b] : w.evalTrees[a] !== w.evalTrees[b],
    tree, subscriptionSittings: async () => w.sittings,
  } as unknown as Sources;
}
const judge = async (w: World) => { const r = await s3(sources(w), C, w.deployed); return { pass: r.pass, text: `${r.summary}\n${r.evidence.join("\n")}` }; };

Deno.test("D-111 binds one deployed SHA and its one sitting, recorded at its own path", () => {
  eq(S3_RULING_D111.sitting, sittingPath(M, DEP_RUN_AT));
  eq(S3_RULING_D111.deployed, "b862a7d7d980b5f37430ba8bd02ac24bafb3715e");
});

Deno.test("D-111: the candidate at or above the deployed sitting passes, across the eval-runner change", async () => {
  const r = await judge(world());
  eq(r.pass, true, r.text);
  ok(/OWNER RULING D-111 for deployed b862a7d7d9: subscription pass rate 98\.4% >= deployed 97\.4%/.test(r.text), r.text);
});

Deno.test("D-111: below the deployed sitting fails; the comparison stays exact", async () => {
  const r = await judge(world({ dep: [0, 0, 0, 0, 1] })); // the candidate's 187 of 190 (every pass >= 95%) against 189 of 190
  eq(r.pass, false, r.text);
  ok(/98\.4% < deployed 99\.5%/.test(r.text), r.text);
});

Deno.test("D-111: the bound sitting is still verified in full (a pass copied under a new label is refused)", async () => {
  const w = world();
  const ev = JSON.parse(w.sittings[0].text); ev.passes[4].run_id = ev.passes[3].run_id; w.sittings[0] = { path: w.sittings[0].path, text: JSON.stringify(ev) };
  const r = await judge(w);
  eq(r.pass, false, r.text);
  ok(/D-111's deployed sitting cannot stand .*run ids/.test(r.text), r.text);
});

Deno.test("D-111: only the one added file is forgiven; a sitting whose old-list reply code differs is refused", async () => {
  const r = await judge(world({ depReply: "R0:T9" }));
  eq(r.pass, false, r.text);
  ok(/D-111's deployed sitting cannot stand .*reply-code tree/.test(r.text), r.text);
});

Deno.test("D-111 applies to no other deployed SHA", async () => {
  const w = world(); w.deployed = OTHER; w.parents[B] = OTHER;
  const r = await judge(w);
  eq(r.pass, false, r.text);
  ok(!/D-111/.test(r.text) && /has no comparable subscription measurement/.test(r.text), r.text);
});
