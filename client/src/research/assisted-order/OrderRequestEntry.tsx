import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useResearch } from "../core";
import { isResearchCartScope } from "../cart-session";
import type { StorefrontIntent } from "../storefront/entry-intent";
import type { EarlyAccessCatalogCategory } from "../../../../shared/research/assisted-order/catalog-category";
import { OrderEntryIntentNotice } from "../early-access/OrderEntryIntentNotice";
import { orderEntryIntentFromSearch, type OrderEntryIntentResolution } from "../early-access/orderEntryIntent";
import { AssistedOrderCta } from "./AssistedOrderCta";
import { EARLY_ACCESS_FAQS, EARLY_ACCESS_REQUEST_CTA, EARLY_ACCESS_REQUEST_STEPS } from "../early-access/request-experience-copy";
import { EarlyAccessContactLinks } from "../early-access/EarlyAccessContactLinks";
import type { RequestIntentReceipt } from "../../../../shared/research/assisted-order/request-intent";
import { RequestIntentReceipt as ReceiptView } from "./RequestIntentReceipt";
import { readOrderRequestContinuity, selectOrderRequestDoor, useOrderRequestMode, type OrderRequestMode } from "./order-request-mode";
import { forgetConfirmedReceipt, readConfirmedReceiptRecord } from "./request-intent-continuation";
import { createRequestWorkflowApi } from "./request-workflow-api";
import { CatalogBrowseOption } from "./RequestCatalogBrowser";
import { EntryNavigationBoundary, useEntryDestination } from "../early-access/EntryNavigation";

function browserStorage(): Storage | null { try { return window.sessionStorage; } catch { return null; } }

const LegacyEntry = lazy(() => import("./AssistedOrderPage").then((m) => ({ default: m.AssistedOrderPage })));
const MixedEntry = lazy(() => import("./RequestIntentEntry").then((m) => ({ default: m.RequestIntentEntry })));
type Props = Readonly<{ embedded?: boolean; continuationEnabled?: boolean;
  onStepChange?: (step: "products" | "contact" | "review") => void;
  onAgreementStandingRequired?: () => void;
  /** Existing admission may compact the surrounding chrome; never grants access. */
  onCatalogPresentationChange?: (presented: boolean) => void;
  entryIntent?: StorefrontIntent | null; mode?: OrderRequestMode;
  /** Read once by the route, before any intake or history change. Ignored by the legacy door. */
  entryCategory?: EarlyAccessCatalogCategory | null }>;

export function OrderRequestCta({ mode }: { mode: OrderRequestMode }) {
  if (mode.kind === "legacy") return <AssistedOrderCta />;
  if (mode.kind !== "mixed") return null;
  return <section className="card mt-6"><h2>Request products for review</h2>
    <p>Choose clinical and nonclinical items in one private request. Submission does not approve treatment, place an order or collect payment.</p>
    <a className="btn btn-primary mt-4" href="/research/early-access/order-request">{EARLY_ACCESS_REQUEST_CTA.open}</a></section>;
}
function OwnedOrderRequestEntry(props: Props & { mode: OrderRequestMode;
  onConfirmedReceipt?: (receipt: RequestIntentReceipt, recovered?: boolean) => void }) {
  const [prior] = useState(() => {
    try { return readOrderRequestContinuity(window.sessionStorage); } catch { return "blocked" as const; }
  });
  // Once a real door mounts, keep its volatile work through any readiness prop
  // change. A remount consults preserved markers before selecting another door.
  const chosen = useRef<"legacy" | "mixed" | "blocked" | null>(null);
  const proposed = selectOrderRequestDoor(props.mode, prior);
  if (chosen.current === null && ["legacy", "mixed", "blocked"].includes(proposed)) {
    chosen.current = proposed as "legacy" | "mixed" | "blocked";
  }
  const kind = chosen.current ?? proposed;
  const [resolution, setResolution] = useState<OrderEntryIntentResolution | null>(null);
  const hint = useMemo(() => props.entryIntent ?? orderEntryIntentFromSearch(
    typeof window === "undefined" ? "" : window.location.search), [props.entryIntent]);
  if (kind === "checking") return <p role="status">Checking the current request path...</p>;
  if (kind === "unavailable" || kind === "blocked") return <section role="alert" data-testid="request-door-held">
    <p>{kind === "blocked"
      ? "An earlier request needs support review. Do not create a replacement until staff check for duplicates."
      : "The current request path could not be confirmed. No new request was sent by this page. Contact support before a replacement."}</p>
    <a href="/research/support">Contact support</a>
    <CatalogBrowseOption policyAccepted={props.embedded ? props.continuationEnabled === true : undefined}
      admissionRequired={props.mode.contactAdmissionRequired === true} /></section>;
  return <div data-testid={"request-door-" + kind}>
    {prior === "legacy" ? <p role="status">Continue your existing order-request attempt. Its key and recovery rules are unchanged; do not submit a replacement.</p> : null}
    {prior === "mixed" && props.mode.kind !== "mixed" ? <p role="status">An earlier private request may exist. Keep this attempt and contact support if its result cannot be confirmed. This page will not start a different request.</p> : null}
    <Suspense fallback={<p role="status">Loading the request form...</p>}>
      {/* The server requires the contact record for every catalog read, including for a tab that
          already holds a stored attempt, so the contact step is never skipped for one. The attempt
          stays in session storage and the form restores it once the step is done. */}
      {kind === "mixed" ? <MixedEntry admissionRequired={props.mode.contactAdmissionRequired===true} embedded={props.embedded} continuationEnabled={props.continuationEnabled}
        onStepChange={props.onStepChange} entryIntent={hint} entryCategory={hint ? null : props.entryCategory ?? null}
        onConfirmedReceipt={props.onConfirmedReceipt}
        onCatalogPresentationChange={props.onCatalogPresentationChange}
        onAgreementStandingRequired={props.onAgreementStandingRequired} />
        : <>{props.embedded && hint ? <OrderEntryIntentNotice intent={hint} enabled
            onResolved={setResolution} showAssistedAction /> : null}
          <LegacyEntry embedded={props.embedded} continuationEnabled={props.continuationEnabled}
            onStepChange={props.onStepChange} entryIntent={hint} entryResolution={resolution} /></>}
    </Suspense>
  </div>;
}
function OrderRequestEntryBody(props: Props & { closedIntakeFallback?: ReactNode }) {
  const { member, memberToken, memberChecking, memberSessionStatus, recovery, refreshMember } = useResearch();
  const receiptTarget = useEntryDestination("receipt");
  const tokenRef = useRef(memberToken);
  tokenRef.current = memberToken;
  const workflowApi = useMemo(() => createRequestWorkflowApi(() => tokenRef.current), []);
  // The verified member projection exposes an opaque scope, not an id. This
  // React key isolates volatile UI; it does not authorize any server operation.
  const owner = member ? (isResearchCartScope(member.cartScope) ? member.cartScope : null)
    : memberSessionStatus === "signed_out" ? "early-access-session" : null;
  const checking = memberChecking || memberSessionStatus === "checking";
  const verifiedScope = !checking && recovery === "none" && memberSessionStatus === "authenticated"
    && member && isResearchCartScope(member.cartScope) ? member.cartScope : null;
  const [confirmed, setConfirmed] = useState<{ scope: string; receipt: RequestIntentReceipt; recovered?: boolean } | null>(null);
  // Keep only confirmed display data through verification. A real owner or
  // recovery boundary discards it permanently, including a later return to A.
  // The anonymous literal is not a verified session identity. Route reset
  // unmounts this body and clears its memory along with the customer shell.
  if (confirmed && (recovery !== "none" || memberSessionStatus === "verification_failed"
    || memberSessionStatus === "signed_out" || (member && !isResearchCartScope(member.cartScope))
    || (!checking && verifiedScope !== confirmed.scope))) setConfirmed(null);
  const standaloneMode = useOrderRequestMode(props.closedIntakeFallback === undefined && props.mode === undefined && !memberChecking
    && memberSessionStatus !== "checking" && recovery === "none" && memberSessionStatus !== "verification_failed"
    && owner !== null, owner ?? "unconfirmed-member");
  // The same boundaries also discard the tab's stored confirmed reference, so
  // it cannot reopen for the former member after a reload. (A different owner's
  // record is discarded by that owner's own mount.)
  const boundary = recovery !== "none" || memberSessionStatus === "verification_failed"
    || (member !== null && !isResearchCartScope(member.cartScope));
  useEffect(() => { if (boundary) { const storage = browserStorage(); if (storage) forgetConfirmedReceipt(storage); } }, [boundary]);
  if (memberChecking || memberSessionStatus === "checking") return <p role="status">Checking your existing session...</p>;
  if (recovery !== "none" || memberSessionStatus === "verification_failed") return <section key={recovery + memberSessionStatus}>
    <div role="alert">{recovery !== "none" ? <>
      <p>Complete secure account recovery to use your account. Catalog browsing is separate and does not replace an earlier request.</p>
      <a href="/research/reset-password">Continue secure account recovery</a>
    </> : <>
      <p>Your account could not be verified right now. This does not mean a password reset is required.</p>
      <button type="button" onClick={() => void refreshMember?.()}>Retry account check</button>
      <a href="/research/sign-in">Sign in</a>
    </>} <a href="/research/support">Contact support</a></div>
    {props.closedIntakeFallback === undefined && <CatalogBrowseOption
      policyAccepted={props.embedded ? props.continuationEnabled === true : undefined}
      admissionRequired={props.mode ? props.mode.contactAdmissionRequired === true : undefined} />}
  </section>;
  if (owner === null) return <section role="alert">
    <p>Your account could not be confirmed for this request. Contact support before continuing.</p><a href="/research/support">Contact support</a></section>;
  if (props.closedIntakeFallback !== undefined) {
    if (verifiedScope === null) return props.closedIntakeFallback;
    const storage = browserStorage();
    // A retained attempt still owns the recovery path. A receipt is display-only.
    const receipt = storage && readOrderRequestContinuity(storage) === "none"
      ? readConfirmedReceiptRecord(storage, verifiedScope) : null;
    return receipt ? <ReceiptView receipt={receipt} headingLevel={2} reopened workflowRead={workflowApi.owner} /> : props.closedIntakeFallback;
  }
  if (confirmed && verifiedScope === confirmed.scope) return <ReceiptView receipt={confirmed.receipt} recovered={confirmed.recovered} headingRef={receiptTarget} workflowRead={workflowApi.owner}
    headingLevel={props.embedded ? 2 : 1}
    onStartAnother={() => { const storage = browserStorage(); if (storage) forgetConfirmedReceipt(storage); setConfirmed(null); }} />;
  return <OwnedOrderRequestEntry key={owner} {...props} mode={props.mode ?? standaloneMode}
    onConfirmedReceipt={verifiedScope ? (receipt, recovered) => setConfirmed({ scope: verifiedScope, receipt, recovered }) : undefined} />;
}

export function ClosedIntakeRequestReceipt({ fallback }: Readonly<{ fallback: ReactNode }>) {
  return <OrderRequestEntryBody closedIntakeFallback={fallback} />;
}

export function EarlyAccessCatalogHelp() {
  return <div className="xenios-premium-information">
    <section className="xenios-premium-process" aria-label="Product information and review">
      <p className="xenios-premium-eyebrow">Know what you are requesting</p>
      <h2>Details that help you choose clearly.</h2>
      <p>Read the exact form, strength, package and intended use in each listing. Reviewed artwork and packaging concepts keep their captions. Ask the team for the applicable manufacturer, laboratory or lot records when you need supporting documentation.</p>
      <p>Clinical requirements, research-only restrictions and product holds stay specific to each item. The team confirms whether and how a selection can proceed.</p>
    </section>
    <section className="xenios-premium-process" aria-label="From selection to next steps">
      <p className="xenios-premium-eyebrow">How it works</p>
      <h2>A clear path from your first selection.</h2>
      <ol>{EARLY_ACCESS_REQUEST_STEPS.map((step, index) => <li key={step.id}>
        <span className="xenios-premium-step-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
        <div><h3>{step.title}</h3><p>{step.description}</p></div>
      </li>)}</ol>
    </section>
    <section className="xenios-premium-business" aria-label="Business and custom quotes">
      <div><p className="xenios-premium-eyebrow">For your business</p><h2>Have a different kind of request?</h2>
        <p>Ask about custom quantities, packaging or white label for eligible products. Logo, sample and terms are agreed separately.</p></div>
      <a className="xenios-premium-secondary" href="/research/organizations" target="_blank" rel="noopener noreferrer">Request a business quote<span className="sr-only"> (opens in a new tab)</span></a>
    </section>
    <section className="xenios-premium-faq" aria-label="Early Access questions">
      <p className="xenios-premium-eyebrow">Before you begin</p><h2>Good questions. Clear answers.</h2>
      {EARLY_ACCESS_FAQS.map(faq => <details key={faq.question}><summary>{faq.question}</summary><p>{faq.answer}</p></details>)}
    </section>
  </div>;
}

export function OrderRequestEntry(props: Props) {
  const { member, memberSessionStatus, recovery } = useResearch();
  const scope = [member?.cartScope ?? "guest", memberSessionStatus, recovery].join(":");
  return <EntryNavigationBoundary scope={scope}><div className="xenios-ea-premium xenios-premium-request-entry">
    <OrderRequestEntryBody {...props} />
    <EarlyAccessCatalogHelp />
    <section className="card mt-6" aria-label="Catalog and ordering help">
      <h2>Need help with the catalog or ordering?</h2>
      <p>Text <a href="sms:+17374186381">737-418-6381</a> or <a href="/research/support">contact Support</a>.</p>
      <p>Sending a text does not submit this request. Do not include medical information or payment details.</p>
    </section>
    <EarlyAccessContactLinks />
  </div></EntryNavigationBoundary>;
}
