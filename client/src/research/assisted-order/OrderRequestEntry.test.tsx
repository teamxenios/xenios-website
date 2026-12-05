// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { OrderRequestEntry } from "./OrderRequestEntry";
import type { MemberInfo, MemberSessionStatus, RecoveryState } from "../core";
import { REQUEST_INTENT_ATTEMPT_KEY } from "./request-intent-attempt";
import { ASSISTED_ORDER_DRAFT_KEY } from "./draft-store";
import { REQUEST_INTENT_RECEIPT_RECORD_KEY } from "./request-intent-continuation";

const auth = vi.hoisted(() => ({ member: null as MemberInfo | null, memberToken: null as string | null, memberChecking: false,
  memberSessionStatus: "signed_out" as MemberSessionStatus, recovery: "none" as RecoveryState }));
vi.mock("../core", () => ({ useResearch: () => auth }));
vi.mock("./AssistedOrderPage", () => ({ AssistedOrderPage: (props: { embedded?: boolean }) =>
  <div data-testid="legacy-form">{props.embedded ? "embedded" : "standalone"}</div> }));
vi.mock("./RequestIntentEntry", () => ({ RequestIntentEntry: (props: { embedded?: boolean; entryIntent?: { action: string };
  onConfirmedReceipt?: (receipt: unknown) => void; admissionRequired?: boolean }) =>
  <div data-testid="mixed-form" data-admission={String(props.admissionRequired === true)}>{props.embedded ? "embedded" : "standalone"} {props.entryIntent?.action}
    <button type="button" aria-label="confirm synthetic receipt" onClick={() => props.onConfirmedReceipt?.({
      kind: "unapproved_selection_request", requestId: "30000000-0000-4000-8000-000000000001",
      publicReference: "XRI-30000000000040008000000000000001", status: "pending_review", createdAt: "2026-10-14T12:00:00.000Z" })} /></div> }));
vi.mock("./RequestIntentForm", () => ({ RequestIntentForm: (props: { ownerKey?: string }) =>
  <div data-testid="private-form" data-owner={props.ownerKey ?? ""}>Volatile form boundary</div> }));
vi.mock("../early-access/OrderEntryIntentNotice", () => ({ OrderEntryIntentNotice: () => <p>Legacy hint resolver</p> }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(auth, { member: null, memberToken: null, memberChecking: false, memberSessionStatus: "signed_out", recovery: "none" });
  window.sessionStorage.clear(); window.history.replaceState(null, "", "/research/early-access/order-request");
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function render(element: React.ReactNode) {
  await act(async () => { root.render(element); });
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
function member(cartScope?: string): MemberInfo {
  return { firstName: "Synthetic", status: "active", applicationStatus: "active", cartScope };
}
describe("actual front-door selection and preservation (child form boundary stubs)", () => {
  it("selects legacy only from the exact explicit-off response at the standalone door", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503,
      json: async () => ({ enabled: false, error: "request_intent_disabled" }) })));
    await render(<OrderRequestEntry />);
    expect(container.querySelector('[data-testid="legacy-form"]')?.textContent).toBe("standalone");
  });
  it("renders the enabled standalone mixed door without reviving legacy checkout", async () => {
    await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
    expect(container.querySelector('[data-testid="mixed-form"]')?.textContent?.trim()).toBe("standalone");
    expect(container.querySelector('[data-testid="legacy-form"]')).toBeNull();
  });
  it("keeps unknown standalone readiness closed instead of substituting legacy", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503,
      json: async () => ({ enabled: false, error: "request_intent_unavailable" }) })));
    await render(<OrderRequestEntry />);
    expect(container.querySelector('[data-testid="request-door-held"]')).toBeTruthy();
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/research/support");
    expect(container.querySelector('[data-testid="legacy-form"]')).toBeNull();
  });
  it("routes the enabled embedded door and clinical hint to mixed, not the old Care redirect", async () => {
    await render(<OrderRequestEntry embedded mode={{ kind: "mixed" }}
      entryIntent={{ family: "clinical_formulations_503a", slug: "synthetic", variantId: "source-1", quantity: 2, action: "CARE" }} />);
    expect(container.querySelector('[data-testid="mixed-form"]')?.textContent).toBe("embedded CARE");
    expect(container.textContent).not.toContain("Legacy hint resolver");
  });
  it("does not unmount volatile work when readiness props change mid-attempt", async () => {
    await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
    const node = container.querySelector('[data-testid="mixed-form"]');
    await render(<OrderRequestEntry mode={{ kind: "legacy" }} />);
    expect(container.querySelector('[data-testid="mixed-form"]')).toBe(node);
    expect(container.querySelector('[data-testid="legacy-form"]')).toBeNull();
  });
  it("restores a mixed marker despite off mode without clearing or converting it", async () => {
    const raw = JSON.stringify({ key: "10000000-0000-4000-8000-000000000001",
      acceptedAt: "2026-10-14T12:00:00Z", state: "in_flight" });
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, raw);
    await render(<OrderRequestEntry mode={{ kind: "legacy" }} />);
    expect(container.querySelector('[data-testid="mixed-form"]')).toBeTruthy();
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(raw);
  });
  it("asks for the contact step when it is required, also for a tab holding a stored attempt, and keeps the attempt", async () => {
    await render(<OrderRequestEntry mode={{ kind: "mixed", contactAdmissionRequired: true }} />);
    expect(container.querySelector('[data-testid="mixed-form"]')?.getAttribute("data-admission")).toBe("true");
    act(() => root.unmount()); root = createRoot(container);
    const raw = JSON.stringify({ key: "10000000-0000-4000-8000-000000000001",
      acceptedAt: "2026-10-14T12:00:00Z", state: "in_flight" });
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, raw);
    // The server requires the contact record for the catalog read even when an attempt is stored,
    // so skipping the step here would leave the form unable to load the catalog.
    await render(<OrderRequestEntry mode={{ kind: "mixed", contactAdmissionRequired: true }} />);
    expect(container.querySelector('[data-testid="mixed-form"]')?.getAttribute("data-admission")).toBe("true");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(raw);
    act(() => root.unmount()); root = createRoot(container);
    // Switched off, no contact step, with or without a stored attempt.
    await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
    expect(container.querySelector('[data-testid="mixed-form"]')?.getAttribute("data-admission")).toBe("false");
  });
  it("restores the existing legacy attempt even when mixed is enabled", async () => {
    const raw = JSON.stringify({ idempotencyKey: "original-key", acceptedAt: "original-stamp",
      attemptState: "in_flight", selections: [], step: "review", generalNotes: "" });
    window.sessionStorage.setItem(ASSISTED_ORDER_DRAFT_KEY, raw);
    await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
    expect(container.querySelector('[data-testid="legacy-form"]')).toBeTruthy();
    expect(window.sessionStorage.getItem(ASSISTED_ORDER_DRAFT_KEY)).toBe(raw);
    expect(container.textContent).toContain("do not submit a replacement");
  });
  it("does not carry a mounted owner form across account changes or account recovery", async () => {
    auth.memberSessionStatus = "authenticated";
    auth.member = member("a".repeat(64));
    await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
    const prior = container.querySelector('[data-testid="mixed-form"]');
    auth.member = member("b".repeat(64));
    await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
    expect(container.querySelector('[data-testid="mixed-form"]')).not.toBe(prior);
    auth.recovery = "pending";
    await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
    expect(container.querySelector('[data-testid="mixed-form"]')).toBeNull();
    expect(container.textContent).toContain("Complete secure account recovery");
    expect(container.querySelector('a[href="/research/support"]')).toBeTruthy();
    expect(container.querySelector('a[href="/research/reset-password"]')).toBeTruthy();
  });
});

describe.each([false, true])("catalog and ordering help (embedded=%s)", (embedded) => {
  function expectHelp() {
    const help = container.querySelector<HTMLElement>('section[aria-label="Catalog and ordering help"]');
    expect(container.querySelectorAll('section[aria-label="Catalog and ordering help"]')).toHaveLength(1);
    expect(help?.querySelector("h2")?.textContent).toBe("Need help with the catalog or ordering?");
    expect(help?.textContent).toContain("Contacting support does not submit this request.");
    const link = help?.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/research/support");
    expect(link?.textContent).toBe("Contact support");
    expect(help?.querySelectorAll("a")).toHaveLength(1);
    expect(help?.querySelector('a[href^="sms:"], a[href^="tel:"]')).toBeNull();
    return help!;
  }
  it("offers team support after the ready guest form without sending or storing anything", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const write = vi.spyOn(Storage.prototype, "setItem");
    const remove = vi.spyOn(Storage.prototype, "removeItem");
    await render(<OrderRequestEntry embedded={embedded} mode={{ kind: "mixed" }} />);
    const form = container.querySelector('[data-testid="mixed-form"]');
    expect(form?.textContent?.trim()).toBe(embedded ? "embedded" : "standalone");
    expect(container.querySelector('[data-testid="legacy-form"]')).toBeNull();
    const help = expectHelp();
    expect(form!.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/research/early-access/order-request");
  });
  it.each(["session-checking", "mode-checking", "recovery", "unavailable", "retained-attempt"] as const)(
    "keeps help visible during %s without bypassing the request boundary", async (state) => {
      const retained = "retained attempt requiring support review";
      if (state === "session-checking") auth.memberChecking = true;
      if (state === "recovery") auth.recovery = "pending";
      if (state === "retained-attempt") window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, retained);
      await render(<OrderRequestEntry embedded={embedded} mode={{ kind: state === "mode-checking"
        ? "checking" : state === "unavailable" ? "unavailable" : "mixed" }} />);
      expectHelp();
      expect(container.querySelector('[data-testid="mixed-form"]')).toBeNull();
      expect(container.querySelector('[data-testid="legacy-form"]')).toBeNull();
      if (state === "session-checking" || state === "mode-checking") {
        expect(container.querySelector('[role="status"]')?.textContent).toContain("Checking");
      } else {
        const alert = container.querySelector('[role="alert"]');
        expect(alert).toBeTruthy();
        const support = alert?.querySelector('a[href="/research/support"]');
        expect(support?.getAttribute("href")).toBe("/research/support");
        expect(support?.textContent).toBe("Contact support");
        if (state === "recovery") {
          const recoveryLink = alert?.querySelector('a[href="/research/reset-password"]');
          expect(recoveryLink?.getAttribute("href")).toBe("/research/reset-password");
          expect(recoveryLink?.textContent).toBe("Continue secure account recovery");
        }
      }
      if (state === "retained-attempt") {
        expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(retained);
        expect(container.textContent).toContain("Do not create a replacement until staff check for duplicates");
      }
    },
  );
});

for (const entry of ["door", "private-entry"] as const) {
  describe(`${entry} canonical member namespace (form boundary stubs, not live identity proof)`, () => {
    const selector = entry === "door" ? '[data-testid="mixed-form"]' : '[data-testid="private-form"]';
    async function mount() {
      if (entry === "door") await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
      else {
        const { RequestIntentEntry } = await vi.importActual<typeof import("./RequestIntentEntry")>("./RequestIntentEntry");
        await render(<RequestIntentEntry embedded />);
      }
    }
    it("keeps the canonical public support continuation during account recovery", async () => {
      auth.memberSessionStatus = "authenticated"; auth.member = member("a".repeat(64));
      auth.recovery = "pending";
      await mount();
      expect(container.textContent).toContain("Complete secure account recovery");
      expect(container.querySelector(selector)).toBeNull();
      expect(container.querySelector('a[href="/research/support"]')).toBeTruthy();
      expect(container.querySelector('a[href="/research/reset-password"]')).toBeTruthy();
    });
    it("retains a confirmed owner across token-only refresh and remounts for another canonical scope", async () => {
      auth.memberSessionStatus = "authenticated";
      auth.member = member("a".repeat(64)); auth.memberToken = "synthetic-first";
      await mount();
      const original = container.querySelector(selector);
      expect(original).not.toBeNull();
      // This models a confirmed-owner rerender, not a guarantee through an auth checking/unmount phase.
      auth.member = member("a".repeat(64)); auth.memberToken = "synthetic-refreshed";
      await mount(); expect(container.querySelector(selector)).toBe(original);
      auth.member = member("b".repeat(64));
      await mount(); expect(container.querySelector(selector)).not.toBeNull();
      expect(container.querySelector(selector)).not.toBe(original);
    });
    it("removes a prior owner's form and refuses missing, malformed or unconfirmed member namespaces", async () => {
      auth.memberSessionStatus = "authenticated"; auth.member = member("a".repeat(64));
      await mount(); expect(container.querySelector(selector)).not.toBeNull();
      for (const value of [member(), member(""), member("synthetic-invalid"), null]) {
        auth.member = value;
        await mount();
        expect(container.querySelector(selector)).toBeNull();
        expect(container.querySelector('[data-testid="legacy-form"]')).toBeNull();
        expect(container.textContent).toContain("Your account could not be confirmed");
        expect(container.querySelector("a")?.getAttribute("href")).toBe("/research/support");
      }
    });
    it("remounts when leaving the confirmed member for the signed-out early-access boundary", async () => {
      auth.memberSessionStatus = "authenticated"; auth.member = member("a".repeat(64));
      await mount(); const original = container.querySelector(selector);
      expect(original).not.toBeNull();
      // The private entry hands its owner key to the form; the door's stub has no such attribute.
      expect(original?.getAttribute("data-owner")).toBe(entry === "private-entry" ? "a".repeat(64) : null);
      auth.member = null; auth.memberToken = null; auth.memberSessionStatus = "signed_out";
      await mount();
      expect(container.querySelector(selector)).not.toBeNull();
      expect(container.querySelector(selector)).not.toBe(original);
      expect(container.querySelector(selector)?.getAttribute("data-owner")).toBe(entry === "private-entry" ? "early-access-session" : null);
    });
  });
}

describe("stored confirmed reference across recovery and owner boundaries", () => {
  const record = () => window.sessionStorage.getItem(REQUEST_INTENT_RECEIPT_RECORD_KEY);
  function storeRecord(owner: string) {
    window.sessionStorage.setItem(REQUEST_INTENT_RECEIPT_RECORD_KEY, JSON.stringify({
      owner, publicReference: "XRI-30000000000040008000000000000001", createdAt: "2026-10-14T12:00:00.000Z", pageLoad: "earlier" }));
  }
  it.each(["recovery", "verification failure", "invalid scope"] as const)(
    "forgets the tab's confirmed reference on %s so it cannot reopen for the former member", async (boundary) => {
      storeRecord("a".repeat(64));
      auth.memberSessionStatus = boundary === "verification failure" ? "verification_failed" : "authenticated";
      auth.member = boundary === "verification failure" ? null : member(boundary === "invalid scope" ? "invalid" : "a".repeat(64));
      auth.recovery = boundary === "recovery" ? "pending" : "none";
      await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
      expect(container.querySelector('[data-testid="mixed-form"]')).toBeNull();
      expect(record()).toBeNull();
    });
  it("offers Start another request on the member's confirmed receipt, then remounts a clean door that forgets the record", async () => {
    auth.memberSessionStatus = "authenticated"; auth.member = member("a".repeat(64));
    await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="confirm synthetic receipt"]')!.click());
    expect(container.textContent).toContain("Request submitted");
    expect(container.querySelector('[data-testid="mixed-form"]')).toBeNull();
    storeRecord("a".repeat(64));
    const start = [...container.querySelectorAll("button")].find((button) => button.textContent === "Start another request");
    expect(start).toBeTruthy();
    await act(async () => start!.click());
    expect(container.querySelector('[data-testid="mixed-form"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Request submitted");
    expect(record()).toBeNull();
  });
  it.each([false, true])("puts the member's confirmed receipt heading at the page's level (embedded=%s)", async (embedded) => {
    auth.memberSessionStatus = "authenticated"; auth.member = member("a".repeat(64));
    await render(<OrderRequestEntry embedded={embedded} mode={{ kind: "mixed" }} />);
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="confirm synthetic receipt"]')!.click());
    expect(container.querySelector(embedded ? "h2" : "h1")?.textContent).toBe("Request submitted");
    expect(container.querySelectorAll("h1")).toHaveLength(embedded ? 0 : 1);
  });
  it("keeps the record through an ordinary confirmed member mount and while the session is being checked", async () => {
    storeRecord("a".repeat(64));
    auth.memberSessionStatus = "checking"; auth.memberChecking = true;
    await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
    expect(record()).not.toBeNull();
    auth.memberSessionStatus = "authenticated"; auth.memberChecking = false; auth.member = member("a".repeat(64));
    await render(<OrderRequestEntry mode={{ kind: "mixed" }} />);
    expect(container.querySelector('[data-testid="mixed-form"]')).not.toBeNull();
    expect(record()).not.toBeNull();
  });
});
