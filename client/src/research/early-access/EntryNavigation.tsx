import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";

type Destination = "next" | "admission" | "catalog" | "contact" | "review" | "receipt";
type Intent = { scope: unknown; source: Element | null; destination: Destination | null };
type Navigation = {
  cancel(): void;
  begin(): Intent;
  complete(intent: Intent | null, destination: Destination): void;
  target(destination: Exclude<Destination, "next">, node: HTMLElement | null, previous: HTMLElement | null): void;
};
const EntryNavigationContext = createContext<Navigation | null>(null);

/** Presentation only. An explicit action owns one jump; it never establishes access.
 * Targets may mount later, but deliberate navigation or a scope change cancels it.
 * There is no polling, delayed correction, global scroll-to-top, or stored intent. */
export function useEntryNavigationController(scope: unknown): Navigation {
  const current = useRef({ scope, pending: null as Intent | null,
    targets: new Map<Exclude<Destination, "next">, HTMLElement>(), frame: null as number | null });
  const cancel = useCallback(() => {
    current.current.pending = null;
    if (current.current.frame !== null) cancelAnimationFrame(current.current.frame);
    current.current.frame = null;
  }, []);
  if (current.current.scope !== scope) {
    cancel();
    current.current.scope = scope;
  }
  const navigation = useMemo<Navigation>(() => {
    const schedule = () => {
      const state = current.current, intent = state.pending;
      if (!intent?.destination || state.frame !== null) return;
      const node = intent.destination === "next"
        ? state.targets.get("admission") ?? state.targets.get("catalog")
        : state.targets.get(intent.destination);
      if (!node?.isConnected || node.closest("[hidden], [inert]")) return;
      state.frame = requestAnimationFrame(() => {
        state.frame = null;
        if (state.pending !== intent || intent.scope !== state.scope) return;
        // Resolve again after React commits: a loading heading may have been
        // replaced by the admitted catalog in this same animation frame.
        const target = intent.destination === "next"
          ? state.targets.get("admission") ?? state.targets.get("catalog")
          : state.targets.get(intent.destination!);
        if (!target?.isConnected || target.closest("[hidden], [inert]")) return;
        const active = target.ownerDocument.activeElement;
        state.pending = null;
        // A customer who focused another connected control owns that position.
        if (active && active !== target.ownerDocument.body && active !== intent.source) return;
        target.focus({ preventScroll: true });
        target.scrollIntoView?.({ block: "start", behavior: "instant" });
      });
    };
    return {
      cancel,
      begin() {
        cancel();
        const intent: Intent = { scope: current.current.scope,
          source: typeof document === "undefined" ? null : document.activeElement, destination: null };
        current.current.pending = intent;
        return intent;
      },
      complete(intent, destination) {
        if (!intent || current.current.pending !== intent || intent.scope !== current.current.scope) return;
        intent.destination = destination;
        schedule();
      },
      target(destination, node, previous) {
        if (node) current.current.targets.set(destination, node);
        else if (current.current.targets.get(destination) === previous) current.current.targets.delete(destination);
        schedule();
      },
    };
  }, [cancel]);
  useEffect(() => {
    const abandon = () => cancel();
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const event of events) document.addEventListener(event, abandon, { capture: true, passive: true });
    window.addEventListener("pagehide", abandon);
    return () => {
      cancel();
      for (const event of events) document.removeEventListener(event, abandon, true);
      window.removeEventListener("pagehide", abandon);
    };
  }, [cancel]);
  return navigation;
}

export const EntryNavigationProvider = EntryNavigationContext.Provider;
export function EntryNavigationBoundary({ scope, children }: { scope: unknown; children: ReactNode }) {
  const parent = useContext(EntryNavigationContext);
  const own = useEntryNavigationController(scope);
  const priorScope = useRef(scope);
  if (priorScope.current !== scope) {
    parent?.cancel();
    priorScope.current = scope;
  }
  return <EntryNavigationProvider value={parent ?? own}>{children}</EntryNavigationProvider>;
}
export function useEntryNavigation() { return useContext(EntryNavigationContext); }
export function useEntryDestination(destination: Exclude<Destination, "next">) {
  const navigation = useEntryNavigation();
  const previous = useRef<HTMLElement | null>(null);
  return useCallback((node: HTMLElement | null) => {
    navigation?.target(destination, node, previous.current);
    previous.current = node;
  }, [navigation, destination]);
}
