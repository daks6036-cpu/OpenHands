import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { tiltFor } from "#/components/features/landing/use-tilt";
import { TiltCard } from "#/components/features/landing/tilt-card";
import { LandingTicker } from "#/components/features/landing/landing-ticker";
import { LandingCube } from "#/components/features/landing/landing-cube";

const CARD_TEXT = "card body";
const BOX = { left: 100, top: 200, width: 400, height: 200 };

describe("tiltFor", () => {
  it("is flat at the centre of the card", () => {
    expect(tiltFor(BOX, 300, 300)).toEqual({ x: 0, y: 0 });
  });

  it("tips the top edge away when the pointer is at the top", () => {
    const { x, y } = tiltFor(BOX, 300, 200, 8);
    expect(x).toBeCloseTo(8);
    expect(y).toBeCloseTo(0);
  });

  it("turns toward the pointer on the right edge", () => {
    const { x, y } = tiltFor(BOX, 500, 300, 8);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(8);
  });

  it("never exceeds the maximum angle, even outside the card", () => {
    const { x, y } = tiltFor(BOX, 5000, -5000, 6);
    expect(Math.abs(x)).toBeLessThanOrEqual(6);
    expect(Math.abs(y)).toBeLessThanOrEqual(6);
  });

  it("is flat for a box with no size", () => {
    expect(tiltFor({ ...BOX, width: 0 }, 10, 10)).toEqual({ x: 0, y: 0 });
  });
});

describe("TiltCard", () => {
  it("writes the tilt variables from the pointer and resets on leave", () => {
    render(
      <TiltCard className="card">
        <span>{CARD_TEXT}</span>
      </TiltCard>,
    );
    const card = screen.getByText(CARD_TEXT).parentElement as HTMLElement;
    card.getBoundingClientRect = () =>
      ({ ...BOX, right: 500, bottom: 400, x: 100, y: 200 }) as DOMRect;

    fireEvent.pointerMove(card, { clientX: 300, clientY: 200 });
    expect(card.style.getPropertyValue("--ec-tilt-x")).toBe("8deg");

    fireEvent.pointerLeave(card);
    expect(card.style.getPropertyValue("--ec-tilt-x")).toBe("0deg");
    expect(card.style.getPropertyValue("--ec-tilt-y")).toBe("0deg");
  });
});

describe("LandingTicker", () => {
  it("repeats the list for a seamless loop, hiding the copy from assistive tech", () => {
    const { container } = render(<LandingTicker />);
    const lists = container.querySelectorAll("ul");
    expect(lists).toHaveLength(2);
    expect(lists[0]).not.toHaveAttribute("aria-hidden");
    expect(lists[1]).toHaveAttribute("aria-hidden", "true");
    expect(lists[0].children).toHaveLength(lists[1].children.length);
  });
});

describe("LandingCube", () => {
  it("is decoration only and has four labelled faces", () => {
    const { container } = render(<LandingCube />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelectorAll(".ec-cube-face")).toHaveLength(4);
  });
});
