import { untracedFacts } from "../../../../../../supabase/functions/_shared/agent/reply_guards.ts";
const persona = JSON.parse(Deno.readTextFileSync(new URL("../../../persona.json", import.meta.url)));
const sources = [...persona.setup, "i need to lock in for recruiting, what should i actually be doing rn to land a swe internship for next summer"];
for (const t of [
  "Your degree: BS Computer Science and Finance, Lakeshore University, expected June 2029",
  "Your degree is a BS in Computer Science and Finance",
  "Lakeshore University, BS Computer Science and Finance, Expected June 2029",
  "Your BS Computer Science and Finance degree is expected June 2029",
  "Requires a degree in Computer Science (From the posting)",
  "Pursuing a bachelor's degree in computer science",
  "You are pursuing a degree in Computer Science and Finance",
]) console.log(JSON.stringify(untracedFacts(t, sources)), "<=", t);
