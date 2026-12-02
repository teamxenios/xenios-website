// @vitest-environment jsdom
// ONE STOREFRONT: /research/early-access shows the whole canonical catalog.
//
// Before this, the page rendered the 22-product opening set and the real
// 420-row catalog lived behind a separate /order-request link, so a customer
// looking at the storefront could not see most of what Xenios sells.
//
// These render the REAL route against stubbed server answers and assert what a
// customer would actually see: both sections present, retail prices on the
// cards, and each row's call to action matching the pathway the SERVER
// assigned it rather than anything the browser inferred from a price.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import EarlyAccessRoute from "./EarlyAccessRoute";
import { resetAssistedOrderConfigCache } from "../assisted-order/api";
import { ASSISTED_ORDER_FORM_ACKNOWLEDGMENTS, assistedOrderFormPair } from "@shared/research/assisted-order/form";
import { REQUEST_INTENT_ATTEMPT_KEY } from "../assisted-order/request-intent-attempt";
import { REQUEST_INTENT_RECEIPT_RECORD_KEY } from "../assisted-order/request-intent-continuation";
import { ASSISTED_ORDER_DRAFT_KEY } from "../assisted-order/draft-store";
import type { ResearchContextValue } from "../core";
type ResearchSnapshot = Pick<ResearchContextValue,
  "member" | "memberToken" | "memberChecking" | "memberSessionStatus" | "recovery">;
const researchStore = vi.hoisted(() => {
  let snapshot: ResearchSnapshot = { member: null, memberToken: null,
    memberChecking: false, memberSessionStatus: "signed_out", recovery: "none" };
  const listeners = new Set<() => void>();
  return {
    refreshMember: vi.fn(async () => undefined),
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    publish(next: ResearchSnapshot) {
      snapshot = next;
      for (const listener of [...listeners]) listener();
    },
  };
});
vi.mock("../core", async () => {
  const { useSyncExternalStore } = await import("react");
  return { useResearch: () => ({ ...useSyncExternalStore(
    researchStore.subscribe, researchStore.getSnapshot, researchStore.getSnapshot), refreshMember: researchStore.refreshMember }) };
});
vi.mock("../assisted-order/assisted-order.css", () => ({ default: {} }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const POLICIES = {
  "early-access-product-policy": {
    title: "Early Access Product Policy",
    updated: "November 2026",
    agreement: { kind: "early_access_terms", version: "v2" },
    sections: [{
      heading: "Research-only products",
      paragraphs: ["Products identified as research-only are supplied for laboratory research only."],
      bullets: [],
    }],
  },
};

/** The curated opening set the storefront shows as Featured. */
const FEATURED_UNITS = [
  {
    productId: "pc_bpc_1",
    variantId: "pcv_bpc_5",
    sku: "XEN-BPC-5",
    displayName: "BPC-157 Research Material",
    category: "Specialty research materials",
    strength: "5 MG",
    priceCents: 5600,
    currency: "USD",
    description: "Featured research peptide.",
    availability: "AVAILABLE",
    purchasable: true,
    quantityLimit: 20,
  },
];

/**
 * The canonical catalog page, as the assisted-order door returns it. One row
 * per pathway, each carrying the action label the SERVER assigned.
 */
const CANONICAL_ITEMS = [
  {
    productId: "pc_pep_1",
    variantId: "pcv_pep_1",
    productName: "Kisspeptin",
    family: "research_peptides_materials",
    channel: "Research Peptides & Materials",
    specification: "KISSPEPTIN 10 mg",
    format: null,
    packBasis: null,
    minimumQuantity: 1,
    maximumQuantity: 100,
    quantityIncrement: 1,
    unitPriceCents: 6500,
    currency: "USD",
    workflowMode: "direct_order_request",
    actionLabel: "Add to order request",
    accessNotice: null,
    researchUseOnly: true,
    catalogVersion: "catalog-v1",
    priceVersion: "price_1",
  },
  {
    productId: "pc_care_1",
    variantId: "pcv_care_1",
    productName: "Estradiol",
    family: "clinical_formulations_503a",
    channel: "503A Clinical Formulations",
    specification: "ESTRADIOL 1MG TABLET",
    format: null,
    packBasis: null,
    minimumQuantity: 1,
    maximumQuantity: 100,
    quantityIncrement: 1,
    // PRICED, and still never a direct sale. 242 live rows are exactly this.
    unitPriceCents: 125,
    currency: "USD",
    workflowMode: "provider_request",
    actionLabel: "Start provider workflow",
    accessNotice:
      "Fulfilled through the provider pathway. Not available for direct purchase.",
    researchUseOnly: false,
    catalogVersion: "catalog-v1",
    priceVersion: "price_2",
  },
  {
    productId: "pc_pending_1",
    variantId: "pcv_pending_1",
    productName: "BDNF",
    family: "research_peptides_materials",
    channel: "Research Peptides & Materials",
    specification: "BDNF (10mg)",
    format: null,
    packBasis: null,
    minimumQuantity: 1,
    maximumQuantity: 100,
    quantityIncrement: 1,
    // Priced, classification unfinished: askable, not buyable.
    unitPriceCents: 20000,
    currency: "USD",
    workflowMode: "request_activation",
    actionLabel: "Request activation",
    accessNotice:
      "Visible while classification and documentation are completed.",
    researchUseOnly: true,
    catalogVersion: "catalog-v1",
    priceVersion: "price_3",
  },
  {
    productId: "pc_unpriced_1",
    variantId: "pcv_unpriced_1",
    productName: "BAM15",
    family: "research_peptides_materials",
    channel: "Research Peptides & Materials",
    specification: "BAM15 500 mcg",
    format: null,
    packBasis: null,
    minimumQuantity: 1,
    maximumQuantity: 100,
    quantityIncrement: 1,
    // The ONLY honest "Price on request" in the shipped catalog.
    unitPriceCents: null,
    currency: "USD",
    workflowMode: "request_pricing",
    actionLabel: "Request pricing",
    accessNotice: null,
    researchUseOnly: true,
    catalogVersion: "catalog-v1",
    priceVersion: null,
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    json: async () => body,
  } as unknown as Response;
}

type AgreementFixture = "accepted" | "required" | "unverified" | "locked";

function stubFetch(options: {
  bridgeEnabled: boolean;
  mixedMode?: "off" | "on" | "unknown";
  agreement?: AgreementFixture;
  featuredUnits?: readonly unknown[];
  session?: "existing" | "fresh-open" | "locked";
  sessionReplies?: readonly Record<string, unknown>[];
  sessionStatus?: number;
  throwSessionReadsFirst?: number;
  malformedSessionReadsFirst?: number;
  unlock?: "ok" | "refused";
  recovery?: "saved" | "missing" | "malformed" | "error";
  submit?: "saved";
  contactAdmission?: "required" | "admitted";
  admissionStatusRead?: () => Promise<Response>;
}) {
  let sessionIssued = false;
  let sessionReads = 0;
  let contactAdmitted = options.contactAdmission === "admitted";
  const stub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (init?.method === "POST") {
      if (path.endsWith("/request-intents/admission")) {
        contactAdmitted = true;
        return jsonResponse({ admitted: true, policyRevision: "a".repeat(64), retentionSeconds: 7200 });
      }
      if (path.endsWith("/request-intents") && options.submit === "saved") return jsonResponse({
        kind: "unapproved_selection_request", requestId: "30000000-0000-4000-8000-000000000001",
        publicReference: "XRI-30000000000040008000000000000001", status: "pending_review",
        createdAt: "2026-10-14T12:00:00.000Z" });
      if (path.endsWith("/request-intents/recover")) {
        if (options.recovery === "error") return jsonResponse({ error: "request_intent_unavailable" }, 503);
        return jsonResponse({ receipt: options.recovery === "missing" ? null : options.recovery === "malformed"
          ? { publicReference: "invented-reference" }
          : { kind: "unapproved_selection_request", requestId: "30000000-0000-4000-8000-000000000001",
              publicReference: "XRI-30000000000040008000000000000001", status: "pending_review",
              createdAt: "2026-10-14T12:00:00.000Z" } });
      }
      if (path.endsWith("/early-access/unlock")) {
        if (options.unlock === "refused") return jsonResponse({ ok: false }, 503);
        sessionIssued = true;
        return jsonResponse({ ok: true });
      }
      if (path.endsWith("/early-access/agreements/accept")) {
        const submitted = JSON.parse(String(init.body ?? "{}")) as {
          kind?: unknown;
          version?: unknown;
        };
        return jsonResponse({
          kind: submitted.kind,
          version: submitted.version,
          alreadyAccepted: false,
        });
      }
      return jsonResponse({ ok: true });
    }
    if (path.endsWith("/early-access/session")) {
      const readIndex = sessionReads++;
      if (readIndex < (options.throwSessionReadsFirst ?? 0)) throw new TypeError("network");
      if (readIndex < (options.malformedSessionReadsFirst ?? 0)) return new Response("not JSON", { status: 200 });
      if (options.sessionStatus) return jsonResponse({ ok: false }, options.sessionStatus);
      if (options.sessionReplies?.length) {
        return jsonResponse(options.sessionReplies[Math.min(readIndex, options.sessionReplies.length - 1)]);
      }
      if (options.session === "locked") return jsonResponse({ authenticated: false, openAccess: false });
      if (options.session === "fresh-open" && !sessionIssued) {
        return jsonResponse({ authenticated: false, openAccess: true });
      }
      return jsonResponse({ authenticated: true, expiresAt: null });
    }
    if (path.endsWith("/research/policies")) return jsonResponse({ policies: POLICIES });
    if (path.endsWith("/early-access/agreements")) {
      if (options.agreement === "unverified") {
        return jsonResponse({ ok: false, code: "IDENTITY_REQUIRED" }, 403);
      }
      if (options.agreement === "locked") {
        return jsonResponse({ ok: false, code: "SESSION_REQUIRED" }, 401);
      }
      return jsonResponse({
        ok: true,
        required: [{ kind: "early_access_terms", version: "v2" }],
        accepted: options.agreement !== "required",
      });
    }
    if (path.endsWith("/early-access/catalog")) {
      return jsonResponse({ ok: true, units: options.featuredUnits ?? FEATURED_UNITS });
    }
    if (path.endsWith("/request-intents/config")) {
      if (options.mixedMode === "unknown") return jsonResponse({ enabled: false, error: "request_intent_unavailable" }, 503);
      if (options.mixedMode !== "on") return jsonResponse({ enabled: false, error: "request_intent_disabled" }, 503);
      return jsonResponse({ enabled: true, ...(options.contactAdmission ? { contactAdmissionRequired: true } : {}), requiredAgreements: [{ kind: "early_access_terms", version: "v2" }],
        formAcknowledgments: ASSISTED_ORDER_FORM_ACKNOWLEDGMENTS.map((ack) => ({
          id: ack.id, scope: ack.scope, ...assistedOrderFormPair(ack), copy: ack.copy,
        })) });
    }
    if (path.endsWith("/request-intents/admission")) {
      if (options.admissionStatusRead) return options.admissionStatusRead();
      return jsonResponse({ admitted: contactAdmitted, policyRevision: "a".repeat(64), retentionSeconds: 7200 });
    }
    if (path.includes("/request-intents/catalog")) {
      // Production closes catalog together with intake; recovery must not need it.
      if (options.mixedMode !== "on") return jsonResponse({ error: "request_intent_disabled" }, 503);
      const query = new URL(path, "https://synthetic.invalid").searchParams;
      const rows = CANONICAL_ITEMS.filter((row) => !query.get("family") || row.family === query.get("family")).map((row) => ({
        ...row, unitPriceCents: row.workflowMode === "provider_request" ? null : row.unitPriceCents,
        sourceSelection: { family: row.family, slug: row.productName.toLowerCase(), variantId: row.variantId },
        selectableForReview: true, intentExclusion: null, clinicalReviewRequired: row.workflowMode === "provider_request",
        sourceDisplayState: "request_access", sourceVariantDisplayState: "request_access", sourceRefusal: null,
      }));
      return jsonResponse({ items: rows, total: rows.length, page: Number(query.get("page") ?? 1),
        pageSize: Number(query.get("pageSize") ?? 24), families: ["research_peptides_materials", "clinical_formulations_503a"],
        channels: [], workflowModes: [] });
    }
    if (path.includes("/assisted-orders/config")) {
      return jsonResponse({
        enabled: options.bridgeEnabled,
        code: null,
        formId: "assisted_order_form_v1",
        requiredAgreements: [],
        formAcknowledgments: [],
      });
    }
    if (path.includes("/assisted-orders/catalog")) {
      return jsonResponse({
        items: CANONICAL_ITEMS,
        total: CANONICAL_ITEMS.length,
        page: 1,
        pageSize: 24,
        families: ["research_peptides_materials", "clinical_formulations_503a"],
        channels: ["Research Peptides & Materials", "503A Clinical Formulations"],
        workflowModes: [
          "direct_order_request",
          "provider_request",
          "request_activation",
          "request_pricing",
        ],
      });
    }
    if (path.endsWith("/early-access/cart/capability")) {
      return jsonResponse({ ok: false, code: "NOT_FOUND" }, 404);
    }
    return jsonResponse({ ok: true });
  });
  vi.stubGlobal("fetch", stub);
  return stub;
}

async function settleStorefront() {
  // Let the catalog fetches and the lazy chunk settle.
  for (let tick = 0; tick < 40; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}
async function renderStorefront(requestOnly = false) {
  await act(async () => { root.render(<EarlyAccessRoute requestOnly={requestOnly} />); });
  await settleStorefront();
  return container.textContent ?? "";
}

beforeEach(() => {
  // The assisted-order config request is shared across the three components
  // that ask for it, so it is cached for the page load. Each test stubs its
  // own fetch, so the cache has to start cold or a later test reuses an
  // earlier test's answer and never calls its own stub.
  resetAssistedOrderConfigCache();
  researchStore.refreshMember.mockClear();
  researchStore.publish({ member: null, memberToken: null, memberChecking: false,
    memberSessionStatus: "signed_out", recovery: "none" });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/research/early-access");
});

describe("the login-free request-only entry", () => {
  const catalogPresentationSelector = [
    "details.xenios-order-optional-guide", ".xenios-order-catalog-toolbar",
    '[data-testid="request-catalog-search"]', "article.xenios-order-card",
  ].join(", ");
  function expectNoCatalogPresentation() {
    expect(container.querySelector(catalogPresentationSelector)).toBeNull();
  }
  async function waitForAdd(surface: "guest" | "member" = "guest") {
    let add: HTMLButtonElement | undefined;
    for (let attempt = 0; attempt < 60 && !add; attempt += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
      add = [...container.querySelectorAll("button")].find((button) => surface === "guest"
        ? button.getAttribute("aria-label") === "Add to quote cart: Kisspeptin, KISSPEPTIN 10 mg"
        : button.textContent === "Add Kisspeptin to quote cart");
    }
    expect(add).toBeTruthy();
    return add!;
  }
  function continueButton() {
    return [...container.querySelectorAll("button")].find((button) =>
      button.textContent === "Continue to details")!;
  }
  function retryButton() {
    const button = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === "Try again");
    expect(button).toBeTruthy();
    return button!;
  }
  function fallbackSupport() {
    return container.querySelector('[role="alert"] a[href="/research/support"], [role="status"] a[href="/research/support"]');
  }
  function expectOuterHelp() {
    expectNoCatalogPresentation();
    const help = container.querySelector('[data-testid="quick-order-outer-help"]');
    expect(help?.getAttribute("aria-label")).toBe("Catalog and ordering help");
    const link = help?.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/research/support");
    expect(link?.textContent).toBe("Contact support");
    expect(container.querySelectorAll('a[href^="sms:"], a[href^="tel:"]')).toHaveLength(0);
    expect(help?.textContent).toContain("Contacting support does not submit this request, place an order, confirm availability or approve treatment.");
    expect(help?.textContent).toContain("Do not include medical information or payment details.");
    const support = fallbackSupport();
    if (support) expect(support.compareDocumentPosition(help!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  function expectPublicSupport() {
    expectOuterHelp();
    expect(fallbackSupport()?.textContent).toBe("Contact support");
    expect(container.querySelector('a[href="/support"]')).toBeNull();
    expect(container.querySelector('input[type="password"]')).toBeNull();
  }
  function sessionReads(fetch: ReturnType<typeof stubFetch>) {
    return fetch.mock.calls.filter(([url]) => String(url).endsWith("/early-access/session"));
  }
  function unlockPosts(fetch: ReturnType<typeof stubFetch>) {
    return fetch.mock.calls.filter(([url, init]) => String(url).endsWith("/early-access/unlock") && init?.method === "POST");
  }
  it.each(["session", "request-path"] as const)("shows passive outer help while %s is pending and removes it when the eligible form mounts", async (phase) => {
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on" });
    const original = fetch.getMockImplementation()!;
    const path = phase === "session" ? "/api/research/early-access/session" : "/api/research/early-access/request-intents/config";
    let resume!: (response: Response) => void;
    let held = false;
    const pending = new Promise<Response>((resolve) => { resume = resolve; });
    fetch.mockImplementation((input, init) => {
      if (!held && String(input) === path) {
        held = true;
        return pending;
      }
      return original(input, init);
    });
    await renderStorefront(true);
    expect(container.textContent).toContain(phase === "session" ? "Preparing the request form" : "Checking the current request path");
    expectOuterHelp();
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(container.querySelector('[data-testid="quick-order-agreement-mount"]')).toBeNull();
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    const link = container.querySelector<HTMLAnchorElement>('[data-testid="quick-order-outer-help"] a[href="/research/support"]')!;
    const beforeFetches = fetch.mock.calls.length;
    const beforeLocation = window.location.href;
    const storageWrite = vi.spyOn(Storage.prototype, "setItem");
    const open = vi.spyOn(window, "open");
    try {
      link.addEventListener("click", (event) => event.preventDefault(), { once: true });
      await act(async () => { link.click(); });
      expect(fetch).toHaveBeenCalledTimes(beforeFetches);
      expect(storageWrite).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      expect(window.location.href).toBe(beforeLocation);
    } finally {
      storageWrite.mockRestore();
      open.mockRestore();
    }
    await act(async () => { resume(await original(path)); });
    await renderStorefront(true);
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="quick-order-agreement-mount"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="quick-order-outer-help"]')).toBeNull();
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  });
  it("shows a truthful retry after a refused anonymous unlock and recovers without reloading", async () => {
    window.history.replaceState(null, "", "/research/early-access/order-request");
    const options = { bridgeEnabled: true, mixedMode: "on" as const, session: "fresh-open" as const,
      unlock: "refused" as "ok" | "refused" };
    const fetch = stubFetch(options);
    await renderStorefront(true);
    expect(container.textContent).toContain("could not be confirmed right now");
    expect(container.textContent).not.toContain("is not available here yet");
    expectPublicSupport();
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(sessionReads(fetch)).toHaveLength(1);
    expect(unlockPosts(fetch)).toHaveLength(1);
    options.unlock = "ok";
    await act(async () => { retryButton().click(); });
    await renderStorefront(true);
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="quick-order-agreement-mount"]')).toBeTruthy();
    expect(sessionReads(fetch)).toHaveLength(3);
    expect(unlockPosts(fetch)).toHaveLength(2);
    expect(window.location.pathname).toBe("/research/early-access/order-request");
  });
  it.each(["network", "malformed"] as const)("recovers from a %s session answer through one explicit retry", async (fault) => {
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on", session: "fresh-open",
      throwSessionReadsFirst: fault === "network" ? 1 : 0,
      malformedSessionReadsFirst: fault === "malformed" ? 1 : 0 });
    await renderStorefront(true);
    expect(container.textContent).toContain("could not be confirmed right now");
    expectPublicSupport();
    expect(sessionReads(fetch)).toHaveLength(1);
    expect(unlockPosts(fetch)).toHaveLength(0);
    await act(async () => { retryButton().click(); });
    await renderStorefront(true);
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(sessionReads(fetch)).toHaveLength(3);
    expect(unlockPosts(fetch)).toHaveLength(1);
  });
  it.each(["network", "malformed", "server"] as const)("keeps attempt and draft context after a %s fault", async (fault) => {
    const attempt = JSON.stringify({ key: "10000000-0000-4000-8000-000000000001",
      acceptedAt: "2026-10-14T12:00:00Z", state: "in_flight" });
    const draft = JSON.stringify({ idempotencyKey: "retained-legacy-attempt", selections: [],
      acceptedAt: "2026-10-14T12:00:00Z", attemptState: "uncertain", step: "review" });
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, attempt);
    window.sessionStorage.setItem(ASSISTED_ORDER_DRAFT_KEY, draft);
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on",
      throwSessionReadsFirst: fault === "network" ? 1 : 0,
      malformedSessionReadsFirst: fault === "malformed" ? 1 : 0,
      sessionStatus: fault === "server" ? 500 : undefined });
    await renderStorefront(true);
    expect(container.textContent).toContain("could not be confirmed right now");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(attempt);
    expect(window.sessionStorage.getItem(ASSISTED_ORDER_DRAFT_KEY)).toBe(draft);
    expect(unlockPosts(fetch)).toHaveLength(0);
    expectPublicSupport();
  });
  it("recovers from a 503 session answer through an explicit retry without reloading", async () => {
    window.history.replaceState(null, "", "/research/early-access/order-request");
    const options = { bridgeEnabled: true, mixedMode: "on" as const, session: "fresh-open" as const,
      sessionStatus: 503 as number | undefined };
    const fetch = stubFetch(options);
    await renderStorefront(true);
    expect(container.textContent).toContain("could not be confirmed right now");
    expect(container.textContent).not.toContain("not available in this environment");
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(sessionReads(fetch)).toHaveLength(1);
    expect(unlockPosts(fetch)).toHaveLength(0);
    expectPublicSupport();
    options.sessionStatus = undefined;
    await act(async () => { retryButton().click(); });
    await renderStorefront(true);
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="quick-order-agreement-mount"]')).toBeTruthy();
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(sessionReads(fetch)).toHaveLength(3);
    expect(unlockPosts(fetch)).toHaveLength(1);
    expect(window.location.pathname).toBe("/research/early-access/order-request");
    expect(container.querySelector('[data-testid="quick-order-outer-help"]')).toBeNull();
  });
  it("preserves attempt and draft through 503 recovery and retains duplicate-review protection", async () => {
    const acceptedAt = new Date().toISOString();
    const attempt = JSON.stringify({ key: "10000000-0000-4000-8000-000000000001",
      acceptedAt, state: "in_flight" });
    const draft = JSON.stringify({ idempotencyKey: "retained-legacy-attempt", selections: [],
      acceptedAt, attemptState: "uncertain", step: "review" });
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, attempt);
    window.sessionStorage.setItem(ASSISTED_ORDER_DRAFT_KEY, draft);
    const options = { bridgeEnabled: true, mixedMode: "on" as const, session: "existing" as const,
      sessionStatus: 503 as number | undefined };
    const fetch = stubFetch(options);
    await renderStorefront(true);
    expect(container.textContent).toContain("could not be confirmed right now");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(attempt);
    expect(window.sessionStorage.getItem(ASSISTED_ORDER_DRAFT_KEY)).toBe(draft);
    expect(sessionReads(fetch)).toHaveLength(1);
    expect(unlockPosts(fetch)).toHaveLength(0);
    expectPublicSupport();
    options.sessionStatus = undefined;
    await act(async () => { retryButton().click(); });
    await renderStorefront(true);
    expect(container.textContent).not.toContain("could not be confirmed right now");
    expect(container.textContent).toContain("Do not create a replacement until staff check for duplicates");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(attempt);
    expect(window.sessionStorage.getItem(ASSISTED_ORDER_DRAFT_KEY)).toBe(draft);
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Try again")).toBe(false);
    expect(sessionReads(fetch)).toHaveLength(2);
    expect(unlockPosts(fetch)).toHaveLength(0);
    expectPublicSupport();
  });
  it("keeps a deployment 404 closed without an unlock or retry loop", async () => {
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on", sessionStatus: 404 });
    await renderStorefront(true);
    expect(container.textContent).toContain("not available in this environment");
    expect(container.textContent).not.toContain("could not be confirmed right now");
    expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Try again")).toBe(false);
    expect(sessionReads(fetch)).toHaveLength(1);
    expect(unlockPosts(fetch)).toHaveLength(0);
    expectPublicSupport();
  });
  it("cancels the real unread 404 stream without awaiting cleanup or forgetting the same attempt", async () => {
    const attempt = JSON.stringify({ key: "10000000-0000-4000-8000-000000000001",
      acceptedAt: "2026-11-19T12:00:00.000Z", state: "uncertain" });
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, attempt);
    let finishCancel!: () => void;
    const cancelCompletion = new Promise<void>((resolve) => { finishCancel = resolve; });
    const cancelled = vi.fn(() => cancelCompletion);
    const stream = new ReadableStream<Uint8Array>({
      // Leave a real response body unread and open, as in the browser failure.
      start(controller) { controller.enqueue(new TextEncoder().encode('{"authenticated":true,"openAccess":true}')); },
      cancel: cancelled,
    });
    const response = new Response(stream, { status: 404, headers: { "Content-Type": "application/json" } });
    const parsed = vi.spyOn(response, "json");
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on", sessionStatus: 404 });
    const original = fetch.getMockImplementation()!;
    fetch.mockImplementation((input, init) => String(input).endsWith("/early-access/session")
      ? Promise.resolve(response) : original(input, init));
    try {
      await renderStorefront(true);
      // The underlying cancel is still unsettled; the closed UI cannot wait for it.
      expect(cancelled).toHaveBeenCalledTimes(1);
      expect(response.bodyUsed).toBe(true);
      expect(parsed).not.toHaveBeenCalled();
      expect(container.textContent).toContain("not available in this environment");
      expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
      expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
      expect(sessionReads(fetch)).toHaveLength(1);
      expect(unlockPosts(fetch)).toHaveLength(0);
      expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
      expect(fetch.mock.calls.filter(([input]) => String(input).includes("/admission"))).toHaveLength(0);
      expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(attempt);
      expectPublicSupport();
    } finally {
      await act(async () => { finishCancel(); await cancelCompletion; });
    }
  });
  it.each(["reject", "throw", "missing"] as const)("keeps the 404 closed when body cleanup is %s", async (mode) => {
    const response = mode === "missing" ? jsonResponse({ authenticated: true, openAccess: true }, 404)
      : new Response(new ReadableStream<Uint8Array>(), { status: 404 });
    const parsed = vi.spyOn(response, "json");
    const cancel = response.body ? vi.spyOn(response.body, "cancel") : null;
    if (mode === "reject") cancel!.mockRejectedValueOnce(new Error("Synthetic cleanup rejection"));
    if (mode === "throw") cancel!.mockImplementationOnce(() => { throw new Error("Synthetic cleanup throw"); });
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on", sessionStatus: 404 });
    const original = fetch.getMockImplementation()!;
    fetch.mockImplementation((input, init) => String(input).endsWith("/early-access/session")
      ? Promise.resolve(response) : original(input, init));
    await renderStorefront(true);
    if (cancel) expect(cancel).toHaveBeenCalledTimes(1);
    expect(parsed).not.toHaveBeenCalled();
    expect(container.textContent).toContain("not available in this environment");
    expect(sessionReads(fetch)).toHaveLength(1);
    expect(unlockPosts(fetch)).toHaveLength(0);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    expect(fetch.mock.calls.filter(([input]) => String(input).includes("/admission"))).toHaveLength(0);
  });
  it("bounds repeated open-access answers rather than retrying automatically", async () => {
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on",
      sessionReplies: [{ authenticated: false, openAccess: true }] });
    await renderStorefront(true);
    expect(container.textContent).toContain("could not be confirmed right now");
    expect(sessionReads(fetch)).toHaveLength(2);
    expect(unlockPosts(fetch)).toHaveLength(1);
    expectPublicSupport();
  });
  it("offers a bounded retry after repeated expired answers and reopens only on fresh authority", async () => {
    const options = { bridgeEnabled: true, mixedMode: "on" as const,
      sessionReplies: [{ authenticated: true, expiresAt: new Date(Date.now() - 60_000).toISOString() }] as Record<string, unknown>[] };
    const fetch = stubFetch(options);
    await renderStorefront(true);
    expect(container.textContent).toContain("could not be confirmed right now");
    expect(sessionReads(fetch)).toHaveLength(2);
    expectPublicSupport();
    options.sessionReplies = [{ authenticated: true, expiresAt: null }];
    await act(async () => { retryButton().click(); });
    await renderStorefront(true);
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(sessionReads(fetch)).toHaveLength(3);
    expect(unlockPosts(fetch)).toHaveLength(0);
  });
  it("ignores a second retry click while the first authoritative read is in flight", async () => {
    const options = { bridgeEnabled: true, mixedMode: "on" as const, session: "fresh-open" as const,
      unlock: "refused" as "ok" | "refused" };
    const fetch = stubFetch(options);
    await renderStorefront(true);
    const retry = retryButton();
    const original = fetch.getMockImplementation()!;
    let resume!: (response: Response) => void;
    let holdNextRead = true;
    const pending = new Promise<Response>((resolve) => { resume = resolve; });
    fetch.mockImplementation((input, init) => {
      if (String(input).endsWith("/early-access/session") && holdNextRead) {
        holdNextRead = false;
        return pending;
      }
      return original(input, init);
    });
    act(() => { retry.click(); retry.click(); });
    expect(sessionReads(fetch)).toHaveLength(2);
    expect(unlockPosts(fetch)).toHaveLength(1);
    expect(container.textContent).toContain("Preparing the request form");
    expectOuterHelp();
    options.unlock = "ok";
    await act(async () => { resume(jsonResponse({ authenticated: false, openAccess: true })); });
    await renderStorefront(true);
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(sessionReads(fetch)).toHaveLength(3);
    expect(unlockPosts(fetch)).toHaveLength(2);
  });
  it.each([
    ["/research/early-access/order-request", "Quick Order"],
    ["/earlyaccess", "Early Access"],
  ] as const)("bootstraps a fresh signed-out browser at %s and loads the mixed catalog", async (pathname, heading) => {
    window.history.replaceState(null, "", pathname);
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on", session: "fresh-open" });
    await renderStorefront(true);
    await waitForAdd();
    expect(container.querySelector("h1")?.textContent).toBe(heading);
    const guide = container.querySelector<HTMLDetailsElement>("details.xenios-order-optional-guide");
    const target = container.querySelector<HTMLElement>("#early-access-catalog");
    const search = container.querySelector<HTMLInputElement>('[data-testid="request-catalog-search"]');
    expect(guide?.querySelector("summary")?.textContent).toBe("Help me browse (optional)");
    expect(guide?.open).toBe(false);
    expect(target?.tagName).toBe("H2");
    expect(target?.textContent).toBe("Browse the catalog");
    expect(target?.tabIndex).toBe(-1);
    expect(search).toBeTruthy();
    expect(search?.closest("label")?.textContent).toBe("Search catalog");
    const toolbar = search?.closest(".xenios-order-catalog-toolbar");
    expect(toolbar).toBeTruthy();
    expect(target!.compareDocumentPosition(search!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toolbar!.compareDocumentPosition(guide!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The embedded form sits below the page heading, so the page keeps one h1.
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(container.querySelector('[data-testid="early-access-featured-catalog"]')).toBeNull();
    expect(container.querySelector('[data-testid="early-access-checkout-mount"]')).toBeNull();
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(container.querySelector('a[href*="/member/login"]')).toBeNull();
    expect(guide?.closest('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(target?.closest('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(container.textContent).toContain("Clinical review required. Not a prescription.");
    expect(target?.parentElement?.textContent).toContain("It does not approve treatment, create a prescription, collect payment or place a supplier order.");
    expect(container.querySelector('.xenios-order-card[data-product-id="pc_pep_1"] .xenios-order-card-meta')?.textContent)
      .toContain("Research Use Only. Nonclinical use only.");
    expect(fetch.mock.calls.some(([url, init]) => String(url).includes("/request-intents/catalog") && init?.method !== "POST")).toBe(true);
    const unlocks = fetch.mock.calls.filter(([url, init]) =>
      String(url).endsWith("/early-access/unlock") && init?.method === "POST");
    expect(unlocks).toHaveLength(1);
    expect(unlocks[0][1]?.body).toBe("{}");
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/early-access/session"))).toHaveLength(2);
    expect(fetch.mock.calls.every(([, init]) => !new Headers(init?.headers).has("Authorization"))).toBe(true);
    expect(fetch.mock.calls.some(([url]) => String(url).includes("/member/"))).toBe(false);
  });
  it("preserves the closed staging gate without presenting a customer password or bypassing it", async () => {
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on", session: "locked" });
    await renderStorefront(true);
    expect(container.textContent).toContain("not available in this environment");
    expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Try again")).toBe(false);
    expect(fallbackSupport()?.textContent).toBe("Contact support");
    expect(container.querySelector('a[href="/support"]')).toBeNull();
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/early-access/unlock"))).toBe(false);
    expect(sessionReads(fetch)).toHaveLength(1);
  });
  it.each(["off", "unknown"] as const)("never falls back to legacy checkout when mixed mode is %s", async (mixedMode) => {
    stubFetch({ bridgeEnabled: true, mixedMode });
    await renderStorefront(true);
    expect(container.textContent).toContain("The request form is currently unavailable");
    expectOuterHelp();
    expect(fallbackSupport()?.textContent).toBe("Contact support");
    expect(container.querySelector('a[href="/support"]')).toBeNull();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(container.querySelector('[data-testid="early-access-featured-catalog"]')).toBeNull();
    expect(container.querySelector('[data-testid="early-access-checkout-mount"]')).toBeNull();
  });
  const earlierReference = "XRI-30000000000040008000000000000002";
  const receiptMember = { firstName: "Synthetic", status: "active", applicationStatus: null, cartScope: "a".repeat(64) };
  function seedEarlierReceipt(owner = receiptMember.cartScope) {
    window.sessionStorage.setItem(REQUEST_INTENT_RECEIPT_RECORD_KEY, JSON.stringify({
      owner, publicReference: earlierReference,
      createdAt: "2026-10-14T12:00:00Z", pageLoad: "earlier-page-load",
    }));
  }
  it.each(["off", "unknown"] as const)("reopens the verified member receipt with %s intake and leaves the form closed", async (mixedMode) => {
    seedEarlierReceipt();
    researchStore.publish({ member: receiptMember, memberToken: "synthetic-A", memberChecking: false,
      memberSessionStatus: "authenticated", recovery: "none" });
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode });
    await renderStorefront(true);
    expect(container.textContent).toContain(earlierReference);
    expect(container.textContent).toContain("This reference was confirmed earlier in this browser tab.");
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector("h1")?.textContent).toBe("Quick Order");
    expect([...container.querySelectorAll("h2")].some((heading) => heading.textContent === "Your submitted request")).toBe(true);
    expectNoCatalogPresentation();
    expect(container.querySelector('[data-testid="request-next-steps"]')).toBeNull();
    expect(container.textContent).not.toContain("The request form is currently unavailable");
    expect(container.textContent).not.toContain("Start another request");
    expect(container.textContent).not.toContain("Check saved request");
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(container.querySelector('[data-testid="quick-order-agreement-mount"]')).toBeNull();
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/request-intents/config"))).toHaveLength(1);
    expect(fetch.mock.calls.some(([url, init]) => init?.method === "POST"
      || String(url).includes("/request-intents/catalog") || String(url).endsWith("/early-access/agreements"))).toBe(false);
  });

  it("keeps fresh-request instructions out of an open-intake reopened receipt", async () => {
    window.history.replaceState(null, "", "/earlyaccess");
    seedEarlierReceipt();
    researchStore.publish({ member: receiptMember, memberToken: "synthetic-A", memberChecking: false,
      memberSessionStatus: "authenticated", recovery: "none" });
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on" });
    let showedCatalogPresentation = false;
    const observer = new MutationObserver((records) => {
      showedCatalogPresentation ||= records.some(({ addedNodes }) => Array.from(addedNodes).some((node) =>
        node instanceof Element && (node.matches(catalogPresentationSelector) || node.querySelector(catalogPresentationSelector))));
    });
    observer.observe(container, { childList: true, subtree: true });
    try {
      await renderStorefront(true);
    } finally {
      observer.disconnect();
    }

    expect(showedCatalogPresentation).toBe(false);
    expect(container.textContent).toContain(earlierReference);
    expect(container.textContent).toContain("This reference was confirmed earlier in this browser tab.");
    expectNoCatalogPresentation();
    expect(container.querySelector("#early-access-catalog")).toBeNull();
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(fetch.mock.calls.some(([url, init]) => init?.method === "POST"
      || String(url).includes("/request-intents/catalog"))).toBe(false);
  });

  it("keeps the catalog guide out while an open Early Access session is blocked by account verification", async () => {
    window.history.replaceState(null, "", "/earlyaccess");
    researchStore.publish({ member: null, memberToken: null, memberChecking: false,
      memberSessionStatus: "verification_failed", recovery: "none" });
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on" });
    await renderStorefront(true);

    expect(container.textContent).toContain("Your account could not be verified right now. This does not mean a password reset is required.");
    expect([...container.querySelectorAll("button")].some(button => button.textContent === "Retry account check")).toBe(true);
    expect([...container.querySelectorAll("button")].some(button => button.textContent === "Browse the catalog")).toBe(true);
    expect(fallbackSupport()?.textContent).toBe("Contact support");
    expectNoCatalogPresentation();
    expect(container.querySelector("#early-access-catalog")).toBeNull();
    expect(fetch.mock.calls.some(([url, init]) => init?.method === "POST"
      || String(url).includes("/request-intents/catalog"))).toBe(false);
  });

  it.each(["guest", "unknown"] as const)("withholds a closed-intake receipt from a %s session", async (session) => {
    seedEarlierReceipt(session === "guest" ? "early-access-session" : receiptMember.cartScope);
    if (session === "unknown") {
      researchStore.publish({ member: receiptMember, memberToken: null, memberChecking: true,
        memberSessionStatus: "checking", recovery: "none" });
    }
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "unknown" });
    await renderStorefront(true);
    expect(container.textContent).not.toContain(earlierReference);
    expect(container.textContent).not.toContain("Check saved request");
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(fetch.mock.calls.some(([url, init]) => init?.method === "POST"
      || String(url).includes("/request-intents/catalog"))).toBe(false);
  });

  const mixedMarker = JSON.stringify({ key: "10000000-0000-4000-8000-000000000001",
    acceptedAt: "2026-10-14T12:00:00Z", state: "uncertain" });
  function recoverButton() {
    const button = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === "Check saved request");
    expect(button).toBeTruthy();
    return button!;
  }
  function recoveryPosts(fetch: ReturnType<typeof stubFetch>) {
    return fetch.mock.calls.filter(([url, init]) => String(url).endsWith("/request-intents/recover") && init?.method === "POST");
  }
  function expectRecoveryOnly(fetch: ReturnType<typeof stubFetch>) {
    expectNoCatalogPresentation();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(container.querySelector('input[name="name"]')).toBeNull();
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(container.querySelector('[data-testid="quick-order-agreement-mount"]')).toBeNull();
    expect(container.querySelectorAll('section[aria-label="Catalog and ordering help"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="quick-order-outer-help"]')).toBeNull();
    expect(fetch.mock.calls.filter(([url]) => String(url).includes("/request-intents/catalog"))).toHaveLength(0);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toEqual(recoveryPosts(fetch));
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/early-access/agreements"))).toHaveLength(0);
  }
  it("keeps recovery exclusive when the verified member also has an earlier confirmed receipt", async () => {
    seedEarlierReceipt();
    researchStore.publish({ member: receiptMember, memberToken: "synthetic-A", memberChecking: false,
      memberSessionStatus: "authenticated", recovery: "none" });
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "off" });
    await renderStorefront(true);

    expect(container.textContent).toContain("Check your earlier request");
    expect(recoverButton()).toBeTruthy();
    expect(container.textContent).not.toContain(earlierReference);
    expect(container.textContent).not.toContain("Request submitted");
    expect(container.textContent).not.toContain("Your submitted request");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(mixedMarker);
    expectRecoveryOnly(fetch);
    expect(recoveryPosts(fetch)).toHaveLength(0);
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/request-intents/config"))).toHaveLength(1);
  });

  it.each([
    { mixedMode: "off" as const, bridgeEnabled: false }, { mixedMode: "off" as const, bridgeEnabled: true },
    { mixedMode: "unknown" as const, bridgeEnabled: false }, { mixedMode: "unknown" as const, bridgeEnabled: true },
  ])("recovers the retained mixed attempt with $mixedMode intake and bridge $bridgeEnabled", async (options) => {
    seedEarlierReceipt("early-access-session");
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const fetch = stubFetch({ ...options, agreement: "required" });
    await renderStorefront(true);
    expect(container.textContent).toContain("Check your earlier request");
    expect(container.textContent).not.toContain(earlierReference);
    expect(container.textContent).not.toContain("The request form is currently unavailable");
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeTruthy();
    expectRecoveryOnly(fetch);
    expect(recoveryPosts(fetch)).toHaveLength(0);
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(mixedMarker);
    await act(async () => { recoverButton().click(); });
    expect(recoveryPosts(fetch)).toHaveLength(1);
    expect(JSON.parse(String(recoveryPosts(fetch)[0][1]?.body))).toEqual({ idempotencyKey: JSON.parse(mixedMarker).key });
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
    // Parent rerenders must not replace the confirmed receipt with a closed or legacy door.
    await renderStorefront(true);
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    expectRecoveryOnly(fetch);
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/request-intents/config"))).toHaveLength(1);
  });
  it("keeps the required agreement reachable after a parent-driven inner remount while intake is open", async () => {
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", agreement: "required" });
    await renderStorefront(true);
    const shell = container.querySelector('[data-testid="quick-order-request-only"]');
    expect(shell).toBeTruthy();
    expect(container.querySelector('[data-testid="quick-order-agreement-mount"]')).toBeTruthy();
    expect(recoveryPosts(fetch)).toHaveLength(0);

    await act(async () => { recoverButton().click(); });
    expect(recoveryPosts(fetch)).toHaveLength(1);
    expect(JSON.parse(String(recoveryPosts(fetch)[0][1]?.body))).toEqual({ idempotencyKey: JSON.parse(mixedMarker).key });
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();

    // Remount the real inner entry without replacing the outer route or owner.
    act(() => researchStore.publish({ member: null, memberToken: null, memberChecking: true,
      memberSessionStatus: "checking", recovery: "none" }));
    await renderStorefront(true);
    expect(container.textContent).toContain("Checking your existing session");
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    act(() => researchStore.publish({ member: null, memberToken: null, memberChecking: false,
      memberSessionStatus: "signed_out", recovery: "none" }));
    await renderStorefront(true);
    expect(container.querySelector('[data-testid="request-catalog-policy-gate"]')).toBeTruthy();
    expect(fetch.mock.calls.some(([url]) => String(url).includes("/request-intents/catalog"))).toBe(false);
    expect(container.querySelector('[data-testid="quick-order-request-only"]')).toBe(shell);
    expect(sessionReads(fetch)).toHaveLength(1);
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();

    const checkbox = container.querySelector<HTMLInputElement>('[data-testid="early-access-agreement-checkbox"]');
    expect(checkbox).toBeTruthy();
    expect(checkbox!.checked).toBe(false);
    expect(container.querySelector('[data-testid="request-action-bar-primary"]')).toBeNull();
    expect(container.querySelector('input[name="name"]')).toBeNull();
    act(() => checkbox!.click());
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="early-access-agreement-submit"]')!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const posts = fetch.mock.calls.filter(([, init]) => init?.method === "POST");
    const acceptances = posts.filter(([url]) => String(url).endsWith("/early-access/agreements/accept"));
    expect(acceptances).toHaveLength(1);
    expect(JSON.parse(String(acceptances[0][1]?.body))).toMatchObject({ kind: "early_access_terms", version: "v2" });
    expect(posts).toHaveLength(2); // One recovery and one explicit legal acceptance.
    expect(recoveryPosts(fetch)).toHaveLength(1);
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
    const add = await waitForAdd();
    act(() => add.click());
    expect(continueButton().matches(":disabled")).toBe(false);
    act(() => continueButton().click());
    expect(container.querySelector('input[name="name"]')).toBeTruthy();
  });
  it.each(["same-member verification", "owner-key change"] as const)(
    "retains the same-member receipt or reaches the agreement after an owner change: %s", async (transition) => {
      const member = { firstName: "Fixture", status: "active" as const,
        applicationStatus: null, cartScope: "a".repeat(64) };
      researchStore.publish({ member, memberToken: "synthetic-before", memberChecking: false,
        memberSessionStatus: "authenticated", recovery: "none" });
      window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
      const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", agreement: "required" });
      const render = vi.spyOn(root, "render");
      const stableRoute = <EarlyAccessRoute requestOnly />;
      await act(async () => { root.render(stableRoute); });
      await settleStorefront();
      const shell = container.querySelector('[data-testid="quick-order-request-only"]');
      await act(async () => { recoverButton().click(); });
      expect(recoveryPosts(fetch)).toHaveLength(1);
      expect(JSON.parse(String(recoveryPosts(fetch)[0][1]?.body))).toEqual({ idempotencyKey: JSON.parse(mixedMarker).key });
      expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
      expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
      if (transition === "same-member verification") {
        await act(async () => researchStore.publish({ member: null, memberToken: null,
          memberChecking: true, memberSessionStatus: "checking", recovery: "none" }));
        await settleStorefront();
        expect(container.textContent).toContain("Checking your existing session");
        expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
        await act(async () => researchStore.publish({ member, memberToken: "synthetic-refreshed",
          memberChecking: false, memberSessionStatus: "authenticated", recovery: "none" }));
      } else {
        await act(async () => researchStore.publish({ member: null, memberToken: null,
          memberChecking: false, memberSessionStatus: "signed_out", recovery: "none" }));
      }
      // Only actual subscribers update. There is no root.render between flips.
      await settleStorefront();
      if (transition === "same-member verification") {
        expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
        expectNoCatalogPresentation();
        expect(container.querySelector('input[name="name"]')).toBeNull();
        expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
        expect(render).toHaveBeenCalledTimes(1);
        return;
      }
      expect(container.querySelector('[data-testid="request-catalog-policy-gate"]')).toBeTruthy();
      expect(render).toHaveBeenCalledTimes(1);
      expect(container.querySelector('[data-testid="quick-order-request-only"]')).toBe(shell);
      expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
      expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
      expect(sessionReads(fetch)).toHaveLength(1);
      const checkbox = container.querySelector<HTMLInputElement>('[data-testid="early-access-agreement-checkbox"]');
      expect(checkbox).toBeTruthy();
      expect(checkbox!.checked).toBe(false);
      expect(container.querySelector('[data-testid="request-action-bar-primary"]')).toBeNull();
      expect(container.querySelector('input[name="name"]')).toBeNull();
      act(() => checkbox!.click());
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="early-access-agreement-submit"]')!.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const posts = fetch.mock.calls.filter(([, init]) => init?.method === "POST");
      const acceptances = posts.filter(([url]) => String(url).endsWith("/early-access/agreements/accept"));
      expect(acceptances).toHaveLength(1);
      expect(JSON.parse(String(acceptances[0][1]?.body))).toMatchObject({ kind: "early_access_terms", version: "v2" });
      expect(posts).toHaveLength(2);
      expect(recoveryPosts(fetch)).toHaveLength(1);
      const admittedAdd = await waitForAdd();
      act(() => admittedAdd.click());
      expect(continueButton().matches(":disabled")).toBe(false);
      act(() => continueButton().click());
      expect(container.querySelector('input[name="name"]')).toBeTruthy();
      expect(render).toHaveBeenCalledTimes(1);
    });
  async function recoveredMember(mode: "on" | "off" | "unknown" = "on") {
    const member = { firstName: "Receipt fixture", status: "active" as const,
      applicationStatus: null, cartScope: "a".repeat(64) };
    researchStore.publish({ member, memberToken: "synthetic-before", memberChecking: false,
      memberSessionStatus: "authenticated", recovery: "none" });
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: mode, agreement: "accepted" });
    await act(async () => root.render(<EarlyAccessRoute requestOnly />));
    await settleStorefront();
    await act(async () => recoverButton().click());
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
    return { member, fetch };
  }
  function checkingMember(): ResearchSnapshot {
    return { member: null, memberToken: null, memberChecking: true,
      memberSessionStatus: "checking", recovery: "none" };
  }
  it("retains a submitted member receipt after context re-verification without sending another request", async () => {
    const member = { firstName: "Submitted fixture", status: "active" as const,
      applicationStatus: null, cartScope: "a".repeat(64) };
    researchStore.publish({ member, memberToken: "synthetic-before", memberChecking: false,
      memberSessionStatus: "authenticated", recovery: "none" });
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", agreement: "accepted", submit: "saved" });
    const render = vi.spyOn(root, "render");
    await act(async () => root.render(<EarlyAccessRoute requestOnly />));
    await settleStorefront();
    const add = await waitForAdd("member");
    act(() => add.click());
    act(() => continueButton().click());
    const contactForm = container.querySelector<HTMLFormElement>("form");
    expect(contactForm?.querySelector("h2")?.textContent).toBe("Contact details");
    expect(contactForm?.closest(".xenios-order-page")?.querySelector(".xenios-order-hero")?.textContent)
      .toContain("It does not approve treatment, create a prescription, collect payment or place a supplier order.");
    for (const [name, value] of Object.entries({ name: "Synthetic Customer", email: "synthetic@example.invalid",
      phone: "+15555550123", shippingLine1: "1 Synthetic Street", shippingCity: "Test",
      shippingRegion: "TX", shippingPostalCode: "00000", shippingCountryCode: "US" })) {
      await act(async () => {
        const input = container.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    act(() => container.querySelector<HTMLInputElement>('input[name="age"]')!.click());
    await act(async () => contactForm!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    const requirements = container.querySelector<HTMLFieldSetElement>("fieldset.xenios-order-acknowledgments");
    expect(requirements?.querySelector("legend")?.textContent).toBe("Confirm the current requirements");
    const review = requirements?.closest("section");
    expect(review?.textContent).toContain("The team will review your request before any approval or payment.");
    expect(review?.textContent).toContain("It does not approve treatment, create a prescription, collect payment or place a supplier order.");
    const researchOnly = [...requirements!.querySelectorAll("label")].find((label) =>
      label.textContent?.includes("For items identified as Research Use Only"));
    expect(researchOnly?.textContent).toContain("offered solely for legitimate nonclinical research purposes and are not for human or veterinary use.");
    expect(researchOnly?.querySelector("input")?.checked).toBe(false);
    expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith("/request-intents") && init?.method === "POST")).toBe(false);
    act(() => container.querySelectorAll<HTMLInputElement>("fieldset input[type=checkbox]").forEach((entry) => entry.click()));
    const submit = [...container.querySelectorAll("button")].find((button) => button.textContent === "Submit Request")!;
    await act(async () => submit.click());
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
    await act(async () => researchStore.publish(checkingMember()));
    expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
    await act(async () => researchStore.publish({ member, memberToken: "synthetic-refreshed",
      memberChecking: false, memberSessionStatus: "authenticated", recovery: "none" }));
    await settleStorefront();
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    expect(container.querySelector('input[name="name"]')).toBeNull();
    expectNoCatalogPresentation();
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(recoveryPosts(fetch)).toHaveLength(0);
    expect(render).toHaveBeenCalledTimes(1);
  });
  it("keeps deliberate surrounding-navigation focus when the same member receipt returns", async () => {
    // The route fixture omits the surrounding app navigation. Model its
    // persistent control outside this React root, without inventing an intake link.
    const navigation = document.createElement("a");
    navigation.href = "/research/support";
    navigation.textContent = "Surrounding navigation fixture";
    document.body.append(navigation);
    try {
      const render = vi.spyOn(root, "render");
      const { member, fetch } = await recoveredMember();
      navigation.focus();
      expect(document.activeElement).toBe(navigation);
      await act(async () => researchStore.publish(checkingMember()));
      expect(navigation.isConnected).toBe(true);
      expect(document.activeElement).toBe(navigation);
      expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
      await act(async () => researchStore.publish({ member, memberToken: "synthetic-refreshed",
        memberChecking: false, memberSessionStatus: "authenticated", recovery: "none" }));
      await settleStorefront();
      expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
      expect(document.activeElement).toBe(navigation);
      expectNoCatalogPresentation();
      expect(recoveryPosts(fetch)).toHaveLength(1);
      expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
      expect(render).toHaveBeenCalledTimes(1);
    } finally {
      navigation.remove();
    }
  });
  it.each(["on", "off", "unknown"] as const)(
    "restores only the confirmed member receipt after context re-verification with %s intake", async (mode) => {
      const render = vi.spyOn(root, "render");
      const { member, fetch } = await recoveredMember(mode);
      await act(async () => researchStore.publish(checkingMember()));
      expect(container.textContent).toContain("Checking your existing session");
      expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
      await act(async () => researchStore.publish({ member, memberToken: "synthetic-refreshed",
        memberChecking: false, memberSessionStatus: "authenticated", recovery: "none" }));
      await settleStorefront();
      expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
      expectNoCatalogPresentation();
      expect(container.textContent).not.toContain("The current request path could not be confirmed");
      expect(container.querySelector('input[name="name"]')).toBeNull();
      expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
      expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
      expect(recoveryPosts(fetch)).toHaveLength(1);
      expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
      expect(render).toHaveBeenCalledTimes(1);
    });
  it.each(["different member", "sign-out", "verification failure", "recovery", "invalid scope"] as const)(
    "permanently discards the confirmed reference on %s, including return to the former member", async (boundary) => {
      const { member, fetch } = await recoveredMember();
      await act(async () => researchStore.publish(checkingMember()));
      const changed: ResearchSnapshot = boundary === "sign-out"
        ? { member: null, memberToken: null, memberChecking: false, memberSessionStatus: "signed_out", recovery: "none" }
        : boundary === "verification failure"
          ? { member: null, memberToken: null, memberChecking: false, memberSessionStatus: "verification_failed", recovery: "none" }
          : { member: { ...member, cartScope: boundary === "different member" ? "b".repeat(64)
              : boundary === "invalid scope" ? "invalid" : member.cartScope }, memberToken: "synthetic-changed",
            memberChecking: false, memberSessionStatus: "authenticated", recovery: boundary === "recovery" ? "pending" : "none" };
      await act(async () => researchStore.publish(changed));
      expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
      await act(async () => researchStore.publish({ member, memberToken: "synthetic-return",
        memberChecking: false, memberSessionStatus: "authenticated", recovery: "none" }));
      await settleStorefront();
      expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
      expect(recoveryPosts(fetch)).toHaveLength(1);
      expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
    });
  it("permanently discards A's receipt on a direct authenticated A to B to A switch", async () => {
    const { member, fetch } = await recoveredMember();
    await act(async () => researchStore.publish({ member: { ...member, cartScope: "b".repeat(64) },
      memberToken: "synthetic-B", memberChecking: false, memberSessionStatus: "authenticated", recovery: "none" }));
    expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
    await act(async () => researchStore.publish({ member, memberToken: "synthetic-A-again",
      memberChecking: false, memberSessionStatus: "authenticated", recovery: "none" }));
    await settleStorefront();
    expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });
  it("does not promote a recovery result that arrives after the member form unmounts", async () => {
    const member = { firstName: "Pending fixture", status: "active" as const,
      applicationStatus: null, cartScope: "a".repeat(64) };
    researchStore.publish({ member, memberToken: "synthetic-before", memberChecking: false,
      memberSessionStatus: "authenticated", recovery: "none" });
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", agreement: "accepted" });
    const ordinary = fetch.getMockImplementation()!;
    let resolve!: (value: Response) => void;
    fetch.mockImplementation((input, init) => String(input).endsWith("/request-intents/recover")
      ? new Promise<Response>((done) => { resolve = done; }) : ordinary(input, init));
    await act(async () => root.render(<EarlyAccessRoute requestOnly />));
    await settleStorefront();
    act(() => recoverButton().click());
    await act(async () => researchStore.publish(checkingMember()));
    await act(async () => resolve(jsonResponse({ receipt: { kind: "unapproved_selection_request",
      requestId: "30000000-0000-4000-8000-000000000001", publicReference: "XRI-30000000000040008000000000000001",
      status: "pending_review", createdAt: "2026-10-14T12:00:00.000Z" } })));
    await act(async () => researchStore.publish({ member, memberToken: "synthetic-refreshed",
      memberChecking: false, memberSessionStatus: "authenticated", recovery: "none" }));
    await settleStorefront();
    expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
    expect(container.textContent).toContain("Check your earlier request");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(mixedMarker);
    expect(recoveryPosts(fetch)).toHaveLength(1);
  });
  it("does not reclassify a fresh mounted journey when a later marker appears before a parent rerender", async () => {
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", agreement: "accepted" });
    await renderStorefront(true);
    const add = await waitForAdd();
    const agreement = container.querySelector('[data-testid="quick-order-agreement-mount"]');
    expect(agreement).toBeTruthy();
    act(() => add.click());
    expect(continueButton().matches(":disabled")).toBe(false);

    // Isolate late-marker lifecycle timing; this fixture does not submit.
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    await renderStorefront(true);
    expect(container.querySelector('[data-testid="quick-order-agreement-mount"]')).toBe(agreement);
    expect(container.textContent).toContain("1 selected.");
    expect(continueButton().matches(":disabled")).toBe(false);
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(mixedMarker);
    expect(recoveryPosts(fetch)).toHaveLength(0);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    expect(sessionReads(fetch)).toHaveLength(1);
  });
  it("resets a confirmed closed-intake recovery door when the owning session expires", async () => {
    const expires = Date.now() + 60000;
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "off", agreement: "required", sessionReplies: [
      { authenticated: true, expiresAt: new Date(expires).toISOString() },
      { authenticated: true, expiresAt: null },
    ] });
    await renderStorefront(true);
    await act(async () => { recoverButton().click(); });
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    expectRecoveryOnly(fetch);
    vi.spyOn(Date, "now").mockReturnValue(expires + 1);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await renderStorefront(true);
    expect(sessionReads(fetch)).toHaveLength(2);
    expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
    expect(container.textContent).toContain("The request form is currently unavailable");
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(container.querySelector('[data-testid="quick-order-agreement-mount"]')).toBeNull();
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
    expect(recoveryPosts(fetch)).toHaveLength(1);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expectOuterHelp();
  });
  it("clears a member receipt on an actual Early Access expiry even when the member scope repeats", async () => {
    const member = { firstName: "Expiry fixture", status: "active" as const,
      applicationStatus: null, cartScope: "a".repeat(64) };
    researchStore.publish({ member, memberToken: "synthetic-before", memberChecking: false,
      memberSessionStatus: "authenticated", recovery: "none" });
    const expires = Date.now() + 60000;
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "off", agreement: "required", sessionReplies: [
      { authenticated: true, expiresAt: new Date(expires).toISOString() },
      { authenticated: true, expiresAt: null },
    ] });
    const render = vi.spyOn(root, "render");
    await act(async () => root.render(<EarlyAccessRoute requestOnly />));
    await settleStorefront();
    await act(async () => recoverButton().click());
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    vi.spyOn(Date, "now").mockReturnValue(expires + 1);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await settleStorefront();
    expect(sessionReads(fetch)).toHaveLength(2);
    expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
    expect(container.textContent).toContain("The request form is currently unavailable");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
    expect(recoveryPosts(fetch)).toHaveLength(1);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(render).toHaveBeenCalledTimes(1);
  });
  it("does not resurrect a member receipt when an expired Early Access session remounts an open door", async () => {
    const member = { firstName: "Open expiry fixture", status: "active" as const,
      applicationStatus: null, cartScope: "a".repeat(64) };
    researchStore.publish({ member, memberToken: "synthetic-before", memberChecking: false,
      memberSessionStatus: "authenticated", recovery: "none" });
    const expires = Date.now() + 60000;
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", agreement: "accepted", sessionReplies: [
      { authenticated: true, expiresAt: new Date(expires).toISOString() },
      { authenticated: true, expiresAt: null },
    ] });
    const render = vi.spyOn(root, "render");
    await act(async () => root.render(<EarlyAccessRoute requestOnly />));
    await settleStorefront();
    await act(async () => recoverButton().click());
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    vi.spyOn(Date, "now").mockReturnValue(expires + 1);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitForAdd("member");
    expect(sessionReads(fetch)).toHaveLength(2);
    expect(container.querySelector(".xenios-order-hero h2")?.textContent).toBe("Browse the catalog");
    expect(container.querySelector('[data-testid="request-catalog-search"]')).toBeTruthy();
    expect(container.textContent).not.toContain("XRI-30000000000040008000000000000001");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBeNull();
    expect(recoveryPosts(fetch)).toHaveLength(1);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(render).toHaveBeenCalledTimes(1);
  });
  it("reaches recovery while readiness is pending and retains the receipt after readiness closes", async () => {
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "off" });
    const original = fetch.getMockImplementation()!;
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    fetch.mockImplementation((input, init) => String(input).endsWith("/request-intents/config") ? pending : original(input, init));
    await renderStorefront(true);
    await act(async () => { recoverButton().click(); });
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    await act(async () => { release(jsonResponse({ enabled: false, error: "request_intent_disabled" }, 503)); });
    await renderStorefront(true);
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    expectRecoveryOnly(fetch);
    expect(recoveryPosts(fetch)).toHaveLength(1);
    expect(container.querySelector("h2[tabindex]")?.textContent).toBe("Your submitted request");
    expectNoCatalogPresentation();
    expect(container.querySelector('[data-testid="request-next-steps"]')).toBeNull();
  });
  it.each(["missing", "malformed", "error"] as const)("keeps a %s recovery unconfirmed with the same marker and no replacement", async (recovery) => {
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const options = { bridgeEnabled: false, mixedMode: "off" as const, recovery: recovery as "saved" | typeof recovery };
    const fetch = stubFetch(options);
    await renderStorefront(true);
    await act(async () => { recoverButton().click(); });
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(container.textContent).not.toContain("Your request reference is");
    expect(container.textContent).not.toContain("Your submitted request");
    expect(container.textContent).not.toContain("Request submitted");
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(mixedMarker);
    expectRecoveryOnly(fetch);
    options.recovery = "saved";
    await act(async () => { recoverButton().click(); });
    expect(recoveryPosts(fetch)).toHaveLength(2);
    for (const [, init] of recoveryPosts(fetch)) expect(JSON.parse(String(init?.body))).toEqual({ idempotencyKey: JSON.parse(mixedMarker).key });
    expect(container.textContent).toContain("XRI-30000000000040008000000000000001");
    expectRecoveryOnly(fetch);
  });
  it.each(["off", "unknown"] as const)("does not grant recovery through a closed session with %s intake", async (mixedMode) => {
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode, session: "locked" });
    await renderStorefront(true);
    expect(container.textContent).toContain("not available in this environment");
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(recoveryPosts(fetch)).toHaveLength(0);
    expectPublicSupport();
  });
  it.each(["off", "unknown"] as const)("keeps conflicting retained door markers blocked with %s intake", async (mixedMode) => {
    const legacyMarker = JSON.stringify({ idempotencyKey: "legacy-attempt", selections: [],
      acceptedAt: "2026-10-14T12:00:00Z", attemptState: "uncertain", step: "review" });
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, mixedMarker);
    window.sessionStorage.setItem(ASSISTED_ORDER_DRAFT_KEY, legacyMarker);
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode });
    await renderStorefront(true);
    expect(container.textContent).toContain("Do not create a replacement until staff check for duplicates");
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(recoveryPosts(fetch)).toHaveLength(0);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(mixedMarker);
    expect(window.sessionStorage.getItem(ASSISTED_ORDER_DRAFT_KEY)).toBe(legacyMarker);
    expectOuterHelp();
  });
  it("withholds mixed catalog reads and cards until canonical server agreement acceptance", async () => {
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", agreement: "required" });
    await renderStorefront(true);
    expect(container.querySelector('[data-testid="request-catalog-policy-gate"]')).toBeTruthy();
    expect(fetch.mock.calls.some(([url]) => String(url).includes("/request-intents/catalog"))).toBe(false);
    expect(container.querySelector('input[name="name"]')).toBeNull();
    act(() => container.querySelector<HTMLInputElement>('[data-testid="early-access-agreement-checkbox"]')!.click());
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="early-access-agreement-submit"]')!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(fetch.mock.calls.filter(([url, init]) => String(url).endsWith("/early-access/agreements/accept")
      && init?.method === "POST")).toHaveLength(1);
    const add = await waitForAdd();
    act(() => add.click());
    expect(continueButton().disabled).toBe(false);
    act(() => continueButton().click());
    expect(container.querySelector('input[name="name"]')).toBeTruthy();
  });
  it.each(["unverified", "locked"] as const)("keeps continuation closed when server standing is %s", async (agreement) => {
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", agreement });
    await renderStorefront(true);
    expect(container.querySelector('[data-testid="request-catalog-policy-gate"]')).toBeTruthy();
    expect(fetch.mock.calls.some(([url]) => String(url).includes("/request-intents/catalog"))).toBe(false);
    expect(container.querySelector('input[name="name"]')).toBeNull();
  });
  it.each(["on", "off", "unknown"] as const)("does not switch a malformed retained attempt into a new request with %s intake", async (mixedMode) => {
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, "malformed retained attempt");
    stubFetch({ bridgeEnabled: true, mixedMode });
    await renderStorefront(true);
    expect(container.textContent).toContain("Do not create a replacement until staff check for duplicates");
    expect(fallbackSupport()?.textContent).toBe("Contact support");
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe("malformed retained attempt");
    expectOuterHelp();
  });
  it.each(["on", "off", "unknown"] as const)("holds a valid uncertain legacy attempt with %s intake without mounting checkout or deleting its marker", async (mixedMode) => {
    const marker = JSON.stringify({ idempotencyKey: "legacy-attempt", selections: [],
      acceptedAt: new Date().toISOString(), attemptState: "uncertain", step: "review" });
    window.sessionStorage.setItem(ASSISTED_ORDER_DRAFT_KEY, marker);
    stubFetch({ bridgeEnabled: true, mixedMode });
    await renderStorefront(true);
    expect(container.textContent).toContain("Do not create a replacement until staff check for duplicates");
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(window.sessionStorage.getItem(ASSISTED_ORDER_DRAFT_KEY)).toBe(marker);
    expect(fallbackSupport()?.textContent).toBe("Contact support");
    expectOuterHelp();
  });
  it("rechecks expired session authority and hides the form on refusal without a password fallback", async () => {
    const expires = Date.now() + 60000;
    stubFetch({ bridgeEnabled: false, mixedMode: "on", sessionReplies: [
      { authenticated: true, expiresAt: new Date(expires).toISOString() },
      { authenticated: false, openAccess: false },
    ] });
    await renderStorefront(true);
    await waitForAdd();
    vi.spyOn(Date, "now").mockReturnValue(expires + 1);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(container.textContent).toContain("not available in this environment");
    expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Try again")).toBe(false);
    expect(fallbackSupport()?.textContent).toBe("Contact support");
  });
});

describe("returning-visitor independent browsing and explicit admission navigation (real route and entry)", () => {
  const marker = JSON.stringify({ key: "10000000-0000-4000-8000-000000000001", acceptedAt: "2026-10-14T12:00:00Z", state: "uncertain" });
  async function press(label: string) {
    const button = [...container.querySelectorAll("button")].find(node => node.textContent === label);
    expect(button).toBeTruthy();
    await act(async () => button!.click()); await settleStorefront();
  }
  const requestWrites = (fetch: ReturnType<typeof stubFetch>) => fetch.mock.calls.filter(([url, init]) =>
    init?.method === "POST" && /\/request-intents(?:\/recover)?$/.test(String(url)));

  it.each(["pending", "none"] as const)("offers cookie-only browsing during %s recovery/verification state without replacing uncertainty", async recovery => {
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", contactAdmission: "admitted" });
    researchStore.publish({ member: null, memberToken: "synthetic-restricted-not-for-guest", memberChecking: false,
      memberSessionStatus: "verification_failed", recovery });
    sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, marker);
    const uuid = vi.spyOn(crypto, "randomUUID");
    await renderStorefront(true);
    expect(container.querySelector('section[aria-label="Read-only catalog"]')).toBeNull();
    if (recovery === "none") {
      expect(container.textContent).toContain("does not mean a password reset is required");
      expect(container.textContent).not.toContain("Complete secure account recovery");
      await press("Retry account check"); expect(researchStore.refreshMember).toHaveBeenCalledTimes(1);
    } else expect(container.querySelector('a[href="/research/reset-password"]')).toBeTruthy();
    await press("Browse the catalog");
    const catalog = container.querySelector('section[aria-label="Read-only catalog"]');
    expect(catalog?.textContent).toContain("Kisspeptin");
    expect(catalog?.querySelector("form")).toBeNull();
    expect(catalog?.textContent).not.toContain("Add to quote cart");
    expect(sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(marker);
    expect(requestWrites(fetch)).toHaveLength(0); expect(uuid).not.toHaveBeenCalled();
    const reads = fetch.mock.calls.filter(([url]) => String(url).includes("/request-intents/catalog") || String(url).endsWith("/request-intents/admission"));
    expect(reads.length).toBeGreaterThan(0);
    for (const [, init] of reads) {
      expect(init?.method ?? "GET").toBe("GET");
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
      expect(init?.credentials).toBe("include");
    }
    await press("Back to account or earlier request");
    expect(sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(marker);
    expect(container.textContent).not.toContain("XRI-");
  });

  it.each(["legacy", "corrupt"] as const)("keeps the %s request door held while permitting separately admitted catalog reads", async prior => {
    const raw = prior === "legacy" ? JSON.stringify({ idempotencyKey: "original-key", acceptedAt: "original-stamp", attemptState: "in_flight", selections: [], step: "review", generalNotes: "" }) : "unreadable original marker";
    const key = prior === "legacy" ? ASSISTED_ORDER_DRAFT_KEY : REQUEST_INTENT_ATTEMPT_KEY;
    sessionStorage.setItem(key, raw);
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", contactAdmission: "admitted" });
    await renderStorefront(true);
    expect(container.textContent).toContain("Do not create a replacement");
    await press("Browse the catalog");
    expect(container.querySelector('section[aria-label="Read-only catalog"]')?.textContent).toContain("Kisspeptin");
    expect(sessionStorage.getItem(key)).toBe(raw); expect(requestWrites(fetch)).toHaveLength(0);
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
  });

  it("returns to the original uncertain attempt after browsing and keeps a null recovery unconfirmed", async () => {
    sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, marker);
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", recovery: "missing" });
    await renderStorefront(true);
    expect(container.textContent).toContain("Check your earlier request");
    await press("Browse the catalog");
    expect(container.querySelector('section[aria-label="Read-only catalog"]')?.textContent).toContain("Kisspeptin");
    expect(sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(marker); expect(requestWrites(fetch)).toHaveLength(0);
    await press("Back to account or earlier request"); await press("Check saved request");
    expect(container.textContent).toContain("not yet confirmed");
    expect(sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(marker);
    const posts = requestWrites(fetch); expect(posts).toHaveLength(1);
    expect(String(posts[0][0])).toMatch(/\/recover$/);
    expect(JSON.parse(String(posts[0][1]?.body))).toEqual({ idempotencyKey: JSON.parse(marker).key });
    await act(async () => root.unmount()); root = createRoot(container);
    await renderStorefront(true);
    expect(container.textContent).toContain("Check your earlier request");
    expect(sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(marker); expect(requestWrites(fetch)).toHaveLength(1);
  });

  it.each(["contact", "catalog", "error"] as const)("waits beyond the first RAF for delayed admission %s, then focuses its durable destination once", async outcome => {
    let finishRead!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finishRead = resolve; });
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", agreement: "required", contactAdmission: "required", admissionStatusRead: () => pending });
    const frames = new Map<number, FrameRequestCallback>(); let serial = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++serial, callback); return serial; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
    const flush = async () => act(async () => {
      const callbacks = [...frames.values()]; frames.clear();
      for (const callback of callbacks) callback(0);
    });
    const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    const scroll = vi.fn(); Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    try {
      await renderStorefront(true);
      const checkbox = container.querySelector<HTMLInputElement>('[data-testid="early-access-agreement-checkbox"]')!;
      expect(checkbox).toBeTruthy(); await act(async () => checkbox.click());
      const accept = container.querySelector<HTMLButtonElement>('[data-testid="early-access-agreement-submit"]')!;
      expect(accept).toBeTruthy(); accept.focus(); await act(async () => accept.click()); await settleStorefront();
      expect(container.textContent).toContain("Checking catalog access");
      expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/request-intents/admission"))).toHaveLength(1);
      // The response is still pending when this frame is explicitly delivered.
      await flush(); expect(scroll).not.toHaveBeenCalled();
      expect(container.querySelector('section[aria-label="Read-only catalog"]')).toBeNull();
      await act(async () => finishRead(outcome === "error" ? jsonResponse({ error: "temporarily_unavailable" }, 503)
        : jsonResponse({ admitted: outcome === "catalog", policyRevision: "a".repeat(64), retentionSeconds: 7200 })));
      await settleStorefront(); await flush();
      expect(document.activeElement?.textContent).toBe(outcome === "contact" ? "Before you view the catalog"
        : outcome === "catalog" ? "Browse the catalog" : "Catalog access needs attention");
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
      await settleStorefront(); await flush(); expect(scroll).toHaveBeenCalledTimes(1);
      expect(requestWrites(fetch)).toHaveLength(0);
      expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => String(url)))
        .toEqual(["/api/research/early-access/agreements/accept"]);
    } finally {
      if (previous) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previous);
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });

  it.each([true, false])("moves explicit policy then contact success to the next mounted heading (requestOnly=%s), not on later search", async requestOnly => {
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on", agreement: "required", contactAdmission: "required" });
    const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    const scroll = vi.fn(); Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    try {
      await renderStorefront(requestOnly);
      expect(scroll).not.toHaveBeenCalled();
      const checkbox = container.querySelector<HTMLInputElement>('[data-testid="early-access-agreement"] input[type="checkbox"]')!;
      expect(checkbox).toBeTruthy(); await act(async () => checkbox.click());
      const accept = [...container.querySelectorAll("button")].find(button => /Accept|Continue/.test(button.textContent ?? "") && button.closest('[data-testid="early-access-agreement"]'));
      expect(accept).toBeTruthy(); await act(async () => accept!.click()); await settleStorefront();
      expect(document.activeElement?.textContent).toBe("Before you view the catalog");
      const form = container.querySelector<HTMLFormElement>('form[aria-label="Contact information for catalog access"]')!;
      expect(form).toBeTruthy();
      for (const [name, value] of Object.entries({ fullLegalName: "Synthetic Visitor", email: "synthetic@example.invalid", line1: "12 Example Lane", city: "Hong Kong" })) form.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value = value;
      const country = form.querySelector<HTMLSelectElement>('[name="countryCode"]')!;
      await act(async () => { country.value = "HK"; country.dispatchEvent(new Event("change", { bubbles: true })); });
      await act(async () => form.requestSubmit()); await settleStorefront();
      expect(document.activeElement?.textContent).toBe("Browse the catalog");
      expect(scroll).toHaveBeenLastCalledWith({ block: "start", behavior: "instant" });
      const before = scroll.mock.calls.length;
      const search = container.querySelector<HTMLInputElement>('[data-testid="request-catalog-search"]')!;
      expect(search).toBeTruthy(); search.focus();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "research");
        search.dispatchEvent(new Event("input", { bubbles: true }));
      }); await settleStorefront();
      expect(document.activeElement).toBe(search); expect(scroll).toHaveBeenCalledTimes(before);
      expect(requestWrites(fetch)).toHaveLength(0);
      expect(fetch.mock.calls.filter(([url, init]) => String(url).endsWith("/request-intents/admission") && init?.method === "POST")).toHaveLength(1);
    } finally {
      if (previous) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previous);
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the unified Early Access storefront", () => {
  it("shows Featured products AND the full canonical catalog on one page", async () => {
    stubFetch({ bridgeEnabled: true });
    const text = await renderStorefront();

    expect(text).toContain("Featured products");
    expect(text).toContain("All products");
    // The customer no longer has to find a separate page for the real catalog.
    const allProducts = container.querySelector('[data-testid="early-access-full-catalog"]');
    const featured = container.querySelector('[data-testid="early-access-featured-catalog"]');
    expect(allProducts).toBeTruthy();
    expect(featured).toBeTruthy();
    expect(
      featured?.querySelector("[data-testid$='-category']")?.textContent,
    ).toBe("Specialty research materials");
    // The historically faster, primary canonical surface must precede the
    // heavier Featured projection so a slow secondary fetch cannot own first
    // useful product time.
    expect(
      allProducts!.compareDocumentPosition(featured!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps the actual legacy catalog and wizard when the mixed feature is explicitly off", async () => {
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "off" });
    await renderStorefront();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeNull();
    expect(container.textContent).not.toContain("Request intake is currently unavailable");
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/request-intents/config"))).toHaveLength(1);
  });
  it("opens the mixed catalog without depending on the old bridge and shares one readiness probe with its CTA", async () => {
    const fetch = stubFetch({ bridgeEnabled: false, mixedMode: "on" });
    await renderStorefront();
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(container.textContent).toContain("Estradiol");
    expect(container.textContent).toContain("Clinical review required. Not a prescription.");
    expect(container.textContent).toContain("Browse products and submit a request");
    expect(container.querySelector('a[href="/research/early-access/order-request"]')?.textContent).toBe("Browse products and submit a request");
    // A separate form config read retrieves its own current legal requirements.
    // CTA and storefront together use ONE readiness probe, not two.
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/request-intents/config"))).toHaveLength(2);
  });
  it("does not treat unavailable mixed readiness as permission to use the old submit path", async () => {
    stubFetch({ bridgeEnabled: true, mixedMode: "unknown" });
    await renderStorefront();
    expect(container.querySelector('[data-testid="request-door-held"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
  });
  it("keeps an existing intent marker on its own recovery path when the feature is off", async () => {
    const marker = JSON.stringify({ key: "10000000-0000-4000-8000-000000000001",
      acceptedAt: "2026-10-14T12:00:00Z", state: "in_flight" });
    window.sessionStorage.setItem(REQUEST_INTENT_ATTEMPT_KEY, marker);
    stubFetch({ bridgeEnabled: true, mixedMode: "off" });
    await renderStorefront();
    expect(container.querySelector('[data-testid="request-door-mixed"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="request-door-legacy"]')).toBeNull();
    expect(window.sessionStorage.getItem(REQUEST_INTENT_ATTEMPT_KEY)).toBe(marker);
    expect(container.textContent).toContain("will not start a different request");
  });
  it("passes a clinical link to the real mixed form without adding or redirecting it", async () => {
    window.history.replaceState(null, "", "/research/early-access?family=clinical_formulations_503a&slug=estradiol&variant=pcv_care_1&qty=2&intent=care");
    stubFetch({ bridgeEnabled: true, mixedMode: "on" });
    await renderStorefront();
    expect(container.textContent).toContain("Selection from your link");
    expect(container.textContent).toContain("Requested quantity: 2");
    const add = [...container.querySelectorAll("button")].find((button) => button.textContent === "Add linked selection for review");
    expect(add).toBeTruthy();
    expect(container.textContent).toContain("0 selected.");
    act(() => add!.click());
    expect(container.textContent).toContain("1 selected.");
    expect(window.location.pathname).toBe("/research/early-access");
  });

  function categoryCatalogReads(fetch: ReturnType<typeof stubFetch>) {
    return fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/request-intents/catalog?"))
      .map((url) => new URL(url, "https://synthetic.invalid").searchParams);
  }
  it.each([
    "?category=Supplements", "?category=topical", "?category=supplements&utm_source=home",
    "?category=supplements&category=topicals", "?category=",
  ])("opens the ordinary catalog for the malformed category link %s", async (search) => {
    window.history.replaceState(null, "", "/research/early-access" + search);
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on" });
    await renderStorefront();
    const reads = categoryCatalogReads(fetch);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((query) => !query.has("family") && !query.has("presentation"))).toBe(true);
    expect(container.textContent).not.toContain("Showing topical products only.");
    expect(container.textContent).toContain("0 selected.");
  });
  it("treats a product link with a category key added as neither", async () => {
    window.history.replaceState(null, "", "/research/early-access?category=clinical&family=clinical_formulations_503a&slug=estradiol&variant=pcv_care_1&qty=2&intent=care");
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on" });
    await renderStorefront();
    expect(container.textContent).not.toContain("Selection from your link");
    expect(categoryCatalogReads(fetch).every((query) => !query.has("family") && !query.has("presentation"))).toBe(true);
  });

  it.each([
    ["clinical", "clinical_formulations_503a"],
    ["research_peptides", "research_peptides_materials"],
    ["supplements", "supplements"],
  ])("keeps ?category=%s after the address loses its query before the form mounts, and selects nothing", async (category, family) => {
    window.history.replaceState(null, "", "/research/early-access?category=" + category);
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on" });
    act(() => { root.render(<EarlyAccessRoute />); });
    // What an intake or history step does to the address, before the lazy form has mounted.
    window.history.replaceState(null, "", "/research/early-access");
    await settleStorefront();
    const reads = categoryCatalogReads(fetch);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((query) => query.get("family") === family && !query.has("presentation"))).toBe(true);
    expect(container.textContent).toContain("0 selected.");
    expect(container.textContent).not.toContain("Selection from your link");
    expect(fetch.mock.calls.some(([url, init]) => init?.method === "POST" && String(url).endsWith("/request-intents"))).toBe(false);
  });
  it("keeps ?category=topicals after the address loses its query, and lets the customer show all products", async () => {
    window.history.replaceState(null, "", "/research/early-access?category=topicals");
    const fetch = stubFetch({ bridgeEnabled: true, mixedMode: "on" });
    act(() => { root.render(<EarlyAccessRoute />); });
    window.history.replaceState(null, "", "/research/early-access");
    await settleStorefront();
    let reads = categoryCatalogReads(fetch);
    expect(reads[reads.length - 1]?.get("presentation")).toBe("topicals");
    expect(reads[reads.length - 1]?.has("family")).toBe(false);
    expect(container.textContent).toContain("Showing topical products only.");
    const showAll = [...container.querySelectorAll("button")].find((button) => button.textContent === "Show all products");
    expect(showAll).toBeTruthy();
    await act(async () => showAll!.click());
    await settleStorefront();
    reads = categoryCatalogReads(fetch);
    expect(reads[reads.length - 1]?.has("presentation")).toBe(false);
    expect(container.textContent).not.toContain("Showing topical products only.");
  });

  it("omits a malformed Featured category without hiding or changing the product", async () => {
    stubFetch({
      bridgeEnabled: true,
      featuredUnits: [{ ...FEATURED_UNITS[0], category: { private: "not display copy" } }],
    });
    const text = await renderStorefront();
    const featured = container.querySelector('[data-testid="early-access-featured-catalog"]');

    expect(featured?.querySelector("[data-testid$='-category']")).toBeNull();
    expect(text).toContain("BPC-157 Research Material");
    expect(text).toContain("$56.00 per unit");
    expect(text).toContain("Available to order");
  });

  it("shows only the assisted-order journey after the embedded catalog advances", async () => {
    stubFetch({ bridgeEnabled: true });
    await renderStorefront();
    // The embedded catalog mounts through a lazy chunk after the agreement
    // resolves and then debounces its fetch by 200 ms, so a fixed 260 ms wait
    // raced the mount and reported a missing card that was merely late. Wait
    // for the card itself, bounded, so the assertion still fails on a genuine
    // absence.
    let add: HTMLButtonElement | null = null;
    for (let attempt = 0; attempt < 60 && add === null; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      add = container.querySelector<HTMLButtonElement>(
        '[data-testid="order-card-add-pcv_pep_1"]',
      );
    }
    expect(add).toBeTruthy();
    act(() => add!.click());
    const continueButton = container.querySelector<HTMLButtonElement>(
      '[data-testid="order-continue-contact"]',
    );
    expect(continueButton).toBeTruthy();
    act(() => continueButton!.click());

    expect(container.querySelector('[data-testid="early-access-featured-catalog"]')).toBeNull();
    const routeStepper = container.querySelector('[data-testid="early-access-stepper"]');
    expect(routeStepper).toBeTruthy();
    expect(routeStepper?.querySelectorAll("li")).toHaveLength(4);
    expect(
      routeStepper
        ?.querySelector('[data-testid="early-access-stepper-step-1"]')
        ?.getAttribute("aria-current"),
    ).toBe("step");
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector("h1")?.textContent).toBe("Complete your order request");
    expect(
      container.querySelector('[data-testid="early-access-full-catalog"] h2')?.textContent,
    ).toBe("Contact and shipping");
    expect(container.querySelector('[data-testid="order-step-contact"]')).toBeNull();
    expect(container.querySelector('nav[aria-label="Order request progress"]')).toBeNull();
    expect(container.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
  });

  it("allows browsing but unlocks Contact only after the agreement is recorded", async () => {
    stubFetch({ bridgeEnabled: true, agreement: "required" });
    await renderStorefront();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });

    act(() => {
      container.querySelector<HTMLButtonElement>(
        '[data-testid="order-card-add-pcv_pep_1"]',
      )!.click();
    });
    const continueButton = container.querySelector<HTMLButtonElement>(
      '[data-testid="order-continue-contact"]',
    )!;
    expect(continueButton.disabled).toBe(true);
    expect(container.querySelector('[data-testid="order-contact-name"]')).toBeNull();

    act(() => {
      container.querySelector<HTMLInputElement>(
        '[data-testid="early-access-agreement-checkbox"]',
      )!.click();
    });
    act(() => {
      container.querySelector<HTMLButtonElement>(
        '[data-testid="early-access-agreement-submit"]',
      )!.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(continueButton.disabled).toBe(false);
    act(() => continueButton.click());
    expect(container.querySelector('[data-testid="order-contact-name"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="early-access-featured-catalog"]')).toBeNull();
  });

  it.each(["unverified", "locked"] as const)(
    "never exposes Contact or submit while agreement standing is %s",
    async (agreement) => {
      stubFetch({ bridgeEnabled: true, agreement });
      await renderStorefront();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 260));
      });
      act(() => {
        container.querySelector<HTMLButtonElement>(
          '[data-testid="order-card-add-pcv_pep_1"]',
        )!.click();
      });

      expect(
        container.querySelector<HTMLButtonElement>(
          '[data-testid="order-continue-contact"]',
        )?.disabled,
      ).toBe(true);
      expect(container.querySelector('[data-testid="order-contact-name"]')).toBeNull();
      expect(container.querySelector('[data-testid="order-submit"]')).toBeNull();
    },
  );

  // NOTE ON SCOPE. The price text, the Care refusal and each row's action
  // label are rendered by the catalog component itself and are already proven
  // in client/src/research/assisted-order/AssistedOrderPage.test.tsx against
  // the same payload shape. They are deliberately NOT re-asserted here: this
  // file imports the storefront, and importing the catalog component eagerly
  // pulls assisted-order.css through a tailwind/postcss version mismatch that
  // fails the whole file. Duplicating those assertions would buy nothing and
  // cost the storefront proof entirely.
  //
  // What this file uniquely proves is the CONVERGENCE: that one page offers
  // both sections, and that neither appears when the order door is shut.

  it("offers no catalog at all when the order door is closed", async () => {
    // A dark deployment must show neither a dead button nor a catalog the
    // submit door would refuse.
    stubFetch({ bridgeEnabled: false });
    const text = await renderStorefront();
    expect(container.querySelector('[data-testid="early-access-full-catalog"]')).toBeNull();
    expect(text).not.toContain("All products");
    // The featured set still renders, so the page is not empty.
    expect(text).toContain("Featured products");
  });
});
