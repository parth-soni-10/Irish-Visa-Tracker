import assert from "node:assert/strict";
import { test } from "node:test";

import { buildOutreachPacket } from "../tools/outreach-packet.mjs";

test("the monthly outreach packet uses the report figures and keeps pitches distinct", async () => {
  const packet = await buildOutreachPacket({ month: "2026-11" });
  assert.equal(packet.month, "2026-11");
  assert.equal(packet.targets.length, 6);
  assert.equal(new Set(packet.targets.map((target) => target.finding)).size, packet.targets.length);
  assert.ok(packet.targets.every((target) => target.status === "draft"));
  assert.ok(packet.summary.includes(packet.total.toLocaleString("en-IE")));
  assert.match(packet.markdown, /Draft only\. Nothing here has been sent\./);
  assert.match(packet.markdown, /One email per recipient/);
  assert.match(packet.markdown, /press#student-newsrooms/);
  assert.match(packet.markdown, /soni\.soni\.parth@gmail\.com/);
  assert.match(packet.markdown, /https:\/\/www\.rte\.ie\//);
  assert.match(packet.markdown, /https:\/\/thementorscircle\.com\//);
  assert.match(packet.markdown, /No reply is needed if it does not fit\./);
  assert.match(packet.markdown, /\| Target \| Status \| Page \|/);
});

test("the packet refuses a month with no dated decisions", async () => {
  await assert.rejects(
    () => buildOutreachPacket({ month: "1999-01" }),
    /No dated decisions are available/,
  );
});
