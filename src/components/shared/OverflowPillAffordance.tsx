import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import classes from "./OverflowPillAffordance.module.css";

interface Props {
  /** Scroll container whose overflow we describe. Must exist when this
   *  component first measures. The affordance stamps `data-overflow-fade`
   *  on this element so the shared CSS hides the native scrollbar and
   *  (conditionally) applies the top/bottom edge masks. */
  containerRef: RefObject<HTMLDivElement | null>;
  /**
   *  - `"count"`: query `cardSelector` matches; pills read `"{N} more"`
   *    (cards off-screen below for the bottom pill, off-screen above for
   *    the top pill).
   *  - `"indicator"`: ignore individual cards; just detect whether there's
   *    any content above / below the viewport. Pills read `"more"` with
   *    no count — for heterogeneous content where a count would mislead.
   */
  mode?: "count" | "indicator";
  /** Selector for the cards we count in `"count"` mode. Defaults to the
   *  `[data-card-id]` attribute that drag-reorder rows already stamp. */
  cardSelector?: string;
  /** When false, the fade/scrollbar-hide behaviour still applies but the
   *  sticky pills are suppressed. Use for sidebars or surfaces where a
   *  "{N} more" count would be visual noise (e.g. the facet filter list
   *  whose sections aren't card-equivalent). Default: true. */
  pills?: boolean;
}

/** Hides the native scrollbar on `containerRef` and replaces it with:
 *    - soft `mask-image` fades at the top and bottom edges (each shown only
 *      when there's content beyond that edge);
 *    - a sticky `"{N} more ⌃"` pill at the top when scrolled down (click =
 *      smooth-scroll up by one viewport-height);
 *    - a sticky `"{N} more ⌄"` pill at the bottom when content sits below
 *      the fold (click = smooth-scroll down by one viewport-height).
 *
 *  The bottom pill renders in-place (this component is mounted as the LAST
 *  child of the scroll container — sticky-bottom anchors against its
 *  natural position). The top pill is portal'd into a dynamically-inserted
 *  div at the FIRST child position of the container so sticky-top can
 *  anchor it without the consumer having to mount us twice.
 *
 *  Pill suppression: anywhere in the subtree, an element carrying
 *  `[data-pill-suppressor]` opts both pills out entirely. Use when a
 *  downstream surface already shows its own "{N} more" count (e.g. the
 *  collapsed inactive-cards row in Local mode of the Providers tab).
 */
export function OverflowPillAffordance({
  containerRef,
  mode = "count",
  cardSelector = "[data-card-id]",
  pills = true,
}: Props) {
  const [belowCount, setBelowCount] = useState(0);
  const [aboveCount, setAboveCount] = useState(0);
  const [hasOverflowBelow, setHasOverflowBelow] = useState(false);
  const [hasOverflowAbove, setHasOverflowAbove] = useState(false);
  const [topSlot, setTopSlot] = useState<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  // Slot for the top pill — a dedicated div inserted as the first child of
  // the scroll container. Lets a `position: sticky; top: 8px` element
  // anchor correctly even though this component renders as the last child.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const slot = document.createElement("div");
    slot.dataset.overflowPillSlot = "top";
    slot.className = classes.topSlot;
    container.insertBefore(slot, container.firstChild);
    setTopSlot(slot);
    return () => {
      if (slot.parentNode) slot.parentNode.removeChild(slot);
      setTopSlot(null);
    };
  }, [containerRef]);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    // Stamp the fade marker so the shared CSS picks up the scrollbar-hide
    // + (conditional) edge masks. Cleared on unmount.
    container.dataset.overflowFade = "true";

    // Sentinel: a downstream surface (e.g. Local-mode collapse-row showing
    // its own "{N} more") may opt the entire affordance out.
    if (container.querySelector("[data-pill-suppressor]")) {
      delete container.dataset.overflowBelow;
      delete container.dataset.overflowAbove;
      setBelowCount(0);
      setAboveCount(0);
      setHasOverflowBelow(false);
      setHasOverflowAbove(false);
      return;
    }

    if (mode === "indicator") {
      const above = container.scrollTop > 2;
      const below =
        container.scrollHeight - container.scrollTop - container.clientHeight > 2;
      if (above) container.dataset.overflowAbove = "true";
      else delete container.dataset.overflowAbove;
      if (below) container.dataset.overflowBelow = "true";
      else delete container.dataset.overflowBelow;
      setHasOverflowAbove(above);
      setHasOverflowBelow(below);
      setAboveCount(0);
      setBelowCount(0);
      return;
    }

    const cards = container.querySelectorAll<HTMLElement>(cardSelector);
    if (cards.length === 0) {
      delete container.dataset.overflowBelow;
      delete container.dataset.overflowAbove;
      setBelowCount(0);
      setAboveCount(0);
      setHasOverflowBelow(false);
      setHasOverflowAbove(false);
      return;
    }
    const cBox = container.getBoundingClientRect();
    let below = 0;
    let above = 0;
    // 2px tolerance so a card flush with an edge doesn't count.
    cards.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.bottom > cBox.bottom + 2) below++;
      if (r.top < cBox.top - 2) above++;
    });
    if (below > 0) container.dataset.overflowBelow = "true";
    else delete container.dataset.overflowBelow;
    if (above > 0) container.dataset.overflowAbove = "true";
    else delete container.dataset.overflowAbove;
    setBelowCount(below);
    setAboveCount(above);
    setHasOverflowBelow(below > 0);
    setHasOverflowAbove(above > 0);
  }, [containerRef, mode, cardSelector]);

  const scheduleMeasure = useCallback(() => {
    if (rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      measure();
    });
  }, [measure]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    measure();

    container.addEventListener("scroll", scheduleMeasure, { passive: true });
    // Remeasure after CSS transitions complete — catches height changes
    // from animated collapse/expand of subtree elements (e.g. the
    // ProviderSection's grid-template-rows transition in Remote tab).
    // Without this, sections that grow via pure CSS don't trigger MO
    // (the data-collapsed attribute change isn't in the filter below)
    // and the bottom-overflow indicator wouldn't update until the next
    // scroll/resize event.
    container.addEventListener("transitionend", scheduleMeasure, { passive: true });
    const ro = new ResizeObserver(scheduleMeasure);
    ro.observe(container);
    const mo = new MutationObserver(scheduleMeasure);
    mo.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      // `data-collapsed` is observed so CSS-driven expand/collapse on
      // sections (Remote provider sections) triggers a remeasure even
      // when the inner content isn't mounted/unmounted.
      attributeFilter: ["data-pill-suppressor", "data-open", "data-collapsed"],
    });

    return () => {
      container.removeEventListener("scroll", scheduleMeasure);
      container.removeEventListener("transitionend", scheduleMeasure);
      ro.disconnect();
      mo.disconnect();
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      delete container.dataset.overflowBelow;
      delete container.dataset.overflowAbove;
      delete container.dataset.overflowFade;
    };
  }, [containerRef, measure, scheduleMeasure]);

  const scrollBy = useCallback(
    (direction: 1 | -1) => {
      const container = containerRef.current;
      if (!container) return;
      // 80% of viewport leaves a sliver of the previous batch in view as
      // a spatial anchor.
      const delta = Math.max(120, container.clientHeight * 0.8);
      container.scrollBy({ top: direction * delta, behavior: "smooth" });
    },
    [containerRef],
  );

  const renderPill = (kind: "top" | "bottom", count: number) => {
    const isTop = kind === "top";
    const Icon = isTop ? IconChevronUp : IconChevronDown;
    const label =
      mode === "count" && count > 0 ? (
        <>
          <span className={classes.pillCount}>{count}</span>
          <span>more</span>
        </>
      ) : (
        <span>more</span>
      );
    const aria =
      mode === "count" && count > 0
        ? `Scroll ${isTop ? "up" : "down"} to see ${count} more ${count === 1 ? "card" : "cards"}`
        : `Scroll ${isTop ? "up" : "down"} for more content`;
    return (
      <button
        type="button"
        className={isTop ? classes.pillTop : classes.pillBottom}
        onClick={() => scrollBy(isTop ? -1 : 1)}
        aria-label={aria}
      >
        {isTop && <Icon size={11} stroke={2} />}
        {label}
        {!isTop && <Icon size={11} stroke={2} />}
      </button>
    );
  };

  if (!pills) {
    // Fade-only mode: the data-attr stamping in `measure()` already drives
    // the edge masks via the shared CSS. Nothing else to render.
    return null;
  }

  return (
    <>
      {topSlot && hasOverflowAbove && createPortal(renderPill("top", aboveCount), topSlot)}
      {hasOverflowBelow && renderPill("bottom", belowCount)}
    </>
  );
}
