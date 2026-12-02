// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EntryNavigationProvider, useEntryDestination, useEntryNavigationController } from "./EntryNavigation";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
let frames: Map<number, FrameRequestCallback>, nextFrame: number;
let finish: (success: boolean) => void;
let originalScroll: PropertyDescriptor | undefined;
const scroll = vi.fn();
function Target({ kind, label }: { kind: "catalog" | "admission"; label: string }) {
  return <h2 ref={useEntryDestination(kind)} tabIndex={-1}>{label}</h2>;
}
function Fixture({ scope = "A", target = "catalog", label = "Catalog", shown = true }: {
  scope?: string; target?: "catalog" | "admission"; label?: string; shown?: boolean;
}) {
  const navigation = useEntryNavigationController(scope);
  return <EntryNavigationProvider value={navigation}>
    <button onClick={() => {
      const intent = navigation.begin();
      void new Promise<boolean>(resolve => { finish = resolve; }).then(success => {
        if (success) navigation.complete(intent, "next");
      });
    }}>Complete explicit step</button>
    <input aria-label="Unrelated control" />
    {shown && <Target key={label} kind={target} label={label} />}
  </EntryNavigationProvider>;
}
async function render(props: Parameters<typeof Fixture>[0] = {}) {
  await act(async () => root.render(<Fixture {...props} />));
}
async function begin() {
  const button = host.querySelector("button")!;
  button.focus();
  await act(async () => button.click());
}
async function flush() {
  await act(async () => {
    const pending = [...frames.values()]; frames.clear();
    for (const callback of pending) callback(0);
  });
}
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  frames = new Map(); nextFrame = 0; scroll.mockReset();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
});
afterEach(() => {
  act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScroll);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

it("does not focus or scroll on hydration or a background render", async () => {
  await render(); const input = host.querySelector("input")!; input.focus();
  await render(); await flush();
  expect(document.activeElement).toBe(input); expect(scroll).not.toHaveBeenCalled();
});
it("reveals a delayed destination once after an explicit successful step", async () => {
  await render({ shown: false }); await begin();
  await act(async () => finish(true)); await flush();
  expect(scroll).not.toHaveBeenCalled();
  await render(); await flush();
  expect(document.activeElement).toBe(host.querySelector("h2"));
  expect(scroll).toHaveBeenCalledTimes(1);
  expect(scroll).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
  await render(); await flush(); expect(scroll).toHaveBeenCalledTimes(1);
});
it("resolves the committed catalog when a loading admission heading is replaced before the frame", async () => {
  await render({ target: "admission", label: "Checking contact" }); await begin();
  await act(async () => finish(true));
  await render({ target: "catalog", label: "Admitted catalog" }); await flush();
  expect(document.activeElement?.textContent).toBe("Admitted catalog");
});
it("preserves an unrelated connected focus move while success is pending", async () => {
  await render(); await begin();
  const input = host.querySelector("input")!; input.focus();
  await act(async () => finish(true)); await flush();
  expect(document.activeElement).toBe(input); expect(scroll).not.toHaveBeenCalled();
});
it.each(["wheel", "pointerdown", "keydown", "touchstart"])("cancels a pending intent on deliberate %s", async event => {
  await render(); await begin();
  document.dispatchEvent(new Event(event, { bubbles: true }));
  await act(async () => finish(true)); await flush(); expect(scroll).not.toHaveBeenCalled();
});
it("discards old-owner or old-policy success before the destination mounts", async () => {
  await render({ scope: "ownerA:policy1", shown: false }); await begin(); const old = finish;
  await render({ scope: "ownerB:policy2" });
  await act(async () => old(true)); await flush(); expect(scroll).not.toHaveBeenCalled();
});
it("leaves failed steps and their fields in place", async () => {
  await render(); await begin(); const source = document.activeElement;
  await act(async () => finish(false)); await flush();
  expect(document.activeElement).toBe(source); expect(scroll).not.toHaveBeenCalled();
});
it("does not let a superseded successful action consume the newer intent", async () => {
  await render(); await begin(); const old = finish;
  await begin(); const current = finish;
  await act(async () => old(true)); await flush(); expect(scroll).not.toHaveBeenCalled();
  await act(async () => current(true)); await flush(); expect(scroll).toHaveBeenCalledTimes(1);
});
it("releases its frame and ignores a late success after unmount", async () => {
  await render(); await begin(); const complete = finish;
  await act(async () => root.render(<p>Left entry</p>));
  await act(async () => complete(true)); await flush();
  expect(frames.size).toBe(0); expect(scroll).not.toHaveBeenCalled();
});
