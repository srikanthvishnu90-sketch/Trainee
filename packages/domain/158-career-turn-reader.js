/* 158-career-turn-reader.js — the turn reader (SLOP-B1, internal slop battery 2026-11-30).

   Why. Messy text reached every reader raw: the router's slot parse and the search reader (posting_constraints.ts) took
   what was left after removing the parameters they know as the role, so filler, texting shorthand, homophones and the
   other asks of a compound message became role words ("analyst jobbs either", "u watch four data analyst", "analysts
   follow email northline basically honestly learn next"). Compound messages were not seen as compound unless they used
   the few markers ask_language.ts knows. Fragments sent as bursts ("i need a" / "cover letter for" / "northline health")
   each got a full reply of their own.

   What. One pure reader, shared by the router (its routing copy) and the TypeScript turn (search reader, staged route,
   brain notes, handler):
     clean(text)      the routing copy: emoji, filler and dictation tails dropped; texting shorthand, homophones, common
                      dictation mishears and one-slip typos of job words spelled out. It only maps words of the message to
                      words it meant; it never adds a fact or a content word. Records keep the person's own words.
     titleOf(words)   the role, as a plausible job title, from the words a reader has left: the runs that hold a title word.
                      Leftover chat words are never a role; nothing plausible is "" (the caller asks instead of searching).
     asks(text)       the ordered asks of one message, each { kind, text } (search, watch, draft, remind, apply, prep,
                      question). Constraint pieces ("remote", "pay over 80k") join the ask they belong to.
     fragment(text)   a message that is only the start of one (it ends on an article, a preposition, a possessive, a
                      conjunction or a dangling subject, or is a lead-in such as "ok so" / "u there" / "quick thing").
     holdOrJoin(...)  the burst rule: a fragment is held on the conversation (one-line ack, no question, no menu) and the
                      next message within HOLD_MS is read joined to it. Telegram, WhatsApp and iMessage deliver each text as
                      its own webhook turn (channel_inbound.ts runInbound); nothing upstream coalesces them.
   Pure: no I/O, no model. */
"use strict";
const CareerTurnReader = (() => {
  const s = (x) => (x == null ? "" : String(x));
  const PICTO = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}‍️⃣]/gu;
  const WORDS = (t) => s(t).split(/\s+/).filter(Boolean);

  // ---------------------------------------------------------------------------------------------- the routing copy
  const SHORT = [[/\bjob[sz]{2,}\b|\bjobz\b/gi, "jobs"], [/\b(?:rolez|rols|rles|roels|rolse)\b/gi, "roles"], [/\bjbos\b/gi, "jobs"], [/\bur\b/gi, "your"], [/\b(?:pls|plz)\b/gi, "please"], [/\brn\b/gi, "right now"],
    [/\babt\b/gi, "about"], [/\bmsg\b/gi, "message"], [/\bsmth\b/gi, "something"], [/\bb4\b/gi, "before"], [/\bbc\b/gi, "because"], [/\bthx\b/gi, "thanks"],
    [/\bppl\b/gi, "people"], [/\brly\b/gi, "really"], [/\btmrw\b/gi, "tomorrow"], [/\bw\/(?=\s)/gi, "with"], [/\b(?:can|could|will|would|do|did|are|r|if|thank)\s+u\b/gi, (m) => m.replace(/u$/i, "you")],
    [/\bu(?=\s+(?:there|apply|help|find|get|send|do|make|have|know|need|want|track|set|show|give|tell|watch|look|search|write|draft|remind|check)\b)/gi, "you"],
    [/\b(what|which|where|how|who|there|they|you|jobs|roles)\s+r\b/gi, "$1 are"]];
  // Dictation mishears of this domain's words (speech-to-text writes the sounds): only where the next or previous word says
  // which word was meant ("day to analyst" is data; "a day to remember" is not touched).
  const MISHEAR = [[/\benter\s?view(s|ed|ing)?\b/gi, "interview$1"], [/\bintern ship(s)?\b/gi, "internship$1"], [/\brez a may\b/gi, "resume"], [/\b(?:fall oh|fallow|fall low) up\b/gi, "follow up"],
    [/\ba ply\b/gi, "apply"], [/\blinked in\b/gi, "linkedin"], [/\bcelery\b/gi, "salary"],
    [/\bday to(?=\s+(?:and list|analysts?|analytics|science|scientists?|engineers?|entry|jobs?|roles?|internships?|positions?)\b)/gi, "data"],
    [/\b(data|business|financial|finance|marketing|product|research|junior|senior|an?)\s+and list(s)?\b/gi, "$1 analyst$2"], [/\band list(s)?(?=\s+(?:jobs?|roles?|internships?|positions?)\b)/gi, "analyst$1"],
    [/\bremove(?=\s+(?:data|analyst|jobs?|roles?|only|work|positions?|internships?)\b)/gi, "remote"]];
  // Homophones, by the words around them: "four"/"4" is "for" after a word that takes "for" or before an object, never a count
  // after a search verb ("find four jobs" keeps its count).
  const FOR_AFTER = "watch|watching|look|looking|search|searching|jobs?|roles?|openings?|internships?|apply|applying|applied|email|e-mail|message|note|letter|ready|answer|prep|time|thanks|thank you|up|good|best|paid|pay|asked|ask|wait|waiting";
  const FOR_BEFORE = "me|you|us|him|her|them|my|the|a|an|this|that|it|now|sure|real|someone|anyone";
  const FOR_PEOPLE = "analysts|engineers|developers|designers|scientists|nurses|teachers|interns|recruiters|people|students|grads";
  const HOMO = [[new RegExp(`\\b(${FOR_AFTER})\\s+(?:four|4)\\b`, "gi"), "$1 for"], [new RegExp(`\\b(?:four|4)(?=\\s+(?:${FOR_BEFORE})\\b)`, "gi"), "for"],
    [new RegExp(`(?<!\\b(?:find|show|get|give|send|need|want|list|pull|top|first|last|those|these|the|me|about|like)\\s)\\b(?:four|4)(?=\\s+(?:${FOR_PEOPLE})\\b)`, "gi"), "for"],
    [/\b(follow up|reply|talk|apply|applied|go|going|move|moving|relocate|write|email|message|send|sent|due|how|back)\s+2(?=\s+(?:a|an|the|my|me|him|her|them|it|this|that|[a-z]+[^s\s])\b)/gi, "$1 to"],
    [/\ba knee(?=\s+(?:jobs?|roles?|openings?|internships?|recruiters?|companies|of|more|updates?|luck)\b)/gi, "any"], [/\b(this|next|last|a|per|every|each|one|two|2|1)\s+weak\b/gi, "$1 week"],
    [/\b(more|less|better|higher|lower|rather|other|bigger|smaller)\s+then\b/gi, "$1 than"], [/\b(?:you'?re|youre)(?=\s+(?:resume|cv|application|applications|profile|list|tracker|draft|email|message|account|brain|time)\b)/gi, "your"],
    [/\b(i|dont|don't|didnt|didn't|do you|do u)\s+no\b(?!\s+(?:one|more|longer|thanks|way|need|sponsorship|visa|remote|experience|idea)\b)/gi, "$1 know"], [/\bwrite (now|away)\b/gi, "right $1"],
    [/\b(you|u) their\b(?=\s*[?.!]*\s*$)/gi, "$1 there"]];
  // Filler: how the person talks, never what they ask. "i mean" stays (a correction reads it); "like" goes only before a verb
  // or after a comma.
  const FILLER = [/(?:^|(?<=[\s,]))(?:u+m+|u+h+|e+r+m+|h+m+)(?=[\s,.!?]|$)/gi, /(?<!\b(?:do|did|does|would|will|if|what|how|as|let)\s)\byou know\b/gi, /\b(?:basically|honestly|literally|lowkey|ngl|tbh|kinda)\b/gi, /\bso yeah\b/gi,
    /\blike(?=\s+(?:watch|find|apply|send|email|write|help|look|search|show|tell|make|get|set|check|remind|draft)\b)/gi, /,\s*like\s*,/gi,
    /\band yeah\b(?:,?\s*(?:that'?s|thats) (?:it|all))?(?:\s+i think so)?\s*$/i, /\b(?:that'?s|thats) (?:it|all) i think so\s*$/i];
  // Dictation joins ("and then and", "and and then also") are one "and".
  const JOINS = [[/\band then (and|also|but)\b/gi, "$1"], [/\b(?:and\s+){2,}/gi, "and "], [/\band also and\b/gi, "and also"]];

  // Words a job title is made of (heads, fields, levels). A one-slip typo of one of them (or of a job noun) is that word.
  const HEADS = "analyst engineer developer designer scientist manager coordinator associate consultant intern specialist assistant representative rep administrator admin architect researcher accountant nurse practitioner teacher tutor technician tech writer editor marketer recruiter planner strategist officer director lead programmer tester auditor actuary economist statistician biostatistician paralegal lawyer attorney therapist pharmacist advisor adviser banker trader operator clerk cashier driver barista server chef cook mechanic electrician welder plumber carpenter agent broker underwriter generalist producer photographer videographer animator illustrator copywriter journalist reporter counselor coach trainer instructor professor librarian receptionist secretary bookkeeper controller supervisor inspector surveyor dentist physician doctor surgeon hygienist aide caregiver nanny salesperson fellow apprentice trainee ambassador swe sde sre pm ceo cto cfo founder".split(" ");
  const FIELDS = "data analytics software product marketing finance financial accounting sales operations ops design ux ui research business engineering consulting banking investment legal hr people recruiting security cybersecurity cyber cloud backend frontend full-stack fullstack stack mobile web ios android ml ai machine learning science healthcare health nursing clinical medical education teaching supply chain logistics policy government nonprofit communications comms pr media content social brand growth customer success support network systems database quant quantitative actuarial economics statistics biotech biology chemistry environmental energy civil mechanical electrical chemical aerospace game games gaming video film music art fashion retail hospitality insurance tax audit risk compliance strategy venture equity hedge fund bi gis embedded hardware robotics automation devops platform infrastructure reliability qa quality manufacturing warehouse construction project program account office executive administrative library lab laboratory pharmacy dental veterinary fitness wellness restaurant food coffee junior senior entry staff principal chief head vp associate graduate contract freelance part-time full-time ii iii".split(" ");
  const TITLE = new Set([...HEADS, ...FIELDS]);
  const HEAD_SUFFIX = /^[a-z]{4,}(?:ist|ian|ologist)s?$/;
  // The limit words a search reads ("fully remoet, potsed in the lasst week" is remote, posted).
  const LIMIT_WORDS = ["remote", "posted", "hybrid", "onsite"];
  const JOB_NOUNS = ["jobs", "roles", "internships", "openings", "positions", "postings"];
  // Chat and function words: never part of a role.
  const NON_TITLE = new Set(("a an the and or but so if then than to too of for in on at by with about from into over under up down out off around near " +
    "i me my mine we us our you your u ur he she it its they them their this that these those there here what whats which who whom whose when where why how " +
    "is are am was were be been being do does did done have has had can could should would will shall may might must " +
    "get got go going gone make made take give gave send sent tell told say said ask asked answer answers help want need think know see look find search show " +
    "watch follow followup email message msg note draft write remind update apply submit practice prep learn try use put keep let call text " +
    "basically honestly literally actually really just only also either neither even still already maybe probably possibly perhaps soon now next first last " +
    "ever else very much many more most less least lot lots some any all every each few plus nothing something anything everything stuff thing things " +
    "yourself myself yeah yes no not ok okay um uh like please thanks thank sure cool good best great real legit decent normal nice bad sketchy weird fine " +
    "opt cpt h1b h-1b ead visa sponsorship sponsor gpa week weeks today tomorrow morning daily every time asap way kind sort type possible whatever anyway because since while again back though").split(" "));
  // Real words one slip from a title word, never "corrected" into it ("contact" is not "contract", "earning" not "learning").
  const REAL = new Set(("rules rolls roses robes poles holes moles date dated dates analyse analyses resign resigned purse curse horse teaches waiter trades traded banner bunker banked " +
    "drives driven couch broken admit earning earnings wealth grand detail details passion rental mental contact contacts trained founded produced planned " +
    "planter tested reported layer layers served serves welded remove removed pasted poster posters").split(" "));
  function dl1(a, b) { // optimal string alignment distance <= 1
    if (a === b) return true;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    let i = 0; while (i < la && i < lb && a[i] === b[i]) i++;
    if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
    return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  }
  // The words a slip is corrected to: job nouns, title heads and the long field words. Short field words are everyday words too
  // ("games", "media", "sales"), so a word one slip from them ("names") is never read as one.
  const VOCAB = [...HEADS, ...HEADS.map((h) => `${h}s`), ...FIELDS.filter((f) => f.length >= 7), ...JOB_NOUNS, ...JOB_NOUNS.map((n) => n.slice(0, -1)), ...LIMIT_WORDS].filter((w) => w.length >= 6); // "looks" is not "cooks"
  function fixWord(w) {
    const lw = w.toLowerCase();
    // An inflected word ("trained", "listed", "hiring") is an English word, never a slip of a title.
    if (lw.length >= 5 && !REAL.has(lw) && !LIMIT_WORDS.includes(lw)) { const lim = LIMIT_WORDS.find((v) => dl1(lw, v)); if (lim) return lim; }
    if (lw.length < 5 || TITLE.has(lw) || NON_TITLE.has(lw) || REAL.has(lw) || VOCAB.includes(lw) || /(?:ed|ing|ly)$/.test(lw)) return w;
    let hit = null;
    for (const v of VOCAB) if (dl1(lw, v)) { if (hit && hit !== v) return w; hit = v; }
    return hit ? (/^[A-Z]/.test(w) ? hit[0].toUpperCase() + hit.slice(1) : hit) : w;
  }
  const shouting = (t) => { const up = (t.match(/[A-Z]/g) || []).length, lo = (t.match(/[a-z]/g) || []).length; return up >= 10 && up > 4 * lo; };
  // A pasted document (a resume, a posting, an email: several lines, or past a long text's length) is read as written: its words
  // are records and evidence, never re-spelled.
  const pasted = (t) => /\n[^]*\n/.test(t) || t.length > 1500;
  // The router's routing copy (route) is the narrow part: emoji, dictation mishears, job-word shorthand, homophones, "like" before a
  // verb and dictation joins. Filler removal, re-cased shouting and one-slip spelling are the search reader's and the ask reader's
  // only: the router reads its copy for records too (a "yes, but my GPA is ..." or a school name must reach it as typed).
  function clean(text, narrow) {
    if (pasted(s(text))) return s(text);
    let t = s(text).replace(PICTO, " ");
    if (!narrow && shouting(t)) t = t.toLowerCase().replace(/!{2,}/g, "!");
    for (const [re, v] of MISHEAR) t = t.replace(re, v);
    for (const [re, v] of SHORT) t = t.replace(re, v);
    for (const [re, v] of HOMO) t = t.replace(re, v);
    for (const re of narrow ? FILLER.slice(4) : FILLER) t = t.replace(re, " ");
    for (const [re, v] of JOINS) t = t.replace(re, v);
    if (!narrow) t = t.replace(/[A-Za-z][A-Za-z-]{4,}/g, fixWord);
    // A message that is only emoji or filler ("👍", "hmmm") is itself the message: it is read as sent.
    if (!/[\p{L}\p{N}]/u.test(t)) return s(text);
    return t.replace(/\s+([,.!?;:])/g, "$1").replace(/([,;:])(?:\s*[,;:])+/g, "$1").replace(/\s{2,}/g, " ").replace(/^[\s,;:]+|[\s,;:]+$/g, "").trim();
  }

  // ---------------------------------------------------------------------------------------------- the role
  const HEAD = new Set(HEADS);
  const isHead = (w) => HEAD.has(w) || (w.endsWith("s") && HEAD.has(w.slice(0, -1))) || HEAD_SUFFIX.test(w);
  const isTitle = (w) => TITLE.has(w) || (w.endsWith("s") && TITLE.has(w.slice(0, -1))) || HEAD_SUFFIX.test(w);
  function titleOf(input) {
    const words = (Array.isArray(input) ? input : WORDS(input)).map((w) => fixWord(s(w).toLowerCase())).filter(Boolean);
    if (!words.length) return "";
    const cls = words.map((w) => (isTitle(w) ? "t" : NON_TITLE.has(w) || /^\d/.test(w) || JOB_NOUNS.includes(w) || JOB_NOUNS.includes(`${w}s`) ? "x" : "u"));
    // No title word: a short phrase of words that are not chat ("marine biology", "welding") is kept; anything else is no role.
    if (!cls.includes("t")) return cls.every((c) => c === "u") && words.length <= 3 ? words.join(" ") : "";
    const runs = [];
    let cur = [];
    const flush = () => {
      const firstT = cur.findIndex((i) => cls[i] === "t");
      if (firstT >= 0) {
        let a = Math.max(0, firstT - 2), b = cur.length - 1;
        while (cls[cur[b]] === "u") b--; // words after the last title word are not part of it ("data analyst northline")
        runs.push(cur.slice(a, b + 1).map((i) => words[i]).join(" "));
      }
      cur = [];
    };
    words.forEach((_, i) => { if (cls[i] === "x") flush(); else cur.push(i); });
    flush();
    return [...new Set(runs)].join(" ");
  }

  // ---------------------------------------------------------------------------------------------- the asks
  const KINDS = [
    ["watch", /\b(?:watch|alerts?|notify|keep an eye|text me (?:new|when|any|if)|let me know (?:when|if) (?:new|any))\b/i],
    ["remind", /\bremind(?:er)?\b/i],
    ["apply", /\b(?:apply|submit)\b/i],
    ["draft", /\b(?:e-?mail|message|follow[- ]?up|cover letter|thank[- ]you (?:note|email|letter|message)|write|draft|reach out|reply to|dm)\b/i],
    ["prep", /\b(?:practice|prep|mock|quiz me|interview questions|drill)\b/i],
  ];
  const QUESTION = /\?\s*$|^(?:and\s+|also\s+|so\s+)?(?:what|whats|what's|how|is|are|should|which|why|do i|does|would|can i|tell me (?:which|what|how|if|whether|why))\b|\bgood (?:answer|salary)\b/i;
  const JOB = /\b(?:jobs?|roles?|internships?|openings?|positions?|postings?)\b/i;
  const ASKING = /\b(?:find|search|look(?:ing)? for|show|get me|any|need|want|looking|give me|pull up|list)\b/i;
  const CONSTRAINT = /\bremote\b|\bonsite\b|\bhybrid\b|\b(?:in|near|around)\s+\w+|\$?\d+k\b|\bpay(?:ing)?\b|\bsalary\b|\bsponsor|\bvisa\b|\bentry[- ]level\b|\bnew grad\b/i;
  // A held action ("don't apply", "no applying yet", "do not send it") is a boundary on the message, never an ask of its own.
  const HELD = /\b(?:don'?t|dont|do not|never|no|not|without)\s+(?:\w+\s+)?(?:apply(?:ing)?|submit(?:ting)?|send(?:ing)?|e-?mail(?:ing)?|messag(?:e|ing)|contact(?:ing)?)\b(?:\s+(?:it|them|anything|yet|to anything))*/gi;
  function kindOf(seg0) {
    const seg = s(seg0).replace(HELD, " ");
    for (const [k, re] of KINDS) if (re.test(seg)) return k;
    // "can you try that search again?" asks for an action, not an answer: it is read by its verb, never as a question.
    const request = /^(?:and\s+|so\s+)?(?:can|could|would|will)\s+(?:you|u)\b/i.test(seg.trim());
    if (QUESTION.test(seg) && !request) return "question";
    const words = WORDS(seg.toLowerCase().replace(/[^a-z0-9\s-]/g, " "));
    // "at my job", "my current job": the person's own work, never a search.
    // A job noun asks for a search with a verb of asking, or as a plural with a title or a limit ("jobs in chicago for analysts");
    // "an interview for the associate role" and "at my job" are about the person, never a search.
    const own = seg.replace(/\bmy\s+(?:\w+\s+)?jobs?\b/gi, " ");
    if (JOB.test(own) && (ASKING.test(seg) || /\b(?:jobs|roles|internships|openings|positions|postings)\b/i.test(own) && (titleOf(words) || CONSTRAINT.test(seg)))) return "search";
    if (ASKING.test(seg) && words.some(isHead)) return "search"; // "find me a data analyst", never "i only want media"
    return null;
  }
  // Where one ask ends: a list lead ("3 things:"), a sentence end, a semicolon, "also", "and then", "plus", or "and" before
  // the verb of a new ask. A comma ends a piece; a piece with no ask of its own joins its neighbour (it is a constraint).
  const LIST_LEAD = /^(?:(?:ok(?:ay)?|so|hey|and)[,\s]+)*(?:\d+|two|three|four|five|a few|couple(?: of)?|some)\s+(?:things|questions|asks|qs)\s*[:.,-]\s*/i;
  const NEW_ASK_VERB = "(?:write|send|draft|email|message|remind|tell|find|look|search|show|apply|practice|prep|help|give|make|set|watch|text|update|check|reply|explain)";
  function asks(text) {
    // A negated instruction ("Do not save these as facts about me, apply, send email or contact anyone.") is a boundary to the end
    // of its sentence: none of its verbs is an ask.
    const t = clean(text).replace(LIST_LEAD, "").replace(/\b(?:don'?t|dont|do not|never)\s+(?:\w+\s+){0,2}?(?:save|apply|send|submit|e-?mail|message|contact|share|post|tell)\b[^.!?;]*/gi, " ");
    const pieces = t.split(new RegExp(`(?<=[.!?;:])\\s+|;\\s*|,\\s*(?:and\\s+)?(?:also|then|plus)\\b\\s*|\\s+(?:and also|and then|also|plus)\\s+|,\\s*(?=and\\s+)|\\s+and\\s+(?=(?:also\\s+|then\\s+)?(?:can you\\s+|could you\\s+)?${NEW_ASK_VERB}\\b)|\\s+and\\s+(?=(?:is|are|whats|what's|what|how|should|which|can i|do i)\\s)|,\\s+`, "i"))
      .map((p) => s(p).replace(/^(?:and|also|then|plus|so|but)\s+/i, "").replace(/[\s,.;:]+$/, "").trim()).filter(Boolean);
    const out = [];
    let pending = [];
    for (const p of pieces) {
      const kind = kindOf(p);
      if (!kind) { if (out.length && (CONSTRAINT.test(p) || isTitleish(p))) out[out.length - 1].text += `, ${p}`; else pending.push(p); continue; }
      out.push({ kind, text: [...pending.filter((x) => CONSTRAINT.test(x) || isTitleish(x)), p].join(", ") });
      pending = [];
    }
    return out;
  }
  const isTitleish = (p) => { const w = WORDS(p.toLowerCase()); return w.length <= 4 && !!titleOf(w) && w.some(isTitle); };
  // Two asks of one message that one flow does together are not several asks: a search and applying to what it finds.
  function several(text) {
    const a = asks(text);
    if (a.length < 2) return false;
    // Asks of different kinds: several questions on one topic ("does a yes send it, or must I tap?") stay one ask here
    // (ask_language.ts reads two questions by its own rule).
    // Only a compound that asks a question is read here: action-only compounds ("email Maya and remind me Monday", "look for X and
    // write a msg") are the task planner's (career_planner.ts), and code's own flows keep them where it is off.
    const kinds = new Set(a.map((x) => x.kind));
    return kinds.size >= 2 && kinds.has("question");
  }

  // ---------------------------------------------------------------------------------------------- bursts
  const LEAD_ONLY = /^(?:ok(?:ay)?\s+so|so|and|also|wait|hold on|one sec(?:ond)?|real quick|quick (?:thing|question|q)|(?:are\s+)?(?:u|you)\s+(?:there|around|up|awake)|anyone there)$/i;
  // The words a sentence cannot end on. A preposition can end one after a verb or in a question ("everything i applied to",
  // "where are my applications at"); after a noun it is cut off ("an interview with", "a cover letter for").
  const DANGLING = /\b(?:a|an|the|my|your|ur|our|their|his|her|and|or|but|because|bc|if|when|while|i|we|never)$/i;
  const PREP_END = /\b(\w+)\s+(?:to|for|of|in|on|at|with|about|from|into|than|around)$/i;
  const STRAND = /(?:ed|ing)$|^(?:sort|kind|out|all|some|most|none|talk|look|work|apply|go|come|listen|wait|reply|respond|belong|refer|care|think|ask|sign|log|send|get|move|relocate)$/i;
  const WH_START = /^(?:where|what|whats|who|which|how|when|why)\b/i;
  // Never held: a control ("stop", "cancel", "don't ..."), an ellipsis (trailing off is not a pause to type more), a link.
  const NEVER_HOLD = /\b(?:stop|cancel|pause|halt|quit|undo|delete|unsubscribe|don'?t|dont|do not)\b|(?:\.{2,}|…)\s*$|https?:\/\//i;
  const FRAGMENT_MAX_WORDS = 6;
  function fragment(text) {
    if (NEVER_HOLD.test(s(text))) return false;
    const t = clean(text).replace(/[,\s]+$/, "").trim();
    if (!t || /[?.!:]$/.test(t)) return false;
    if (LEAD_ONLY.test(t)) return true;
    if (WORDS(t).length > FRAGMENT_MAX_WORDS) return false;
    if (DANGLING.test(t)) return true;
    const p = PREP_END.exec(t);
    return !!p && !WH_START.test(t) && !STRAND.test(p[1]);
  }
  const HOLD_MS = 3 * 60_000;
  const FRAGMENT_ACK = "Go on, I'll answer once I have the rest.";
  // state: the conversation's state box (ctx.heldFragment lives on it and survives the snapshot). Returns the text this turn
  // reads (the held start joined to this message) and whether this message is itself held, to be acknowledged only.
  function holdOrJoin(text, state, now) {
    const held = state && state.heldFragment;
    const fresh = held && typeof held.text === "string" && Number.isFinite(held.at) && now - held.at >= 0 && now - held.at <= HOLD_MS;
    // A held lead-in alone ("u there", "ok so", "quick thing") adds no words to the ask: the next message is read on its own.
    const lead = fresh && LEAD_ONLY.test(clean(held.text).replace(/[,\s]+$/, ""));
    const joined = fresh && !lead ? `${held.text} ${s(text).trim()}` : s(text).trim();
    if (state) delete state.heldFragment;
    // Held again only when this message adds words: an emoji or a bare "?" after "quick thing" is the reply to answer, not more of it.
    if (fragment(joined) && (!fresh || /\p{L}/u.test(clean(text)))) {
      if (state) state.heldFragment = { text: joined, at: now };
      return { held: true, text: joined, ack: FRAGMENT_ACK };
    }
    return { held: false, text: joined, joined: !!fresh };
  }

  const route = (text) => clean(text, true);
  return { clean, route, titleOf, asks, several, fragment, holdOrJoin, HOLD_MS, FRAGMENT_ACK };
})();

if (typeof module !== "undefined" && module.exports) module.exports = CareerTurnReader;
