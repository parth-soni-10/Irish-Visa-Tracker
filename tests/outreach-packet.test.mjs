import assert from "node:assert/strict";
import { test } from "node:test";

import { buildOutreachPacket } from "../tools/ops/outreach-packet.mjs";

test("the monthly outreach packet uses the report figures and keeps pitches distinct (+1 more)", async () => {
  await (async () => {
  const packet = await buildOutreachPacket({ month: "2026-11" });
  assert.equal(packet.month, "2026-11");
  assert.ok(packet.targets.length >= 6);
  assert.equal(new Set(packet.targets.map((target) => target.finding)).size, packet.targets.length);
  assert.ok(packet.targets.every((target) => ["draft", "not_contacted"].includes(target.status)));
  const kinds = new Set(packet.targets.map((target) => target.kind));
  for (const kind of ["university", "solicitor", "community", "media"]) {
    assert.ok(kinds.has(kind), `packet is missing a ${kind} target`);
  }
  assert.ok(packet.summary.includes(packet.total.toLocaleString("en-IE")));
  assert.match(packet.markdown, /Draft only\. Nothing here has been sent\./);
  assert.match(packet.markdown, /One email per recipient/);
  assert.match(packet.markdown, /press#student-newsrooms/);
  assert.match(packet.markdown, /soni\.soni\.parth@gmail\.com/);
  assert.match(packet.markdown, /https:\/\/www\.rte\.ie\//);
  assert.match(packet.markdown, /https:\/\/thementorscircle\.com\//);
  assert.match(packet.markdown, /No reply is needed if it does not fit\./);
  assert.match(packet.markdown, /\| Target \| Status \| Page \|/);
})();
  await (async () => {
  await assert.rejects(
    () => buildOutreachPacket({ month: "1999-01" }),
    /No dated decisions are available/,
  );
})();
});
