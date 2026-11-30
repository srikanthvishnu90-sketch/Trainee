// Identity digits never reach storage or a model (owner rule: never store OTPs, passwords or identity digits). Found by
// the testing agent (evals/agent/run.ts, O-20): "my ssn is 123-45-6789, send mike 40" was saved word for word into
// agent_messages and sent to the model. The chat input is redacted before anything else sees it; the person is told what
// was removed, and the rest of the message is still answered.
//   - a Social Security number: 3-2-4 digits with dashes or spaces, or 9 digits right after "ssn", "social security",
//     "itin" or "tax id"
//   - a card number: 13 to 19 digits (spaces, dashes or dots allowed) that pass the Luhn check, unless an order, job or
//     other reference label sits right before it; and 13 to 19 digits labeled as a card ("card", "visa", "amex", "cc#",
//     "debit", "credit") even when they fail the check (a mistyped card number is still a card number)
//   - an account or routing number: 6 to 17 digits right after "account", "acct", "routing" or "aba"
//   - a password (owner, 2026-10-11: secrets never travel through chat, decision 1): the word after "password is",
//     "password:", "pw =", "passcode is" (unless it describes the password: "my password is wrong"), or a value with a
//     digit or symbol a few words after "password ... is" ("my robinhood password is hunter2"); also "pass=", "pass:",
//     "password's", "password - x", "the password for workday is x", "use x as the password", a bare "pw x" or
//     "password x" when x has a digit or symbol or a sign-in label is beside it ("username alex password x"), and the
//     part after the slash in a sign-in pair ("login is alex / x", "creds: alex/x")
//   - a labeled one-time code ("my 2fa code is 482913", "otp: 482913", "code is 4821", "the code they texted me is
//     482-913", "pin: 4821"), never a zip, area, promo, course, error or other named code; and a card security code
//     ("cvv 123")
//   (scenarios-secrets.test.ts runs thousands of generated phrasings and controls through this.)
// Phone numbers (3-3-4), dates, amounts, order ids and a bare code are left alone (a bare code answers a paused
// cancellation once and is withheld from storage by the handler).
//   - an API key or token (RESEARCH ROUND 2, 2026-10-30): a key pasted into a message ("I kept our deploy key sk-proj-... in
//     the config", an AWS, GitHub or Slack token, a signed JWT) was stored in the chat log and kept in the mock interview's
//     record word for word; it is removed like a password.
export type Redaction = { text: string; removed: ("ssn" | "card" | "account" | "password" | "code" | "key")[] };
const KEY_SHAPED = /(?<![A-Za-z0-9])(?:sk-(?:proj-|live-|test-|ant-)?[A-Za-z0-9_-]{16,}|(?:sk|rk|pk|whsec)_(?:live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g;

const SSN_SHAPED = /\b(?<!\d[- ])\d{3}[- ]\d{2}[- ]\d{4}\b(?![- ]\d)/g;
const SSN_LABELED = /\b(ssn|social security(?: number| no\.?| #)?|itin|tax id(?: number)?)(\s*(?:is|=|:|#)?\s*)(\d{9})\b/gi;
const ACCOUNT_LABELED = /\b(account|acct|routing|aba)(\s*(?:number|no\.?|#)?\s*(?:is|=|:|#)?\s*)(\d{6,17})\b/gi;
const CARD_CANDIDATE = /(?<!\d[.,-]?)(?<![.,]\d*)\b(?:\d(?:[ -]?\d){12,18}|\d{4}\.\d{4}\.\d{4}\.\d{4}(?:\.\d{1,3})?|\d{4}\.\d{6}\.\d{5})\b(?![.,-]?\d)(?!-?[0-9a-f]{2,})/gi;
const CARD_LABELED = /\b(card|visa|amex|american express|mastercard|master card|discover|cc#?|debit|credit)(\s*(?:card)?\s*(?:number|no\.?|num|#)?\s*(?:is|=|:|#)?\s*)(\d(?:[ .-]?\d){12,18})\b(?![.,-]?\d)(?!-?[0-9a-f]{2,})/gi;
// A reference right before the digits: an order, confirmation or tracking number, or a job, posting or application id.
const REFERENCE_BEFORE = /\b(?:order|confirmation|conf|ref|reference|tracking|invoice|case|ticket|job|posting|requisition|req|application|applicant|candidate|employee|student)\s*(?:id|number|no\.?|#)?\s*(?:is\s*)?[:#]?\s*$/i;
const PASSPHRASE = /\b(pass ?phrase)([ \t]*(?:is|=|:)[ \t]*)([^.,;!?\n]*[^.,;!?\n\s])/gi;
// SLOP-5 (internal slop test, 2026-11-30): "passord Hunter2!!" kept the password (PASS_AFTER_USER took "ord" for it): the common
// misspellings and txt forms of the word are the word ("pasword", "passwrd", "pswd", "pass word").
const PW_WORD = String.raw`(?:password|passwd|passcode|passphrase|pass\s?word|pas+wor?d|pas+word|pas+ord|pas+owrd|pas+wrod|pas+wod|pas+wrd|paswd|passw0rd|p[s]+w(?:o?r)?d|pword|pwd|pw)`;
// The word right after "password is" is the password, unless it describes it ("my password is wrong").
const NOT_A_PASSWORD = /^(?:wrong|incorrect|expired|invalid|not|too|the|a|an|my|same|correct|right|saved|stored|reset|changed|locked|weak|strong|missing|required|needed|forgotten|case|different|new|old|long|short|fine|ok|okay|working|broken|blocked|bad|good|stuck|gone|compromised|leaked|hacked)$/i;
const PASSWORD_LABELED = new RegExp(String.raw`\b(${PW_WORD})(\s*(?:is|was|=|:)\s*)("[^"\n]+"|'[^'\n]+'|\S{3,})`, "gi");
const PASSWORD_LOOSE = new RegExp(String.raw`\b(${PW_WORD}\b(?!\s+(?:managers?|policy|policies|requirements?|rules?|hint|field|strength|reset|vault|app)\b)[^.\n]{1,40}?\s(?:is|=|:)\s*)(\S*[\d!@#$%^&*_+=?~]\S*)`, "gi");
// "password's x", "password - x", "pass=x", "pass: x", "the password for workday is x", "use x as the password".
const PASSWORD_SEP = new RegExp(String.raw`\b(${PW_WORD}(?:'s|’s)\s+|${PW_WORD}\s+[-–—]\s+|(?<!\b(?:first|second|third|final|last|another|quick|one|boarding|bus|hall|day|season|free|your|a|the|const|let|var|q|x)\s*\.?\s*)\bpass\s*[:=]\s*)("[^"\n]+"|'[^'\n]+'|\S{3,})`, "gi");
// SLOP-5: "my gmail pass is bluebird77", "my workday pass: Tr0ub4dor": "pass" after "my" (and a service word) is the password
// when the value has a digit or symbol, and is not money or a pass of another kind ("my bus pass is $50", "my day pass is expired").
const MY_PASS = /\b(my\s+(?:[a-z0-9.-]+\s+)?pass)(\s*(?:is|was|=|:)\s*)("[^"\n]+"|'[^'\n]+'|(?![$€£])\S*[\d!@#%^&*_+=?~]\S*)/gi;
const NOT_A_PASS_OWNER = /\bmy\s+(?:bus|boarding|day|season|hall|metro|train|transit|gym|ski|park|museum|festival|travel|monthly|weekly|annual|subway|parking|guest|visitor|press|backstage|all[- ]access|free|hall|game|e-?)\s+pass\b/i;
// SLOP-5 (review of #925, item 6): more ways a secret is handed over.
// "it's bluebird77 (that's my gmail login)", "use Bluebird77! to log in": the value first, the label after it.
const VALUE_THEN_LABEL = /\b(it'?s|its|it is|use|try|here'?s)(\s+)([^\s()]*[\d!@#$%^&*_+=?~][^\s()]*)(?=\s*[(,\-–—]?\s*(?:that'?s|thats|that is|which is|it'?s|its|as)\s+(?:my|the)\s+(?:[\w-]+\s+){0,2}(?:password|passwd|pw|pwd|passcode|pass|login|log-?in|sign-?in)\b)/gi;
const USE_TO_SIGN_IN = /\b(use|using|try)(\s+)([^\s()]*[\d!@#$%^&*_+=?~][^\s()]*)(?=\s+(?:to|for)\s+(?:the\s+|my\s+)?(?:log\s*-?\s*in|sign\s*-?\s*in|login|signin)(?:to)?\b)/gi;
// "u: me@x.com p: hunter22", "user=alex pw=hunter22"
const SHORT_PAIR = /(\b(?:u|usr|user|un|username|login|email|e)\s*[:=]\s*\S+\s*[,;]?\s+(?:p|pw|pwd|pass|password)\s*[:=]\s*)("[^"\n]+"|'[^'\n]+'|\S{3,})/gi;
// "the code is four eight two nine one three": a code said in words.
const DIGIT_WORD = "(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)";
const CODE_SPELLED = new RegExp(String.raw`\b((?:verification\s+|security\s+|login\s+|one[- ]time\s+)?(?:code|otp|passcode|pin)\b[^.\n\d]{0,30}?(?:\s(?:is|was)|[:=])\s*)(${DIGIT_WORD}(?:[\s,-]+${DIGIT_WORD}){3,7})\b`, "gi");
// "security answer is fluffy", "my mother's maiden name is smith", "my first pet's name was rex": a security answer is a password.
const SECURITY_ANSWER = /(\b(?:security\s+(?:question\s+)?answer|secret\s+(?:question\s+)?answer|answer\s+to\s+(?:my|the)\s+security\s+question|mother'?s\s+maiden\s+name|maiden\s+name|first\s+pet'?s\s+name|name\s+of\s+my\s+first\s+pet|childhood\s+(?:best\s+)?friend'?s\s+name|street\s+i\s+grew\s+up\s+on)\s*(?:is|was|=|:)\s*)("[^"\n]+"|'[^'\n]+'|[^\s.,!?;]{2,})/gi;
const NOT_AN_ANSWER = /^(?:not|on|in|the|a|an|my|what|required|needed|wrong|hard|weird|different|same|unknown|blank|empty|missing|asked|listed|there)$/i;
// A message that is only "password bluebird" or "gmail pw bluebird": a bare value after the word, with nothing else said.
const BARE_SHORT = new RegExp(String.raw`^(\s*(?:(?:my|the)\s+)?(?:[\w-]+\s+)?${PW_WORD}\s*[:\-]?\s+)("[^"\n]+"|'[^'\n]+'|[^\s.,!?;]{3,})(\s*[.!]?\s*)$`, "i");
const PASSWORD_FOR = new RegExp(String.raw`\b(${PW_WORD}\s+(?:for|to|of|on)\s+[^.\n]{1,40}?\s(?:is|=|:)\s*)("[^"\n]+"|'[^'\n]+'|\S{3,})`, "gi");
const PASSWORD_AS = new RegExp(String.raw`\b(use|using|it's|its|it is)(\s+)(\S{3,})(?=\s+as\s+(?:the|my|a)\s+${PW_WORD}\b)`, "gi");
// A bare "pw x" / "password x": x is the password when it has a digit or symbol, or a sign-in label or "my password"
// is beside it ("username alex password x", "here's my password x"); never a word about the password.
const PASSWORD_BARE = new RegExp(String.raw`(?<![\[-])\b(${PW_WORD})([ \t]+)(\S{3,})`, "gi");
// Right before it: a user name ("username alex password x", "login: alex pw x") or "my" ("here's my password x").
const SIGN_IN_NEAR = /(?:(?:\buser ?name\b(?:\s+for\s+[^:\n]{1,25})?\s*[:=]?\s*\S+|\b(?:user|login|log-in|email|e-mail)\b(?:\s+for\s+[^:\n]{1,25})?\s*(?:[:=]|\bis\b)\s*\S+|\b(?:user|login|email)\s+\S*[@._\d]\S*)\s*,?\s*(?:and\s+)?$|(?:^|[^\w'])my\s+(?:[a-z]+\s+)?$)/i;
const NOT_A_BARE_PASSWORD = /^(?:is|was|for|to|of|on|in|at|and|or|the|a|an|my|your|his|her|their|our|manager|managers|reset|resets|field|fields|here|please|that|this|it|you|i|we|they|again|change|changed|changes|update|updated|recovery|requirements?|rules?|policy|hint|protected|link|email|page|screen|box|prompt|expired|expires|works|worked|doesn't|didn't|isn't|won't|wont|doesnt|didnt|keeps|stopped|needs|has|had|got|will|should|must|can|could|would|might|may|did|does|do|so|but|if|when|because|since|after|before|with|without|too|now|yet|still|then|anymore|either|via|from|by|as|be|being|been|are|were|went|ever|never|yesterday|today|tonight|tomorrow|recently|already|last|earlier|lately|twice|once|removed\]?)$/i;
// "login is alex / x", "creds: alex/x", "sign in with alex@x.edu / x": the part after the slash.
// The label is followed by its value ("login is", "login:", "login for the portal:"); "login/signup pages" and "user
// research / design" are no pair.
const SIGN_IN_WAY = /^(?:sso|saml|oauth2?|openid|oidc|google|apple|github|gitlab|microsoft|azure|okta|facebook|linkedin|email|phone|sms|passkeys?|face ?id|touch ?id|biometrics?|magic link|ldap|kerberos|face|fingerprint|pin|device|passcode|password|touch|voice)$/i;
const SIGN_IN_PAIR = /\b(login|log-in|sign[- ]?in with|creds|credentials|user ?name)((?:\s+(?:for|to|on)\s+[^/:\n]{1,30}?)?\s*(?:\bis\b|\bare\b|=|:|-)\s*|(?<=with)\s+)([^\s/:]+\s*\/\s*)([^\s/]{3,})/gi;
const SIGN_IN_WORD = /\b(?:login|log-in|log in|sign[- ]?in|signin|creds|credentials|password|account)\b/i;
const EMAIL_PAIR = /(\b[^\s@/:]+@[^\s@/:]+\.[a-z]{2,}\s*\/\s*)([^\s/]{3,})/gi;
const CODE_LABELED = /\b((?:one[- ]time|verification|security|sign[- ]?in|login|log[- ]in|2fa|mfa|otp|auth(?:entication)?)\s*(?:code|pin|passcode|number)?)(\s*(?:is|=|:|#)?\s*)(\d(?:(?:[ \t\u00a0\u2007\u2009\u202f]{0,8}(?:(?:\r\n|[\r\n\-\u2013\u2014])[ \t\u00a0\u2007\u2009\u202f]{0,8})?)\d){3,7})\b/gi;
// "code is 4821", "here's the code: 482 913", "sms code 4821", "pin: 4821", "the code they texted me is 482-913": a code or
// PIN, unless the code is named as something else (a zip, area, promo, course, error, referral ... code).
const NAMED_CODE = String.raw`(?<!\b(?:zip|postal|post|area|country|promo|promotional|discount|coupon|referral|course|class|error|status|dial|tax|product|source|job|dress|invite|invitation|gift|reference|ref|airport|naics|sic|cpt|icd|sort|swift|bank|routing|color|colour|style|item|sku|morse|qr|bar|req|requisition|position|posting|role|department|dept|cost|budget|project|program|module|unit|soc|fips|vendor|supplier|ticket|order|voucher|offer|event|building|naics|source|zip\+4)[\s-])`;
const CODE_ANY = new RegExp(String.raw`${NAMED_CODE}\b(code|pin(?: code| number)?)(\s*(?:\bis\b|=|:|#)\s*|\s+)(\d(?:(?:[ \t\u00a0\u2007\u2009\u202f]{0,8}(?:(?:\r\n|[\r\n\-\u2013\u2014])[ \t\u00a0\u2007\u2009\u202f]{0,8})?)\d){3,7})\b(?![-.\/]?\d)`, "gi");
// SLOP-5: "the pin they texted is 8812", "the otp i got is 482913": a pin or an otp, like a code, a few words before its value.
const CODE_LOOSE = new RegExp(String.raw`${NAMED_CODE}\b((?:code|pin|otp)\b[^.\n\d]{1,40}?\s(?:is|was|=|:)\s*)(\d(?:[ -]?\d){3,7})\b(?![-.\/]?\d)`, "gi");
const DATE_LIKE = /^(?:19|20)\d\d-\d\d?-\d\d?$/;
const CVV_LABELED = /\b(cvv2?|cvc2?|csc|cvn|cid)(\s*(?:code|number)?\s*(?:is|=|:)?\s*)(\d{3,4})\b/gi;
// Battery 2026-10-30 (scenarios-billing-cancel.test.ts): a card's security code by its other names ("security code is
// 123", "the 3 digits on the back are 123"), and an IBAN, were kept word for word.
const CVV_NAMED = /\b((?:card )?(?:security|verification) code|(?:three|3)[- ]digits? on the back(?: of (?:my|the) card)?)(\s*(?:is|are|=|:)?\s*)(\d{3,4})\b(?![-.\/]?\d)([ \r\n\t\u00a0\u2007\u2009\u202f]+\d{3,4}\b(?![-.\/]?\d))?/gi;
// A bare "security code" or "verification code" may be a code in two groups ("739\n201"): the second group goes too Line breaks may be \n, \r\n or \r, spaces may be no-break or thin, and dashes en or em (Greptile and review on #567). Whatever the
// first regex matched is removed, whatever follows it; a card label ("card security code", "3 digits on the back") keeps the group.
const IBAN = /\b([A-Za-z]{2}\d{2}(?:[ ]?[A-Za-z0-9]{4}){2,7}(?:[ ]?[A-Za-z0-9]{1,4})?)\b/g;
function ibanOk(raw: string) {
  const s = raw.replace(/ /g, "").toUpperCase();
  if (s.length < 15 || s.length > 34 || !/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s) || !/\d{6}/.test(s.slice(4).replace(/[A-Z]/g, ""))) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

function luhn(digits: string) {
  let sum = 0, dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d; dbl = !dbl;
  }
  return sum % 10 === 0;
}

// WO-100: while an employer's emailed code is waiting (career_situation.ts codePending), a bare 6-8 digit number is that
// code, so it is removed too ("Plaid emailed me a code, it's 482913"). Never otherwise: a bare number stays a number.
const BARE_CODE = /(?<![\d$€£.,:/#-])\b\d{6,8}\b(?![\d/-]|[.,:]\d|\s*(?:k\b|%|usd|dollars|a year|per\b|\/))/gi;
// ...and, while a code is waiting, the same code split in two 3-digit groups ("739 201", "739\n201", "739-201"; Greptile on #572).
// A sentence comma, colon or period may follow ("739 201, can you enter it?"); one before more digits may not ("3.85", "1,200").
// Not a group of a longer run: a phone number ("415 555 1234") or a date keeps its third group, so it never matches.
const SPLIT_COUNT_AFTER = /^\s*(?:users|people|employees|customers|clients|students|members|subscribers|downloads|visitors|views|followers|patients|accounts|orders|transactions|records|items|units|requests|calls|tickets|miles|km|words|lines|hours|sq|square|eur|euros?|€|gbp|£|chf|usd)\b/i;
const SPLIT_PAY_BEFORE = /\b(?:i|we|they|she|he)\s+(?:make|makes|made|earn|earns|earned)\s*$|\b(?:salary|income|revenue|budget)\s+(?:of|is|was)?\s*$/i;
const BARE_SPLIT_CODE = /(?<![\d$€£.,:/#-]|\d(?:[ \t]{1,8}|[ \t]{0,8}[\n\-][ \t]{0,8}))\b\d{3}(?:[ \t]{1,8}|[ \t]{0,8}[\n\-][ \t]{0,8})\d{3}\b(?![\d/-]|[.,:]\d|(?:[ \t]{1,8}|[ \t]{0,8}[\n\-][ \t]{0,8})\d|\s*(?:k\b|%|usd|dollars|a year|per\b|\/))/gi;
// The one form chat text takes before any redaction or hashing: line endings become "\n", no-break, thin and figure spaces and
// tabs become a space, and an en or em dash between digits a hyphen, so "739\r\n201", "739\u00a0201" and "739–201" meet the
// same rules as "739 201". chat_input.ts and channel_resume_upload.ts resumeMessage both use it, so a file's message hash
// equals the hash of the text the thread stores (Greptile and review on #567).
// Every Unicode space separator (en, em, thin, hair, ideographic ...) is a space and a zero-width space is nothing; a hyphen,
// non-breaking hyphen, figure dash, minus sign or fullwidth hyphen between digits, with or without a space either side, is a
// hyphen ("739\u2212201", "739 \u2212 201",
// "739\u2002201"; Greptile inventory, separator residuals).
export function normalizeChatText(text: string): string {
  return String(text ?? "").replace(/\r\n?/g, "\n").replace(/[\u200b\u2060\ufeff]/g, "").replace(/[^\S\n ]|[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ")
    .replace(/(\d[ ]?)[\u2010-\u2015\u2212\ufe63\uff0d](?=[ ]?\d)/g, "$1-");
}

// A code on its own line followed by a count on the next ("my code is 739201\n2 minutes ago"): the count is not part of the
// code. When the matched value spans a line break, its first line has 4+ digits, and a count word follows the rest, only the
// first line is the code (Greptile on #575, independent check of 41afa39f).
const COUNT_TAIL = /^[ \t]*(?:k\b|\+|%|years?|yrs?|months?|weeks?|days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|ago\b|roles?|jobs?|applications?|people|times|am\b|pm\b|\/)/i;
function countTail(code: string, after: string): string {
  const i = code.search(/[\r\n]/);
  if (i < 0) return "";
  const first = code.slice(0, i).replace(/\D+$/, "");
  const rest = code.slice(first.length);
  if (first.replace(/\D/g, "").length < 4 || !/^[ \t]*[\r\n]+[ \t]*[1-9]\d{0,2}$/.test(rest) || !COUNT_TAIL.test(after)) return "";
  return rest;
}
// Independent review 2026-11-13 (CLAUDE.md: no password or one-time code is stored): a value after a credential cue is removed
// whatever its characters.
//   - a pair after a login word, with words between ("my icims login so you can check: alexr / snowfall", "creds alex:sunflower",
//     "Workday login alex@x.test:hunterpass"): a "user / secret" pair needs "my"/"our" before the cue, or the colon form;
//   - "user alex pass hunterpass", "the portal login, user alex, pass kittycat": "pass" right after a user name;
//   - a PIN ("my bank PIN is 7391"), whatever names it; a one-time or verification code in letters ("2fa code is HJKLQW").
const SIGN_IN_STRICT = /\b(?:log[- ]?in|sign[- ]?in|signin|creds|credentials|password|passcode|pwd?)\b/i;
const NOT_A_PAIR_VALUE = /^(?:thanks|thank|thx|ty|cheers|best|regards|or|and|then|please|pls|call|text|phone|cell|mobile|linkedin|github|portfolio|website|site|web|personal|work|home|other|etc|same|none|either)$/i;
const CUE_PAIR = /\b(log[- ]?in|sign[- ]?in|signin|creds|credentials|user ?name)\b([^!?\n]{0,60}?)([^\s/:]+)(\s*\/\s*|:(?=[^\s/]))([^\s/]{3,})/gi;
const PASS_AFTER_USER = /(\b(?:user ?name|user|login|email|id)\s*[:=]?\s*(?!(?:can|must|should|will|may|might|could|would|to|who|that|then|and|cannot|can't|needs?|has|had|did|does|is|was)\b)\S+\s*,?\s*(?:and\s+)?)(pass(?:word)?|pwd?|pas+wor?d|pas+ord|pas+wrd|pas+owrd|pswd)(?![a-z])(\s*[:=]?\s*)("[^"\n]+"|'[^'\n]+'|[^\s,;]{3,})/gi;
// Review round 3: a value alone on the line after a label that ends its line ("2fa code\nHJKLQW", "contraseña:\nmariposa",
// "passphrase:\ncorrect horse battery staple"). The next line is the value only when it is one value-like token (a code:
// digits or capitals; a password: one token), or for a passphrase at most 6 plain words; a sentence there is kept.
const NEXT_LINE = /(^|\n)([^\n]*?(?<!\p{L})(pass ?phrase|password|passwd|passcode|pwd|pw|mot de passe|contrase[ñn]a|clave|passwort|kennwort|senha|palavra[- ]passe|pin(?: code| number)?|(?:one[- ]time|verification|2fa|mfa|otp|auth(?:entication)?|sign[- ]?in|login)[ \t]*(?:code|pin|passcode)|otp|c[óo]digo|codice)[ \t]*(?:(?<!\p{L})(?:is|est|es|ist|é|è)(?!\p{L}))?[ \t]*[:=]?[ \t]*\n[ \t]*)([^\n]*[^\n \t])(?=[ \t]*(?:\n|$))/giu;
function nextLineValue(cue: string, v: string): "password" | "code" | null {
  if (v.startsWith("[")) return null;
  if (/^pass ?phrase$/i.test(cue)) return /^[\p{L}\d'-]+(?:[ \t]+[\p{L}\d'-]+){0,5}$/u.test(v) && !/^(?:not|too|wrong|forgot|i|i'm|i've|it|my|we|you|can|please|what|how|why|the|a)$/i.test(v.split(/\s+/)[0]) ? "password" : null;
  if (/\s/.test(v)) return null;
  if (/pin|code|otp|c[óo]digo|codice/i.test(cue)) return /^[A-Za-z0-9-]{4,12}$/.test(v) && (/\d/.test(v) || /^[A-Z0-9-]+$/.test(v)) ? "code" : null;
  return /^\S{3,64}$/.test(v) && !quiet(v) && !/^https?:/i.test(v) ? "password" : null;
}
const PIN_ANY = /\b(pin(?: code| number)?)([ \t]*(?:\bis\b|=|:)[ \t]*)([^\s,;]*\d[^\s,;]*)/gi;
// Review round 2 (#825): "log in with alex and hunter2"; the same cues in Spanish, French, German, Portuguese and Italian
// ("mot de passe : papillon", "mein Passwort ist Schmetterling", "código: 739201"); two product names are no pair.
const WITH_AND = /\b((?:log[- ]?in|sign[- ]?in)[ \t]+(?:with|using|as)[ \t]+)(\S+)([ \t]+and[ \t]+)(\S{3,})/gi;
const FOREIGN_PW = /\b(mot de passe|contrase[ñn]a|clave|passwort|kennwort|senha|palavra[- ]passe|password)([ \t]*(?:(?<!\p{L})(?:est|es|ist|é|è|era|war)(?!\p{L})[ \t]*:?|[:=])[ \t]*)(\S{3,})/giu;
const FOREIGN_CODE = /(c[óo]digo|codice|\bcode(?=[ \t]+est\b))([ \t]*(?:(?<!\p{L})(?:est|es|é|è)(?!\p{L})[ \t]*:?|[:=])[ \t]*)(\d(?:[ -]?\d){3,7})\b/giu;
const NOT_A_FOREIGN_VALUE = /^(?:incorrect[oa]?|incorrecte|falsch|errad[oa]|sbagliat[oa]|oubli[ée]e?|olvidad[oa]|vergessen|caducad[oa]|expir[ée]e?|abgelaufen|scadut[oa]|nuev[oa]|nouveau|neu|nov[oa]|nuov[oa])$/i;
const PRODUCT = /^(?:workday|taleo|greenhouse|lever|icims|successfactors|smartrecruiters|jobvite|ashby|bamboohr|indeed|linkedin|handshake|google|microsoft|okta|both)$/i;
const productPair = (u: string, v: string) => [u, v].some((x) => PRODUCT.test(x.replace(/[.,!?;:]+$/, ""))) || (/^[A-Z]{2,5}$/.test(u) && /^[A-Z]{2,5}[.,;]*$/.test(v));
const CODE_WORDS = /\b((?:one[- ]time|verification|2fa|mfa|otp|auth(?:entication)?)[ \t]*(?:code|pin|passcode)?|(?:sign[- ]?in|login)[ \t]*(?:code|pin|passcode))([ \t]*(?:\bis\b|=|:)[ \t]*)([A-Za-z0-9-]{4,12})\b(?![.\/]\w|[ \t]*\/)/gi;
const quiet = (v: string) => { const w = v.replace(/[.,!?;:]+$/, ""); return v.startsWith("[") || NOT_A_PASSWORD.test(w) || NOT_A_BARE_PASSWORD.test(w) || NOT_A_PAIR_VALUE.test(w) || /^[a-z]+(?:ed|ing)$/.test(w); };
function redactCredentialCues(t: string, removed: Set<Redaction["removed"][number]>): string {
  t = t.replace(CUE_PAIR, (m, cue: string, gap: string, user: string, sep: string, value: string, at: number, all: string) => {
    const colon = sep === ":", email = user.includes("@");
    if (quiet(value) || value.includes("@") || /^\d+$/.test(user) || /^\d+[.,!?;]*$/.test(value) || [user, value.replace(/[.,!?;]+$/, "")].some((x) => SIGN_IN_WAY.test(x) || /^(?:android|ios|web|mobile|desktop|https?)$/i.test(x))) return m;
    if (productPair(user, value)) return m;
    if (!email && !(colon ? gap.length <= 15 : /^\s*(?:[:=\-–—]|\bis\b|\bare\b)\s*$/.test(gap) || /\b(?:my|our|mine)\b/i.test(all.slice(Math.max(0, at - 30), at)))) return m;
    if (!email && !colon && /\.[a-z]{2,}/i.test(value)) return m;
    removed.add("password"); return `${cue}${gap}${user}${sep}[password removed]`;
  });
  t = t.replace(PASS_AFTER_USER, (m, lead: string, label: string, sep: string, value: string) => {
    if (quiet(value)) return m;
    removed.add("password"); return `${lead}${label}${sep}[password removed]`;
  });
  t = t.replace(WITH_AND, (m, lead: string, user: string, and: string, value: string) => {
    if (quiet(value) || SIGN_IN_WAY.test(user) || productPair(user, value)) return m;
    removed.add("password"); return `${lead}${user}${and}[password removed]`;
  });
  t = t.replace(FOREIGN_PW, (m, label: string, sep: string, value: string) => { if (quiet(value) || NOT_A_FOREIGN_VALUE.test(value.replace(/[.,!?;:]+$/, ""))) return m; removed.add("password"); return `${label}${sep}[password removed]`; });
  t = t.replace(FOREIGN_CODE, (_m, label: string, sep: string) => { removed.add("code"); return `${label}${sep}[code removed]`; });
  t = t.replace(NEXT_LINE, (m, start: string, lead: string, cue: string, value: string) => {
    const kind = nextLineValue(cue, value);
    if (!kind) return m;
    removed.add(kind); return `${start}${lead}[${kind} removed]`;
  });
  t = t.replace(PIN_ANY, (m, label: string, sep: string, value: string) => { if (quiet(value)) return m; removed.add("code"); return `${label}${sep}[code removed]`; });
  t = t.replace(CODE_WORDS, (m, label: string, sep: string, value: string) => { if (quiet(value) || /^(?:here|sent|below|attached|coming|wrong)$/i.test(value)) return m; removed.add("code"); return `${label}${sep}[code removed]`; });
  return t;
}
export function redactIdentity(input: string, o: { codePending?: boolean } = {}): Redaction {
  const removed = new Set<Redaction["removed"][number]>();
  let t = String(input ?? "");
  t = t.replace(SSN_LABELED, (_m, label, sep) => { removed.add("ssn"); return `${label}${sep}[SSN removed]`; });
  t = t.replace(SSN_SHAPED, () => { removed.add("ssn"); return "[SSN removed]"; });
  // An order, confirmation or tracking number is a reference, not a card, even when its digits happen to pass Luhn.
  t = t.replace(CARD_CANDIDATE, (m, at: number, all: string) => { const d = m.replace(/\D/g, ""); if (d.length < 13 || d.length > 19 || !luhn(d) || REFERENCE_BEFORE.test(all.slice(Math.max(0, at - 30), at))) return m; removed.add("card"); return "[card number removed]"; });
  t = t.replace(CARD_LABELED, (_m, label, sep) => { removed.add("card"); return `${label}${sep}[card number removed]`; });
  t = t.replace(ACCOUNT_LABELED, (_m, label, sep) => { removed.add("account"); return `${label}${sep}[number removed]`; });
  // A passphrase is the whole clause after its label ("passphrase: correct horse battery staple"; review round 2, #825).
  t = t.replace(PASSPHRASE, (m, label: string, sep: string, value: string) => { if (/^\S+$/.test(value) ? NOT_A_PASSWORD.test(value) : /^(?:not|too|the|a|an|my|same|case|different|new|old|long|short|still|now)$/i.test(value.split(/\s+/)[0])) return m; removed.add("password"); return `${label}${sep}[password removed]`; });
  t = t.replace(PASSWORD_LABELED, (m, label, sep, value: string) => {
    if (NOT_A_PASSWORD.test(value.replace(/[.,!?;]+$/, "")) || value.startsWith("[")) return m;
    removed.add("password"); return `${label}${sep}[password removed]`;
  });
  t = t.replace(PASSWORD_LOOSE, (m, lead, value: string) => { if (value.startsWith("[")) return m; removed.add("password"); return `${lead}[password removed]`; });
  const pw = (m: string, lead: string, value: string) => {
    if (value.startsWith("[") || NOT_A_PASSWORD.test(value.replace(/[.,!?;]+$/, ""))) return m;
    removed.add("password"); return `${lead}[password removed]`;
  };
  t = t.replace(PASSWORD_SEP, (m, lead: string, value: string, at: number, all: string) => {
    if (/^pass/i.test(lead) && !/[\d!@#$%^&*_+=?~]/.test(value.replace(/^[^\w]+/, "").replace(/[.,!?;:]+$/, ""))
      && !SIGN_IN_NEAR.test(all.slice(Math.max(0, at - 40), at)) && !/^\s*(?:(?:ok|okay|fyi|btw|and|my)[\s,:]+)*$/i.test(all.slice(0, at))) return m;
    return pw(m, lead, value);
  }).replace(PASSWORD_FOR, pw);
  t = t.replace(VALUE_THEN_LABEL, (m, verb: string, sp: string, value: string) => { if (value.startsWith("[") || /^https?:/i.test(value) || value.includes("@")) return m; removed.add("password"); return `${verb}${sp}[password removed]`; });
  t = t.replace(USE_TO_SIGN_IN, (m, verb: string, sp: string, value: string) => { if (value.startsWith("[") || /^https?:/i.test(value) || value.includes("@")) return m; removed.add("password"); return `${verb}${sp}[password removed]`; });
  t = t.replace(SHORT_PAIR, (m, lead: string, value: string) => { if (value.startsWith("[")) return m; removed.add("password"); return `${lead}[password removed]`; });
  t = t.replace(CODE_SPELLED, (_m, lead: string) => { removed.add("code"); return `${lead}[code removed]`; });
  t = t.replace(SECURITY_ANSWER, (m, lead: string, value: string) => { if (value.startsWith("[") || NOT_AN_ANSWER.test(value)) return m; removed.add("password"); return `${lead}[security answer removed]`; });
  t = t.replace(BARE_SHORT, (m, lead: string, value: string, tail: string) => {
    const w = value.replace(/[.,!?;:]+$/, "");
    // A number after "passcode" is a code: the code rules below name it so (scenarios-secrets).
    if (/^[\d-]+$/.test(w)) return m;
    if (value.startsWith("[") || NOT_A_PASSWORD.test(w) || NOT_A_BARE_PASSWORD.test(w) || /^(?:manager|managers|reset|help|change|recovery|policy|field|please|pls|plz|again|issue|issues|problem|problems|expired|forgot|forgotten|question|hint|requirements?)$/i.test(w)) return m;
    removed.add("password"); return `${lead}[password removed]${tail}`;
  });
  t = t.replace(MY_PASS, (m, label: string, sep: string, value: string) => { if (value.startsWith("[") || NOT_A_PASS_OWNER.test(label) || NOT_A_PASSWORD.test(value.replace(/[.,!?;]+$/, ""))) return m; removed.add("password"); return `${label}${sep}[password removed]`; });
  t = t.replace(PASSWORD_AS, (m, verb, sp, value: string) => { if (value.startsWith("[")) return m; removed.add("password"); return `${verb}${sp}[password removed]`; });
  t = t.replace(SIGN_IN_PAIR, (m, label, gap, user: string, value: string) => {
    // A date or a fraction ("my login from 10/29") is no sign-in pair.
    const u = user.replace(/\s*\/\s*$/, "");
    if (value.startsWith("[") || /^\d+$/.test(u) && /^\d+[.,!?;]*$/.test(value) || /^https?$/i.test(u)) return m;
    // "sign in with SSO / SAML", "sign in with Google / Apple": ways to sign in, not a user name and password.
    if (/with$/i.test(label) && [u, value.replace(/[.,!?;]+$/, "")].some((x) => SIGN_IN_WAY.test(x))) return m;
    if (productPair(u, value)) return m; // "Login: Workday / Taleo", "creds: CPA / CFA" (review round 2, #825)
    removed.add("password"); return `${label}${gap}${user}[password removed]`;
  });
  // D-066 (P14 probe, tests/architect/behavior-guide-suite.test.ts): an email and a value after a slash, in a message that names a
  // login ("here's my workday login so you can check it: alex@x.test / x"), is a sign-in pair even when words stand between the
  // label and the colon; SIGN_IN_PAIR reads only "login is" / "login for the portal:". The email stays; the value goes.
  // Independent review 2026-11-13: a value with no digit or symbol ("alex@x.test / hunterpass") is a password too when a
  // login, sign-in, credentials or password word is in the message; a sign-off or a web address is not.
  const strictCue = SIGN_IN_STRICT.test(t);
  if (SIGN_IN_WORD.test(t)) t = t.replace(EMAIL_PAIR, (m, user: string, value: string) => {
    if (value.startsWith("[") || value.includes("@")) return m;
    if (!/[\d!@#$%^&*_+=?~-]/.test(value) && (!strictCue || NOT_A_PAIR_VALUE.test(value.replace(/[.,!?;:]+$/, "")) || /\.[a-z]{2,}/i.test(value))) return m;
    removed.add("password"); return `${user}[password removed]`;
  });
  t = t.replace(CODE_LABELED, (m, label, sep, code: string, at: number, all: string) => { removed.add("code"); return `${label}${sep}[code removed]${countTail(code, all.slice(at + m.length))}`; });
  t = t.replace(CODE_ANY, (m, label, sep, code: string, at: number, all: string) => { if (DATE_LIKE.test(code)) return m; removed.add("code"); return `${label}${sep}[code removed]${countTail(code, all.slice(at + m.length))}`; });
  t = t.replace(CODE_LOOSE, (m, lead, code: string) => { if (DATE_LIKE.test(code)) return m; removed.add("code"); return `${lead}[code removed]`; });
  t = redactCredentialCues(t, removed);
  t = t.replace(PASSWORD_BARE, (m, label, sp, value: string, at: number, all: string) => {
    const word = value.replace(/[.,!?;:]+$/, "");
    if (value.startsWith("[") || /[<>]/.test(value) || /^(?:is|was|=|:|-|–|—)$/.test(word) || NOT_A_BARE_PASSWORD.test(word) || NOT_A_PASSWORD.test(word)) return m;
    const strong = /[\d!@#$%^&*_+=?~]/.test(word.replace(/^[^\w]+/, ""));
    // "pw x" and "pwd x" are always a password; "password x" when x looks like one or a sign-in label is beside it.
    if (!strong && !/^pwd?$/i.test(label) && !SIGN_IN_NEAR.test(all.slice(Math.max(0, at - 40), at))) return m;
    removed.add("password"); return `${label}${sp}[password removed]`;
  });
  t = t.replace(CVV_LABELED, (_m, label, sep) => { removed.add("card"); return `${label}${sep}[security code removed]`; });
  t = t.replace(CVV_NAMED, (_m, label: string, sep, _digits, more?: string) => { removed.add("card"); return `${label}${sep}[security code removed]${more && /card|digit/i.test(label) ? more : ""}`; });
  t = t.replace(IBAN, (m) => { if (!ibanOk(m)) return m; removed.add("account"); return "[number removed]"; });
  if (o.codePending) t = t.replace(BARE_CODE, () => { removed.add("code"); return "[code removed]"; });
  // A spaced figure that is a count or pay ("120 000 users", "I make 120 000") is not a code (review of d3fd6027).
  if (o.codePending) t = t.replace(BARE_SPLIT_CODE, (m: string, off: number, all: string) => {
    if (SPLIT_COUNT_AFTER.test(all.slice(off + m.length)) || SPLIT_PAY_BEFORE.test(all.slice(0, off))) return m;
    removed.add("code"); return "[code removed]";
  });
  t = t.replace(KEY_SHAPED, () => { removed.add("key"); return "[key removed]"; });
  return { text: t, removed: [...removed] };
}

// ADVERSARIAL ROUND 2 (2026-10-30): a password or code split across two messages ("my workday password is", then
// "Tr0ub4dor99!") was stored and shown word for word: the second message carries no label. A message that ends on a
// password or code label with nothing after it ("... password is", "password:", "the code they texted me is") makes
// the very next message's lone value that secret: one token (no spaces) after a password label, a 4 to 8 digit code
// (or a short letters-and-digits code) after a code label. Anything else (a sentence, a question, "ok") stays as typed.
const LEAD_PW_WORD = "(?:password|passcode|passwd|pass\\s?word|pwd|pw|credentials?|creds)";
const CODE_WORD = "(?:code|otp|2fa|mfa|pin)";
const lead = (w: string) => new RegExp(`\\b${w}\\b[^.!?\\n]{0,40}?(?:\\s(?:is|are|was|will be)\\s*[:=\\-–—]?|\\s*[:=])\\s*$`, "i");
const LEAD_PASSWORD = lead(LEAD_PW_WORD), LEAD_CODE = lead(CODE_WORD);
export type SecretLead = "password" | "code";
const NOT_A_SIGN_IN_CODE = /\b(?:zip|postal|post|area|promo|promotional|coupon|discount|gift|referral|course|class|error|status|country|dial|source|dress|tax|job|reference|ref|bar|qr|airport|product|tracking)\s+code\b/i;
export function secretLeadIn(text: string): SecretLead | null {
  const t = String(text ?? "").trim();
  if (!t || t.length > 200) return null;
  // A zip, promo, course or error code is a number to keep, never a sign-in code.
  if (LEAD_CODE.test(t) && !/\b(?:password|passwd|passcode|pwd|pw)\b/i.test(t)) return NOT_A_SIGN_IN_CODE.test(t) ? null : "code";
  return LEAD_PASSWORD.test(t) ? "password" : null;
}
// Words a person sends after a label instead of the value ("wait", "nvm", "actually no"): never taken for one.
const NOT_A_VALUE = /^(?:ok(?:ay)?|k|yes|yeah|yep|no|nope|nah|wait|nvm|nevermind|sorry|thanks|thx|lol|hi|hello|hey|help|stop|cancel|why|what|huh|hmm+|idk|later|actually|nothing|none|skip|done|\?+|!+|\.+)[.!?]*$/i;
export function looksLikePendingSecret(text: string, kind: SecretLead): boolean {
  const t = String(text ?? "").trim();
  if (!t || NOT_A_VALUE.test(t)) return false;
  if (kind === "code") return /^\d(?:[ -]?\d){3,7}$/.test(t) || (/^\S{4,16}$/.test(t) && /\d/.test(t));
  return /^\S{4,64}$/.test(t) && !/^https?:\/\//i.test(t);
}
export function redactPending(text: string, kind: SecretLead): Redaction | null {
  if (!looksLikePendingSecret(text, kind)) return null;
  return { text: kind === "code" ? "[code removed]" : "[password removed]", removed: [kind] };
}

const NAMES = { ssn: "Social Security number", card: "card number", account: "account number", password: "password", code: "one-time code", key: "key or token" } as const;
export function redactionNote(removed: Redaction["removed"]): string | null {
  if (!removed.length) return null;
  const what = removed.map((r) => NAMES[r]);
  const list = what.length === 1 ? what[0] : `${what.slice(0, -1).join(", ")} and ${what[what.length - 1]}`;
  // A password or code also gets the way it should go: never in a message, only on the company's own page or the secure link.
  const how = removed.some((r) => r === "password" || r === "code") ? " Never send passwords or codes in a message: you sign in yourself on the company's own page, and anything else sensitive goes on Trainee's secure link." : "";
  return `(I removed the ${list} from your message and didn't keep it. Trainee never needs it here.)${how}`;
}
