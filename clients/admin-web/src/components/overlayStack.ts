import { useEffect, useRef, type RefObject } from "react";

const activeOverlayStack: symbol[] = [];

export function hasOpenOverlay(): boolean {
  return activeOverlayStack.length > 0;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=\"hidden\"])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex=\"-1\"])",
].join(", ");

const INITIAL_AUTOFOCUS_SELECTOR = [
  "[data-autofocus]:not([disabled])",
  "[data-autofocus] input:not([disabled]):not([type=\"hidden\"])",
  "[data-autofocus] select:not([disabled])",
  "[data-autofocus] textarea:not([disabled])",
  "[data-autofocus] button:not([disabled])",
].join(", ");

const INITIAL_FIELD_SELECTOR = [
  "input:not([disabled]):not([type=\"hidden\"]):not(.sr-only-input)",
  "select:not([disabled])",
  "textarea:not([disabled])",
].join(", ");

function isElementVisible(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
  if (
    typeof window !== "undefined" &&
    typeof window.getComputedStyle === "function"
  ) {
    const computed = window.getComputedStyle(el);
    if (computed.display === "none" || computed.visibility === "hidden") {
      return false;
    }
  }
  return true;
}

function getFocusableDescendants(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-disabled") !== "true" &&
      el.tabIndex >= 0 &&
      isElementVisible(el),
  );
}

function pickInitialFocusTarget(container: HTMLElement): HTMLElement {
  const autoTargets = Array.from(
    container.querySelectorAll<HTMLElement>(INITIAL_AUTOFOCUS_SELECTOR),
  ).filter((el) => !el.hasAttribute("disabled") && isElementVisible(el));
  if (autoTargets.length > 0) return autoTargets[0];

  const fieldTargets = Array.from(
    container.querySelectorAll<HTMLElement>(INITIAL_FIELD_SELECTOR),
  ).filter((el) => !el.hasAttribute("disabled") && isElementVisible(el));
  if (fieldTargets.length > 0) return fieldTargets[0];

  const focusables = getFocusableDescendants(container);
  if (focusables.length > 0) return focusables[0];

  if (container.tabIndex < 0 && !container.hasAttribute("tabindex")) {
    container.tabIndex = -1;
  }
  return container;
}

export function useOverlayLayer<T extends HTMLElement = HTMLElement>(
  open: boolean,
  options: {
    onEscape?: () => void;
    containerRef: RefObject<T | null>;
    trapFocus?: boolean;
  },
): void {
  const { containerRef } = options;
  const onEscapeRef = useRef(options.onEscape);
  const trapFocusRef = useRef(options.trapFocus);

  useEffect(() => {
    onEscapeRef.current = options.onEscape;
    trapFocusRef.current = options.trapFocus;
  }, [options.onEscape, options.trapFocus]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    const layerId = Symbol("overlay-layer");
    activeOverlayStack.push(layerId);
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const container = containerRef.current;
    if (container && !container.contains(document.activeElement)) {
      const target = pickInitialFocusTarget(container);
      target.focus({ preventScroll: true });
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (activeOverlayStack[activeOverlayStack.length - 1] !== layerId) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onEscapeRef.current?.();
        return;
      }

      if (event.key === "Tab" && trapFocusRef.current !== false) {
        const activeContainer = containerRef.current;
        if (!activeContainer) return;
        const focusables = getFocusableDescendants(activeContainer);
        if (focusables.length === 0) {
          event.preventDefault();
          activeContainer.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const activeEl =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;

        if (event.shiftKey) {
          if (
            !activeEl ||
            !activeContainer.contains(activeEl) ||
            activeEl === activeContainer ||
            activeEl === first
          ) {
            event.preventDefault();
            last.focus();
          }
        } else if (
          !activeEl ||
          !activeContainer.contains(activeEl) ||
          activeEl === activeContainer ||
          activeEl === last
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      const idx = activeOverlayStack.lastIndexOf(layerId);
      if (idx !== -1) {
        activeOverlayStack.splice(idx, 1);
      }
      if (
        previousFocus &&
        document.body &&
        document.body.contains(previousFocus) &&
        typeof previousFocus.focus === "function"
      ) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open, containerRef]);
}
