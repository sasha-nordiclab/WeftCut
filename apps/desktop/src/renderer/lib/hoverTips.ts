// One tooltip for every control that names itself with a native `title`.
// The native tooltip waits about a second, so in practice a column of icon
// buttons reads as unlabelled; this shows the same text after a quarter of a
// second, in the app's own style, next to the control. It takes over at hover
// time, so the ~300 `title` call sites stay as they are and a new one needs
// nothing. Quick Actions has its own tooltip (`panels/QuickActionsPanel.tsx`),
// which also sets the key apart.
// docs/features.md#tooltips.

/// How long the pointer rests on a control before its tooltip opens.
export const HOVER_TIP_DELAY_MS = 250;
/// The wait over anything that is not a control: a clip, a badge, a truncated
/// name. Their titles are detail, not names, and the pointer rests on a clip
/// all day while editing, so they keep roughly the native tooltip's patience.
export const HOVER_TIP_DETAIL_DELAY_MS = 900;
/// After a tooltip closes, how long the next one still opens without waiting,
/// so a row of buttons can be read by sweeping it.
export const HOVER_TIP_SWEEP_MS = 600;
/// Where the text is kept once the native `title` has been taken off the
/// element (left on, the native tooltip would open a second later as well).
export const HOVER_TIP_ATTR = "data-hover-tip";

const NAMED_ATTR = "data-hover-tip-named";
/// An anchor wider than this is a surface (a clip, a lane's edge), not a
/// control: its tooltip follows the pointer along it, since its centre can be
/// a screen away.
const WIDE_ANCHOR_PX = 240;
const GAP_PX = 6;
const EDGE_PX = 6;

/// The control under `target` that has something to say, and what it says.
/// A `title` (taken over on first sight), else the stashed text, else, for a
/// control with no visible text of its own, its `aria-label`: an icon button
/// named only for assistive tech is as unlabelled to the eye as one with no
/// name at all.
const CONTROL = 'button, a[href], input, select, summary, [role="button"], [role="tab"], [role="switch"], [role="radio"], [role="checkbox"], [role="menuitem"], [role="option"]';

export function hoverTipOf(
  target: Element | null,
): { anchor: Element; text: string; control: boolean } | null {
  for (let el = target; el !== null && el !== document.documentElement; el = el.parentElement) {
    const title = el.getAttribute("title");
    if (title !== null) {
      el.removeAttribute("title");
      if (title.trim() === "") {
        el.removeAttribute(HOVER_TIP_ATTR);
        continue;
      }
      el.setAttribute(HOVER_TIP_ATTR, title);
      // The title was the element's accessible name where nothing else was.
      // A name given here is marked, so a rewritten title (a toggle's new
      // state) rewrites it too and an author's own `aria-label` never is.
      const ours = el.hasAttribute(NAMED_ATTR);
      if (ours || (!el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby") && (el.textContent ?? "").trim() === "")) {
        el.setAttribute("aria-label", title);
        el.setAttribute(NAMED_ATTR, "");
      }
    }
    const stashed = el.getAttribute(HOVER_TIP_ATTR);
    if (stashed) return { anchor: el, text: stashed, control: el.matches(CONTROL) };
    if (el.matches('button, [role="button"], [role="tab"], [role="switch"], [role="radio"], [role="checkbox"]')) {
      const label = el.getAttribute("aria-label");
      // Not while it runs a tooltip of its own (Base UI marks its triggers).
      if (label && (el.textContent ?? "").trim() === "" && !el.hasAttribute("data-quick-action")) {
        return { anchor: el, text: label, control: true };
      }
      // No name of its own: a grip or glyph inside a named control answers
      // with that control's name, so the walk goes on.
    }
  }
  return null;
}

/// Top-left of a tooltip of `tip` size for an anchor at `anchor`, inside a
/// viewport of `view`: centred below the anchor, above it when there is no
/// room below, and never off either side. Over a wide anchor it centres on
/// `pointerX` instead.
export function placeHoverTip(
  anchor: { left: number; top: number; right: number; bottom: number },
  tip: { width: number; height: number },
  view: { width: number; height: number },
  pointerX?: number,
): { left: number; top: number } {
  const below = anchor.bottom + GAP_PX;
  const top = below + tip.height + EDGE_PX <= view.height
    ? below
    : Math.max(EDGE_PX, anchor.top - GAP_PX - tip.height);
  const middle = pointerX !== undefined && anchor.right - anchor.left > WIDE_ANCHOR_PX
    ? pointerX
    : (anchor.left + anchor.right) / 2;
  const centred = middle - tip.width / 2;
  const left = Math.max(EDGE_PX, Math.min(centred, view.width - tip.width - EDGE_PX));
  return { left, top };
}

/// Starts the tooltips for this document. Returns the function that stops
/// them. One per window.
export function installHoverTips(doc: Document = document): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  const tip = doc.createElement("div");
  tip.className = "app-hover-tip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  doc.body.appendChild(tip);

  let anchor: Element | null = null;
  let pending: ReturnType<typeof setTimeout> | null = null;
  let closedAt = -Infinity;
  let watch: MutationObserver | null = null;

  const hide = () => {
    if (pending !== null) clearTimeout(pending);
    pending = null;
    watch?.disconnect();
    watch = null;
    if (!tip.hidden) closedAt = win.performance.now();
    tip.hidden = true;
    anchor = null;
  };

  const show = (el: Element, text: string, pointerX: number) => {
    pending = null;
    if (!el.isConnected) return hide();
    tip.textContent = text;
    tip.hidden = false;
    const at = placeHoverTip(
      el.getBoundingClientRect(),
      tip.getBoundingClientRect(),
      { width: win.innerWidth, height: win.innerHeight },
      pointerX,
    );
    tip.style.left = `${at.left}px`;
    tip.style.top = `${at.top}px`;
    // A toggle rewrites its title when clicked, and a control can leave the
    // page under a resting pointer; neither sends a pointer event.
    watch = new MutationObserver(() => {
      if (!el.isConnected) return hide();
      const next = hoverTipOf(el);
      if (next === null || next.anchor !== el) return hide();
      tip.textContent = next.text;
    });
    watch.observe(el, { attributes: true, attributeFilter: ["title", "aria-label"] });
    if (el.parentNode) watch.observe(el.parentNode, { childList: true });
  };

  const onOver = (event: PointerEvent) => {
    // A press in progress is a drag or a click, not a question.
    if (event.buttons !== 0) return hide();
    const found = event.target instanceof Element ? hoverTipOf(event.target) : null;
    if (found === null) return hide();
    if (found.anchor === anchor) return;
    hide();
    anchor = found.anchor;
    const wait = !found.control
      ? HOVER_TIP_DETAIL_DELAY_MS
      : win.performance.now() - closedAt < HOVER_TIP_SWEEP_MS ? 0 : HOVER_TIP_DELAY_MS;
    const pointerX = event.clientX;
    pending = setTimeout(() => show(found.anchor, found.text, pointerX), wait);
  };

  const events: [string, EventListener, AddEventListenerOptions][] = [
    ["pointerover", onOver as EventListener, { capture: true, passive: true }],
    ["pointerdown", hide, { capture: true, passive: true }],
    ["keydown", hide, { capture: true, passive: true }],
    ["wheel", hide, { capture: true, passive: true }],
    ["scroll", hide, { capture: true, passive: true }],
  ];
  for (const [type, fn, options] of events) doc.addEventListener(type, fn, options);
  const onLeave = () => hide();
  doc.documentElement.addEventListener("pointerleave", onLeave);
  win.addEventListener("blur", hide);

  return () => {
    hide();
    for (const [type, fn, options] of events) doc.removeEventListener(type, fn, options);
    doc.documentElement.removeEventListener("pointerleave", onLeave);
    win.removeEventListener("blur", hide);
    tip.remove();
  };
}
