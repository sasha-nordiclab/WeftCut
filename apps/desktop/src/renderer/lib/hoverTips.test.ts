// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HOVER_TIP_ATTR,
  HOVER_TIP_DELAY_MS,
  HOVER_TIP_DETAIL_DELAY_MS,
  hoverTipOf,
  installHoverTips,
  placeHoverTip,
} from "./hoverTips";

function el(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.appendChild(host);
  return host.firstElementChild as HTMLElement;
}

afterEach(() => { document.body.innerHTML = ""; });

describe("hoverTipOf", () => {
  it("takes a title over, so the native tooltip cannot open as well", () => {
    const button = el('<button title="Split at playhead"><svg></svg></button>');
    expect(hoverTipOf(button.querySelector("svg"))).toEqual({ anchor: button, text: "Split at playhead", control: true });
    expect(button.hasAttribute("title")).toBe(false);
    expect(button.getAttribute(HOVER_TIP_ATTR)).toBe("Split at playhead");
    // The title was its only name.
    expect(button.getAttribute("aria-label")).toBe("Split at playhead");
    // And again from the stash.
    expect(hoverTipOf(button)?.text).toBe("Split at playhead");
  });

  it("keeps a name it gave in step with a rewritten title", () => {
    const button = el('<button title="Mute"><svg></svg></button>');
    hoverTipOf(button);
    button.setAttribute("title", "Unmute");
    hoverTipOf(button);
    expect(button.getAttribute("aria-label")).toBe("Unmute");
  });

  it("leaves an existing name alone, and follows a rewritten title", () => {
    const button = el('<button title="Mute" aria-label="Mute track">M</button>');
    hoverTipOf(button);
    expect(button.getAttribute("aria-label")).toBe("Mute track");
    button.setAttribute("title", "Unmute");
    expect(hoverTipOf(button)?.text).toBe("Unmute");
  });

  it("names an icon-only button from its aria-label, and not one that shows text", () => {
    const icon = el('<button aria-label="Close panel"><svg></svg></button>');
    expect(hoverTipOf(icon)?.text).toBe("Close panel");
    const worded = el('<button aria-label="Close the panel">Close</button>');
    expect(hoverTipOf(worded)).toBeNull();
  });

  it("finds nothing on plain content, and drops an emptied title", () => {
    expect(hoverTipOf(el("<p>text</p>"))).toBeNull();
    const button = el('<button title="Was here">x</button>');
    hoverTipOf(button);
    button.setAttribute("title", "");
    expect(hoverTipOf(button)).toBeNull();
  });
});

describe("placeHoverTip", () => {
  const view = { width: 1000, height: 600 };
  it("centres below the anchor", () => {
    expect(placeHoverTip({ left: 400, right: 440, top: 100, bottom: 130 }, { width: 100, height: 30 }, view))
      .toEqual({ left: 370, top: 136 });
  });
  it("follows the pointer along an anchor wider than a control", () => {
    expect(placeHoverTip({ left: -2000, right: 3000, top: 100, bottom: 130 }, { width: 100, height: 30 }, view, 700).left)
      .toBe(650);
    expect(placeHoverTip({ left: 400, right: 440, top: 100, bottom: 130 }, { width: 100, height: 30 }, view, 700).left)
      .toBe(370);
  });
  it("goes above when there is no room below, and stays inside both sides", () => {
    expect(placeHoverTip({ left: 0, right: 30, top: 560, bottom: 590 }, { width: 100, height: 30 }, view))
      .toEqual({ left: 6, top: 524 });
    expect(placeHoverTip({ left: 980, right: 1000, top: 100, bottom: 130 }, { width: 100, height: 30 }, view).left)
      .toBe(894);
  });
});

describe("installHoverTips", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const over = (target: Element, buttons = 0) =>
    target.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, buttons }));
  const tip = () => document.querySelector<HTMLElement>(".app-hover-tip")!;

  it("opens after the delay, closes on a press, and opens the next one at once", () => {
    const stop = installHoverTips();
    const a = el('<button title="First">a</button>');
    const b = el('<button title="Second">b</button>');
    over(a);
    vi.advanceTimersByTime(HOVER_TIP_DELAY_MS - 1);
    expect(tip().hidden).toBe(true);
    vi.advanceTimersByTime(1);
    expect(tip().hidden).toBe(false);
    expect(tip().textContent).toBe("First");
    over(b);
    vi.advanceTimersByTime(0);
    expect(tip().textContent).toBe("Second");
    document.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(tip().hidden).toBe(true);
    stop();
    expect(document.querySelector(".app-hover-tip")).toBeNull();
  });

  it("waits longer over what is not a control", () => {
    const stop = installHoverTips();
    over(el('<div title="Clip 12, 4.2 s">clip</div>'));
    vi.advanceTimersByTime(HOVER_TIP_DELAY_MS * 2);
    expect(tip().hidden).toBe(true);
    vi.advanceTimersByTime(HOVER_TIP_DETAIL_DELAY_MS);
    expect(tip().textContent).toBe("Clip 12, 4.2 s");
    stop();
  });

  it("opens nothing during a drag or over plain content", () => {
    const stop = installHoverTips();
    over(el('<button title="First">a</button>'), 1);
    over(el("<p>text</p>"));
    vi.advanceTimersByTime(HOVER_TIP_DELAY_MS * 2);
    expect(tip().hidden).toBe(true);
    stop();
  });
});
