// architect amendment E.21 (2026-11-10): the one rule every "nothing left the machine" test applies to a search's open check.
// A search re-checks the postings it shows, each on its own posting page by id (Greenhouse, Lever and SmartRecruiters by their
// public APIs, Ashby by its posting page), and never reads a board listing. So a test's network double:
//   - passes a posting-page GET to take(): it is recorded on the turn that made it and refused like any other request
//     (the posting is then shown as "not re-checked");
//   - still counts every other off-machine request, a board listing included, as a fault.
// Each turn runs inside turn(): its posting-page reads must be at most N for the N postings it shows (numbered lines), plus
// the closed ones it says it left out (a closed posting's place goes to the next one, E.21 ruling 1), and never more than 10.
// A posting-page read outside any turn is a fault.
import { AsyncLocalStorage } from "node:async_hooks";

// Architect amendment (D-062): a Workday posting's own page by id is its CXS job endpoint (/wday/cxs/<tenant>/<site>/job/<path>,
// workday_posting.ts); a board listing (/wday/cxs/<tenant>/<site>/jobs) is still not a posting page.
export const POSTING_PAGE =
  /^https:\/\/(?:boards-api\.greenhouse\.io\/v1\/boards\/[^/]+\/jobs\/\d+|api\.lever\.co\/v0\/postings\/[^/]+\/[0-9a-f-]{8,}|api\.smartrecruiters\.com\/v1\/companies\/[^/]+\/postings\/\d+|jobs\.ashbyhq\.com\/[^/]+\/[0-9a-f-]{8,}|[a-z0-9-]+\.wd\d{1,3}\.myworkdayjobs\.com\/wday\/cxs\/[a-z0-9-]+\/[^/]+\/job\/[^?#]+)$/i;
export const SEARCH_READS_MAX = 10;
// Architect amendment (D-113, 2026-12-05): a board's live LIST may also be read (WO-134 re-checks every match live). It is
// taken like a posting page (recorded, then refused, so its rows show as unchecked) but counted apart from the 10-page cap:
// each board at most once per turn and at most 25 boards a turn. Ashby only by its public posting API; its HTML board and
// Workday's cxs listing are still not taken.
export const BOARD_LIST = /^https:\/\/(?:boards-api\.greenhouse\.io\/v1\/boards\/[^/]+\/jobs|api\.lever\.co\/v0\/postings\/[^/]+|api\.ashbyhq\.com\/posting-api\/job-board\/[^/]+)\/?$/i;
export const BOARD_LISTS_MAX = 25;
export const shownIn = (reply: string) => reply.split("\n").filter((l) => /^\s*\d+\. /.test(l)).length;
export const closedSaidIn = (reply: string) => Number(/(\d+) (?:matching )?roles? (?:was|were) (?:left out: closed when checked|found, but)/.exec(reply)?.[1] ?? 0);

export function postingChecks() {
  const als = new AsyncLocalStorage<string[]>();
  const listStore = new AsyncLocalStorage<Set<string>>(); // Architect amendment (D-113): boards listed this turn
  const faults: string[] = [];
  let total = 0;
  return {
    faults,
    get total() { return total; },
    // In the fetch double, before the request is refused or counted: true when it is a posting-page GET (recorded here).
    take(method: string, url: string): boolean {
      const u = new URL(url), at = `${u.origin}${u.pathname}`;
      if (method.toUpperCase() !== "GET") return false;
      if (BOARD_LIST.test(at)) { // Architect amendment (D-113): board lists counted apart (see BOARD_LIST)
        const lists = listStore.getStore();
        if (!lists) { faults.push(`board list read outside a turn: ${u.href}`); return true; }
        const key = at.replace(/\/$/, "");
        if (lists.has(key)) faults.push(`board list read twice in one turn: ${key}`);
        lists.add(key);
        if (lists.size > BOARD_LISTS_MAX) faults.push(`board lists: ${lists.size} boards in one turn, at most ${BOARD_LISTS_MAX}`);
        return true;
      }
      if (!POSTING_PAGE.test(at)) return false;
      total++;
      const reads = als.getStore();
      if (reads) reads.push(u.href); else faults.push(`posting page read outside a turn: ${u.href}`);
      return true;
    },
    // One turn: run it, then hold its posting-page reads to the postings its reply shows (reply() is read after run()).
    async turn<T>(label: string, run: () => Promise<T>, reply: (r: T) => string): Promise<T> {
      const reads: string[] = [];
      const r = await listStore.run(new Set<string>(), () => als.run(reads, run));
      if (reads.length) {
        const text = reply(r), cap = Math.min(shownIn(text) + closedSaidIn(text), SEARCH_READS_MAX);
        if (reads.length > cap) faults.push(`${label.slice(0, 80)}: ${reads.length} posting pages read for ${shownIn(text)} shown (cap ${cap})`);
      }
      return r;
    },
  };
}
