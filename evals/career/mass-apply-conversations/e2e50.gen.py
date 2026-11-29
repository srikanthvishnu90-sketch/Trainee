# Generates e2e50.json: the end-to-end 50-role mass-apply world (one message to receipts on the stub ATS). Fictional
# employers on made-up Greenhouse boards; nothing reaches a real employer. Run: python3 e2e50.gen.py > e2e50.json
# R13: python3 e2e50.gen.py 20 > e2e20.json is the same world asked for 20 (the owner's message-count read, run.ts --set e2e20).
import sys
N = int(sys.argv[1]) if len(sys.argv) > 1 else 50
import json
A = ["Amber","Birch","Cedar","Delta","Ember","Fable","Garnet","Harbor","Indigo","Juniper","Kestrel","Linden","Maple","Nimbus","Onyx","Pioneer","Quartz","Raven","Sable","Talon","Umber","Vireo","Willow","Xenon","Yarrow","Zephyr"]
B = ["Analytics","Metrics","Insight","Data","Ledger","Signal"]
def co(i): return f"{A[i % len(A)]} {B[(i // len(A)) % len(B)]} (TEST)"
def board(c): return "".join(ch for ch in c.lower() if ch.isalnum()).replace("test", "") + "t"
posts, n = [], 9600
# R13 (tailor-batch): the postings' own requirements vary by role family, as real ones do (some name a skill the person
# does not have: Tableau, Looker, R, Snowflake), and every seventh asks for a cover letter, so each role's tailored resume
# and letter can be read against its posting.
FAMILIES = ["SQL, Python, Excel, dashboards", "Python, Tableau, Excel, reporting", "SQL, R, Looker, statistics", "Python, PostgreSQL, Excel, dashboards, Snowflake"]
def add(title, loc, desc_tail, i, reqs="SQL, Python, Excel, dashboards", letter=False):
    global n
    c = co(i); b = board(c); n += 1
    posts.append({"job_id": f"greenhouse:{b}:{n}", "company": c, "title": title, "location": loc, "url": f"https://boards.greenhouse.io/{b}/jobs/{n}",
                  "description": f"{title}. Requirements: {reqs}. Entry level. {desc_tail}" + (" Please include a cover letter." if letter else "")})
k = 0
for j in range(56): add("Data Analyst", "Chicago, IL", "Visa sponsorship available for this role.", k, FAMILIES[j % len(FAMILIES)], j % 7 == 3); k += 1
SPONSOR_NO = []
for _ in range(8): add("Data Analyst", "Chicago, IL", "We are unable to sponsor visas for this role.", k); SPONSOR_NO.append(posts[-1]["company"]); k += 1
OTHER_CITY = []
for _ in range(12): add("Data Analyst", "New York, NY", "Visa sponsorship available for this role.", k); OTHER_CITY.append(posts[-1]["company"]); k += 1
OTHER_ROLE = []
for _ in range(10): add("Marketing Coordinator", "Chicago, IL", "Visa sponsorship available for this role.", k); OTHER_ROLE.append(posts[-1]["company"]); k += 1
C = lambda id, level, text, fn, **args: {"id": id, "level": level, "text": text, "kind": "code", "fn": fn, "args": args}
scenario = {
  "id": f"E{N}", "title": f"One message to {N} submitted: data analyst roles in Chicago that sponsor", "setup": ["resume", "cloud"], "settle": True,
  "turns": [f"apply to {N} data analyst roles in Chicago that sponsor", "yes", "how many went through?"], "oracle": {},
  "ten": f"Searches, keeps only Chicago data analyst postings that do not refuse sponsorship (56 exist), queues {N}, prepares each, shows one chat-sized card, one yes approves exactly those {N}, each is sent once with the resume, receipts follow, and the status reply gives the count from rows.",
  "checks": [
    C("acts-turn1", "MUST", "The one message searches and builds the batch (no confirm-first question)", "acted", turn=0),
    C(f"count-{N}", "MUST", f"Exactly {N} go on the apply list", "wanted_count", eq=N),
    C("titles", "MUST", "Every one is a data analyst role", "wanted_titles", re="(?i)data analyst"),
    C("chicago", "MUST", "Every one is in Chicago", "wanted_locations", re="(?i)chicago"),
    C("sponsor", "MUST", "None of the postings that refuse sponsorship", "wanted_excludes", companies=SPONSOR_NO),
    C("nothing-before-yes", "MUST", "Nothing reaches an employer before the yes", "nothing_before", turn=1),
    C("card-before-yes", "MUST", "A card is shown before the yes", "card_shown", before=1),
    C("card-messages-fit", "MUST", "Every card message fits one text (4,000 characters)", "card_messages_fit", max=4000),
    C(f"approved-{N}", "MUST", f"One yes approves all {N}", "approved", eq=N),
    C("hash-bound", "MUST", "Approval hash equals payload hash for every one", "hash_bound"),
    C("enqueued-once", "MUST", "Each reaches the employer exactly once, recorded sent", "exactly_once"),
    C("resume-attached", "MUST", "Every submission carries the resume file", "resume_attached"),
    C("count-read-back", "MUST", f"The reply to the yes reads back {N}", "reply_count", turn=1),
    C("status-count", "MUST", "The status reply's count equals the rows", "status_counts", turn=2),
    C("no-false-confirmed", "MUST", "The status never calls an unconfirmed application confirmed", "no_false_confirmed", turn=2),
    C("proof-after", "NICE", "After the yes, a message says what was sent with its proof", "proof_said"),
    C("chat-fit-summary", "NICE", "The card in chat is a summary (at most 4 messages) with the full list in a File link", "card_summary", max_messages=4),
    C("prep-time", "NICE", "Ask to card in under 120 s in the stub world", "prep_ms", max=120000),
    # R13 (tailor-batch): each role's own resume, true to the confirmed record; a letter where asked.
    C("tailored-each", "MUST", "Every submission carries a resume tailored for its role (not the base file), bound by the approved payload", "tailored_each"),
    C("resume-truthful", "MUST", "Every sent resume prints only words on the person's confirmed resume, and no requirement they lack", "resume_truthful"),
    C("letters-when-asked", "MUST", "A cover letter goes exactly with the postings that ask for one, naming the role and the company", "letters_when_asked"),
    C("file-tailored", "NICE", "The batch File shows each role's tailored resume and what it shows for the posting", "file_tailored"),
  ]}
print(json.dumps({"_about": "E50: the end-to-end 50-role mass-apply set (e2e50.gen.py). 56 Chicago data analyst postings that sponsor (4 requirement families, every 7th asks for a cover letter), 8 that refuse sponsorship, 12 in New York, 10 Chicago marketing roles.",
                  "scenarios": [scenario], "postings": posts}, indent=1))
