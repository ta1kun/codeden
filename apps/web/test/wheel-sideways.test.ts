import { describe, expect, it } from "vitest";
import { wheelToSideways } from "@/lib/wheel-sideways";

// A row 100px wide with 300px of chips: it can scroll 0..200.
const row = (scrollLeft: number) => ({ scrollLeft, scrollWidth: 300, clientWidth: 100 });
const wheel = (deltaY: number, more: Partial<WheelEvent> = {}) => ({
  deltaX: 0,
  deltaY,
  deltaMode: 0,
  ctrlKey: false,
  ...more,
});

describe("wheelToSideways", () => {
  it("moves the row by a vertical wheel turn while it can still move that way", () => {
    expect(wheelToSideways(wheel(40), row(0))).toBe(40);
    expect(wheelToSideways(wheel(-40), row(120))).toBe(-40);
  });

  it("lets the event through at the end it would move towards, so the chat scrolls", () => {
    expect(wheelToSideways(wheel(40), row(200))).toBeNull();
    expect(wheelToSideways(wheel(40), row(199.6))).toBeNull();
    expect(wheelToSideways(wheel(-40), row(0))).toBeNull();
    expect(wheelToSideways(wheel(40), { scrollLeft: 0, scrollWidth: 100, clientWidth: 100 })).toBe(
      null,
    );
  });

  it("leaves horizontal gestures and pinch zoom alone", () => {
    expect(wheelToSideways(wheel(10, { deltaX: 30 }), row(50))).toBeNull();
    expect(wheelToSideways(wheel(40, { ctrlKey: true }), row(50))).toBeNull();
  });

  it("converts lines and pages to pixels", () => {
    expect(wheelToSideways(wheel(3, { deltaMode: 1 }), row(0))).toBe(48);
    expect(wheelToSideways(wheel(1, { deltaMode: 2 }), row(0))).toBe(100);
  });
});
