import { useEffect, useRef, useState } from "react";
import classes from "./DiagramPanelView.module.css";

/** Parse SVG string into a DOM node safely, deduplicating the ID to avoid
 *  CSS scope collisions with the inline mermaid SVG still in the chat panel. */
function parseSvgString(svgStr: string): SVGSVGElement | null {
  // Mermaid scopes all its CSS rules by SVG id (e.g. #mermaid-xxx .node rect).
  // If the original SVG is still in the DOM (chat panel), both copies share
  // the same id and the duplicate <style> blocks can clash. Fix: give the
  // panel copy a unique id and rewrite all #oldId references.
  let html = svgStr;
  const idMatch = svgStr.match(/<svg[^>]*\bid="([^"]+)"/);
  if (idMatch) {
    const oldId = idMatch[1];
    const panelId = `panel-${Date.now()}`;
    html = svgStr.replaceAll(`#${oldId}`, `#${panelId}`)
                 .replace(`id="${oldId}"`, `id="${panelId}"`);
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "image/svg+xml");
  const svgEl = doc.querySelector("svg");
  return svgEl as SVGSVGElement | null;
}

/** Renders sanitized SVG in the diagram panel with pan/zoom support. */
export function DiagramPanelView({ svg }: { svg: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const dragState = useRef<{ startX: number; startY: number; startTx: number; startTy: number } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!content || !container) return;
    content.replaceChildren(); // clear previous
    const svgEl = parseSvgString(svg);
    if (!svgEl) return;
    content.appendChild(document.adoptNode(svgEl));

    // Auto-fit: measure SVG and container, scale to fit with padding.
    // Prefer viewBox (always absolute) over width/height attributes which
    // may be percentages (mermaid v11 uses width="100%") — reading .baseVal.value
    // on a percentage SVGLength throws "Could not resolve relative length".
    requestAnimationFrame(() => {
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      const vb = svgEl.viewBox?.baseVal;
      const rect = svgEl.getBoundingClientRect();
      const svgW = (vb && vb.width > 0 ? vb.width : 0) || rect.width;
      const svgH = (vb && vb.height > 0 ? vb.height : 0) || rect.height;
      if (svgW > 0 && svgH > 0 && cw > 0 && ch > 0) {
        const fitScale = Math.min(cw / svgW, ch / svgH) * 0.9;
        setScale(Math.min(fitScale, 1)); // don't upscale beyond 1x
      } else {
        setScale(1);
      }
      setTranslate({ x: 0, y: 0 });
    });
  }, [svg]);

  // Wheel zoom
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? 0.9 : 1.1;
      setScale((s) => Math.min(5, Math.max(0.2, s * delta)));
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, []);

  // Mouse drag pan
  const onMouseDown = (e: React.MouseEvent) => {
    dragState.current = { startX: e.clientX, startY: e.clientY, startTx: translate.x, startTy: translate.y };
  };
  const onMouseMove = (e: React.MouseEvent) => {
    if (!dragState.current) return;
    setTranslate({
      x: dragState.current.startTx + (e.clientX - dragState.current.startX),
      y: dragState.current.startTy + (e.clientY - dragState.current.startY),
    });
  };
  const onMouseUp = () => { dragState.current = null; };

  return (
    <div
      ref={containerRef}
      className={classes.diagramPanel}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
    >
      <div
        ref={contentRef}
        className={classes.diagramContent}
        style={{ transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})` }}
      />
    </div>
  );
}
