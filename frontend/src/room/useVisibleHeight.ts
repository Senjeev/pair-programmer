import { useEffect } from "react";

/** Keeps the room above a phone keyboard, which covers the page instead of shrinking it. */
export function useVisibleHeight() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const root = document.documentElement;
    const update = () => {
      // Zooming in also shrinks the visible part, but no keyboard is open then.
      if (view.scale > 1.01) return;
      root.style.setProperty("--vvh", `${Math.round(view.height)}px`);
      if (view.offsetTop) window.scrollTo(0, 0);
    };
    update();
    view.addEventListener("resize", update);
    return () => {
      view.removeEventListener("resize", update);
      root.style.removeProperty("--vvh");
    };
  }, []);
}
