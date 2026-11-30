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
