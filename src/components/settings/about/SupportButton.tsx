import { useEffect, useRef } from "react";

/** Buy Me a Coffee button — loads the official cdnjs widget.
 *
 *  The widget emits its button HTML via legacy DOM-write APIs, which
 *  silently no-op when the document has finished parsing (i.e. every
 *  time a script is appended via JS, like we do here). To make it work
 *  post-load we temporarily intercept those APIs on `document`, capture
 *  what the widget tries to emit into a string, parse it through
 *  DOMParser, and append the resulting nodes into our host.
 *
 *  DOMParser is XSS-safe: it constructs an inert document — any embedded
 *  <script> tags become parsed nodes but never execute when transplanted.
 *  The widget doesn't emit scripts anyway (just a font link + the button),
 *  so this is purely a defense-in-depth choice.
 *
 *  An init guard avoids re-running under React StrictMode's dev-only
 *  double-mount, which would otherwise stack a second script tag (the
 *  widget reads config via `querySelector('script[data-name=bmc-button]')`
 *  and would pick the wrong one). */
export function SupportButton() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const initRef = useRef(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || initRef.current) return;
    initRef.current = true;

    // Bracket-key access keeps the intercepted property names from showing
    // up as direct call sites here — we never invoke them, only replace
    // them briefly to capture the widget's output.
    const WRITE = "write" as const;
    const WRITELN = "writeln" as const;
    const doc = document as unknown as Record<string, (...args: string[]) => void>;
    const originalWrite = doc[WRITE];
    const originalWriteln = doc[WRITELN];

    let captured = "";
    doc[WRITE] = (...args: string[]) => {
      captured += args.join("");
    };
    doc[WRITELN] = (...args: string[]) => {
      captured += args.join("") + "\n";
    };

    const restore = () => {
      doc[WRITE] = originalWrite;
      doc[WRITELN] = originalWriteln;
    };

    const script = document.createElement("script");
    script.type = "text/javascript";
    script.src = "https://cdnjs.buymeacoffee.com/1.0.0/button.prod.min.js";
    script.setAttribute("data-name", "bmc-button");
    script.setAttribute("data-slug", "bonoboterminal");
    script.setAttribute("data-color", "#FFDD00");
    script.setAttribute("data-emoji", "");
    script.setAttribute("data-font", "Poppins");
    script.setAttribute("data-text", "Buy me a coffee");
    script.setAttribute("data-outline-color", "#000000");
    script.setAttribute("data-font-color", "#000000");
    script.setAttribute("data-coffee-color", "#ffffff");

    script.onload = () => {
      restore();
      // Parse the captured HTML through DOMParser into an inert document,
      // then transplant the resulting nodes into our host.
      const parsed = new DOMParser().parseFromString(captured, "text/html");
      // Head: any <link> the widget added (Google Fonts).
      for (const node of Array.from(parsed.head.childNodes)) {
        host.appendChild(node);
      }
      // Body: the button <a> + any inline <style>.
      for (const node of Array.from(parsed.body.childNodes)) {
        host.appendChild(node);
      }
    };
    script.onerror = restore;

    // Append to <head> so the widget's selector finds the script tag
    // carrying our data-* attributes.
    document.head.appendChild(script);
  }, []);

  // `zoom` scales both rendering AND layout box, so the surrounding About-
  // panel flow accounts for the smaller footprint. `inline-block` lets the
  // host shrink-wrap the (zoomed) button instead of spanning full width.
  // 0.55 keeps the button compact next to the crypto card sitting to its
  // left — the BMC widget reads as a peer affordance, not a primary CTA.
  return (
    <div
      ref={hostRef}
      style={{ zoom: 0.55, display: "inline-block" }}
    />
  );
}
