// Fork (context meter): `SessionSnapshot.usage`, kept out of upstream's api.test.ts.
import { describe, expect, it } from "vitest";
import { SessionSnapshot } from "../src";
import { sampleSession } from "./fixtures";

function roundTrip(value: unknown): SessionSnapshot {
  const first = SessionSnapshot.parse(value);
  const second = SessionSnapshot.parse(JSON.parse(JSON.stringify(first)));
  expect(second).toEqual(first);
  return second;
}

describe("SessionSnapshot.usage", () => {
  it("carries the stored usage, so the context meter shows on load; absent from older servers", () => {
    const snapshot = { seq: 3, session: sampleSession, threads: [], turns: [], items: [] };
    expect(roundTrip(snapshot).usage).toBeUndefined();
    const usage = { contextTokens: 84_000, contextWindow: 200_000, inputTokens: 12 };
    expect(roundTrip({ ...snapshot, usage }).usage).toEqual(usage);
    expect(roundTrip({ ...snapshot, usage: null }).usage).toBeNull();
  });
});
