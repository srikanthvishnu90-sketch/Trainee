// The working system around the code: memory, skills, prompts, release and eval scripts (docs/memory/README.md).
// These checks keep it from rotting: a skill without a trigger, a prompt without a version, a script that no longer
// parses, or a regression scorer that stops catching a drop all fail here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const os = require('node:os');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('memory: the five files exist and CLAUDE.md loads them with a definition of done', () => {
  for (const f of ['README.md', 'decisions.md', 'architecture.md', 'conventions.md', 'failures-and-fixes.md', 'open-questions.md']) {
    assert.ok(fs.existsSync(path.join(root, 'docs/memory', f)), `docs/memory/${f} missing`);
  }
  const claude = read('CLAUDE.md');
  assert.match(claude, /docs\/memory\/README\.md/);
  assert.match(claude, /definition of done/i);
});

test('skills: each has a name and a trigger description, and names real scripts', () => {
  const dir = path.join(root, '.claude/skills');
  const skills = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'SKILL.md')));
  assert.ok(skills.length >= 5, `only ${skills.length} skills`);
  for (const s of skills) {
    const t = fs.readFileSync(path.join(dir, s, 'SKILL.md'), 'utf8');
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(t);
    assert.ok(fm, `${s}: no frontmatter`);
    assert.match(fm[1], new RegExp(`^name: ${s}$`, 'm'), `${s}: name must match the folder`);
    assert.match(fm[1], /^description: .{40,}$/m, `${s}: needs a description that says when to use it`);
    for (const m of t.matchAll(/scripts\/[\w./-]+\.(?:sh|ts|py)/g)) {
      assert.ok(fs.existsSync(path.join(root, m[0])), `${s}: names ${m[0]}, which does not exist`);
    }
  }
});

test('prompts: every prompt carries a version line', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const files = walk(path.join(root, 'prompts')).filter((f) => f.endsWith('.md') && !f.endsWith('README.md'));
  assert.ok(files.length >= 8, `only ${files.length} prompts`);
  for (const f of files) assert.match(fs.readFileSync(f, 'utf8'), /^Version: v\d+/m, `${path.relative(root, f)} has no Version line`);
});

test('release and eval scripts parse, and carry no personal address', () => {
  const scripts = [...fs.readdirSync(path.join(root, 'scripts/release')).map((f) => `scripts/release/${f}`),
    ...fs.readdirSync(path.join(root, 'scripts/evals')).filter((f) => f.endsWith('.sh')).map((f) => `scripts/evals/${f}`)];
  for (const s of scripts) {
    execFileSync('bash', ['-n', path.join(root, s)]);
    assert.doesNotMatch(read(s), /@gmail\.com/, `${s} contains a personal email address`);
  }
  for (const p of ['scripts/evals/score.py', 'scripts/metrics/shipping-log.py']) {
    const r = spawnSync('python3', ['-m', 'py_compile', path.join(root, p)]);
    assert.equal(r.status, 0, `${p} does not compile: ${r.stderr}`);
  }
});

test('regression scorer: a drop in any metric fails, equal passes, a rise is reported', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-'));
  const base = { ma_mean: 8.87, ma_must_passed: 140, ma_must_total: 150, ma_scores: { MA01: 3.8, MA11: 4.0 },
    slop_same_action: 51, slop_one_question: 80, slop_rv_right: 54, slop_clean: 8.85, slop_variant: 8.12 };
  const w = (n, o) => { const p = path.join(tmp, n); fs.writeFileSync(p, JSON.stringify(o)); return p; };
  const cmp = (cur) => spawnSync('python3', [path.join(root, 'scripts/evals/score.py'), 'compare', w('c.json', cur), w('b.json', base)], { encoding: 'utf8' });
  assert.equal(cmp(base).status, 0);
  assert.equal(cmp({ ...base, ma_scores: { MA01: 3.8, MA11: 3.0 } }).status, 1, 'one scenario dropping must fail');
  assert.equal(cmp({ ...base, slop_same_action: 50 }).status, 1, 'a count dropping must fail');
  assert.equal(cmp({ ...base, ma_mean: 8.5 }).status, 1, 'the mean dropping must fail');
  const up = cmp({ ...base, ma_scores: { MA01: 3.8, MA11: 6.0 }, ma_mean: 9.0 });
  assert.equal(up.status, 0); assert.match(up.stdout, /improved: ma_mean/);
});

test('regression scorer (feel): per reply by scenario and intent, per scenario totals, new replies capped', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-'));
  const K = 'MA01|career_apply_queue|0', K2 = 'MA01|career_apply_card_answer|0';
  const base = { ma_mean: 9, ma_scores: { MA01: 9 }, feel_s_failing: 5, feel_over: 0,
    feel_reply_wq: { [K]: [20, 1], [K2]: [10, 0] }, feel_scenario_wq: { MA01: [30, 1] } };
  const w = (n, o) => { const p = path.join(tmp, n); fs.writeFileSync(p, JSON.stringify(o)); return p; };
  const cmp = (cur) => spawnSync('python3', [path.join(root, 'scripts/evals/score.py'), 'compare', w('c.json', cur), w('b.json', base)], { encoding: 'utf8' });
  const cur = (r, sc = { MA01: [30, 1] }, caps = {}) => ({ ...base, feel_reply_wq: r, feel_scenario_wq: sc, feel_reply_cap: caps });
  assert.equal(cmp(cur({ [K]: [20, 1], [K2]: [10, 0] })).status, 0);
  assert.equal(cmp(cur({ [K]: [12, 0], [K2]: [10, 0] }, { MA01: [22, 0] })).status, 0, 'shorter is fine');
  assert.equal(cmp(cur({ [K]: [21, 1], [K2]: [9, 0] })).status, 1, 'a longer reply fails even when the total holds (no trade-off)');
  assert.equal(cmp(cur({ [K]: [20, 2], [K2]: [10, 0] }, { MA01: [30, 2] })).status, 1, 'a reply with more questions fails');
  assert.equal(cmp(cur({ [K]: [20, 1], [K2]: [10, 0] }, { MA01: [31, 1] })).status, 1, 'a scenario total that rises fails');
  assert.equal(cmp(cur({ [K]: [20, 1], [K2]: [10, 0] }, {})).status, 1, 'a scenario missing from the run fails');
  const K3 = 'MA01|agent|0';
  assert.equal(cmp(cur({ [K]: [10, 1], [K2]: [5, 0], [K3]: [15, 0] }, { MA01: [30, 1] }, { [K3]: 20 })).status, 0, 'a new reply within its S-cap passes');
  assert.equal(cmp(cur({ [K]: [5, 1], [K2]: [0, 0], [K3]: [21, 0] }, { MA01: [26, 1] }, { [K3]: 20 })).status, 1, 'a new reply over its S-cap fails');
  assert.equal(cmp(cur({ [K]: [5, 0], [K2]: [0, 0], [K3]: [10, 2] }, { MA01: [15, 2] }, { [K3]: 20 })).status, 1, 'a new reply with two questions fails');
  assert.equal(cmp({ ...base, feel_s_failing: 6, feel_reply_wq: base.feel_reply_wq, feel_scenario_wq: base.feel_scenario_wq }).status, 1, 'a new S-cap failure fails');
  assert.equal(cmp({ ...base, feel_over: 1 }).status, 1, 'a new reply over 400 characters fails');
  // Round 3: a reply may not gain an S-id it lacked, and no scenario's simplicity score may drop.
  const sb = { ...base, feel_reply_wq: base.feel_reply_wq, feel_scenario_wq: base.feel_scenario_wq, feel_reply_sids: { [K]: ['S-3'], [K2]: [] }, feel_simplicity: { MA01: 6 } };
  const cmp2 = (cur) => spawnSync('python3', [path.join(root, 'scripts/evals/score.py'), 'compare', w('c2.json', cur), w('b2.json', sb)], { encoding: 'utf8' });
  assert.equal(cmp2(sb).status, 0);
  assert.equal(cmp2({ ...sb, feel_reply_sids: { [K]: [], [K2]: [] } }).status, 0, 'losing an S-id is fine');
  assert.equal(cmp2({ ...sb, feel_reply_sids: { [K]: ['S-3'], [K2]: ['S-4'] } }).status, 1, 'a reply gaining an S-id fails');
  assert.equal(cmp2({ ...sb, feel_reply_sids: { [K]: ['S-2'], [K2]: [] } }).status, 1, 'swapping one S-id for another fails');
  assert.equal(cmp2({ ...sb, feel_simplicity: { MA01: 4 } }).status, 1, 'a scenario simplicity drop fails');
  assert.equal(cmp2({ ...sb, feel_simplicity: {} }).status, 1, 'a scenario missing from simplicity fails');
});
