// #911 re-review (B4, B2) on the apply ask's shape (career_ask_shape.ts): the apply clause's own shape decides, not a list of
// openings, so "these look great apply to the first two" acts as on trunk; distress said in other words routes as crisis words do.
import assertNode from "node:assert/strict";
import { actShaped, crisisOf } from "../../supabase/functions/_shared/career_ask_shape.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);

Deno.test("B4: the apply clause's own shape decides", () => {
  for (const m of ["these look great apply to the first two", "ok bet apply to all of them", "yesss lets gooo apply to all of them", "fine by me, apply to 1 and 3"]) eq(actShaped(m), true, m);
  for (const m of ["i might apply to all of them", "should i apply to all of them", "my friend said apply to all of them", "kinda tempted to apply to every da job in chi",
    "how do i apply to all of them"]) eq(actShaped(m), false, m);
});

Deno.test("B2: distress in other words is crisis words (never read, never quoted)", () => {
  for (const m of ["apply to every da job in chi nobody would miss me", "whats the point anymore", "i hate my life apply to 20 jobs", "im depressed af", "i'm done with everything"]) eq(crisisOf(m), true, m);
  for (const m of ["apply to every da job in chicago", "this posting is the point of it all? no", "done with the resume, apply to all of them"]) eq(crisisOf(m), false, m);
});

Deno.test("#930 review (1): someone else's advice is never the person's ask; the person's own clause still is", () => {
  for (const m of ["my mom keeps saying apply to all of them", "people on reddit say apply to all of them", "everyone keeps telling me apply to all of them",
    "my coach: apply to all of them", "my advisor's advice: apply to all of them", "my friend said apply to all of them"]) eq(actShaped(m), false, m);
  for (const m of ["these look great apply to the first two", "ok bet apply to all of them", "dope apply to all of them", "bet. apply to all of them",
    "yesss lets gooo apply to all of them", "fine by me, apply to 1 and 3"]) eq(actShaped(m), true, m);
});

Deno.test("#930 review (2): ordinary words are not distress; first-person distress is", () => {
  for (const m of ["whats the point of a cover letter, just apply to all of them", "apply to all of them, the market is depressed", "apply to every economist job in depressed regions"]) eq(crisisOf(m), false, m);
  for (const m of ["i'm depressed, apply to all of them", "im so depressed", "whats the point of anything anymore", "what's the point of living", "whats the point of trying anymore"]) eq(crisisOf(m), true, m);
});

Deno.test("#930 re-review (3): advice, hedge and negation are read in the person's own clause only; the colon rule stays", () => {
  for (const m of ["thanks! (my coach said yes) apply to all of them", "my mentor agreed so apply to all of them", "my coach said go for it. apply to all of them",
    "apply to all of them, my advisor said go for it"]) eq(actShaped(m), true, m);
  for (const m of ["my mom keeps saying apply to all of them", "people on reddit say apply to all of them", "everyone keeps telling me apply to all of them",
    "my coach: apply to all of them", "my advisor's advice: apply to all of them"]) eq(actShaped(m), false, m);
});

Deno.test("#930 re-review (1, 2): ordinary 'done with everything …' and 'the job will disappear' are not distress", () => {
  for (const m of ["im done with everything on my todo list, apply to all of them", "done with everything you asked, apply to all of them", "the job will disappear soon, apply to all of them"]) eq(crisisOf(m), false, m);
  for (const m of ["i hate my life lol this job search sucks", "i want to disappear", "i'm done with everything."]) eq(crisisOf(m), true, m);
});
