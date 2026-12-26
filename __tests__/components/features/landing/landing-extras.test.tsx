import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  countValue,
  magneticShift,
  Words,
} from "#/components/features/landing/landing-extras";
import { visibleLineCount } from "#/components/features/landing/hero-console";
import { pointerOffset } from "#/components/features/landing/use-tilt";
import { LandingFaq } from "#/components/features/landing/landing-faq";

const BOX = { left: 0, top: 0, width: 200, height: 100 };

describe("visibleLineCount", () => {
  it("adds one line per step and holds the full log before it restarts", () => {
    // 3 lines, 100ms each, 300ms hold: a cycle of 600ms.
    expect(visibleLineCount(0, 3, 100, 300)).toBe(0);
    expect(visibleLineCount(100, 3, 100, 300)).toBe(1);
    expect(visibleLineCount(250, 3, 100, 300)).toBe(2);
    expect(visibleLineCount(350, 3, 100, 300)).toBe(3);
    expect(visibleLineCount(590, 3, 100, 300)).toBe(3);
    expect(visibleLineCount(600, 3, 100, 300)).toBe(0);
  });

  it("is zero for an empty log", () => {
    expect(visibleLineCount(1000, 0, 100, 300)).toBe(0);
  });
});

describe("countValue", () => {
  it("runs from 0 to the target and never past it", () => {
    expect(countValue(256, 0)).toBe(0);
    expect(countValue(256, 1)).toBe(256);
    expect(countValue(256, 2)).toBe(256);
    expect(countValue(256, -1)).toBe(0);
  });

  it("eases out, so it is past half-way at half the time", () => {
    expect(countValue(100, 0.5)).toBeGreaterThan(50);
  });
});

describe("magneticShift", () => {
  it("is zero at the centre and reaches the limit at the edge", () => {
    expect(magneticShift(BOX, 100, 50, 7)).toEqual({ x: 0, y: 0 });
    expect(magneticShift(BOX, 200, 100, 7)).toEqual({ x: 7, y: 7 });
    expect(magneticShift(BOX, -50, -50, 7)).toEqual({ x: -7, y: -7 });
  });
});

describe("pointerOffset", () => {
  it("maps the card to -1..1 and clamps outside it", () => {
    expect(pointerOffset(BOX, 0, 0)).toEqual({ x: -1, y: -1 });
    expect(pointerOffset(BOX, 100, 50)).toEqual({ x: 0, y: 0 });
    expect(pointerOffset(BOX, 9999, 9999)).toEqual({ x: 1, y: 1 });
  });
});

describe("Words", () => {
  it("wraps each word and staggers its delay", () => {
    const { container } = render(<Words text="one two three" base={2} />);
    const words = container.querySelectorAll(".ec-word");
    expect(words).toHaveLength(3);
    expect(words[0]).toHaveStyle({ "--ec-word-delay": "140ms" } as never);
  });
});

describe("LandingFaq", () => {
  it("uses native disclosures, so each answer opens without JavaScript", () => {
    const { container } = render(<LandingFaq />);
    const items = container.querySelectorAll("details");
    expect(items.length).toBeGreaterThanOrEqual(4);
    expect(items[0].querySelector("summary")).not.toBeNull();
  });
});
