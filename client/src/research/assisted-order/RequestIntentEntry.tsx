import { BoundCatalogAdmission } from "../early-access/BoundCatalogAdmission";
import { createCatalogAdmissionApi } from "../early-access/catalog-admission-api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useResearch } from "../core";
import { isResearchCartScope } from "../cart-session";
import type { StorefrontIntent } from "../storefront/entry-intent";
import type { EarlyAccessCatalogCategory } from "../../../../shared/research/assisted-order/catalog-category";
import type { RequestIntentReceipt } from "../../../../shared/research/assisted-order/request-intent";
import { orderEntryIntentFromSearch } from "../early-access/orderEntryIntent";
import { createRequestIntentApi } from "./request-intent-api";
import { RequestIntentForm } from "./RequestIntentForm";
import { loadEarlyAccessAgreementState } from "../adapters/earlyAccessAgreement";
import { CatalogBrowseOption } from "./RequestCatalogBrowser";

type Step = "products" | "contact" | "review";
const configurationApi = createRequestIntentApi();

export function useRequestIntentBridgeState() {
  const [state, setState] = useState<{ kind: "checking" | "enabled" | "disabled" }>({ kind: "checking" });
  useEffect(() => {
    let current = true;
    void configurationApi.config().then(() => { if (current) setState({ kind: "enabled" }); })
      .catch(() => { if (current) setState({ kind: "disabled" }); });
    return () => { current = false; };
  }, []);
  return state;
}
export function RequestIntentCta() {
  const state = useRequestIntentBridgeState();
  if (state.kind === "checking") return null;
  return <section className="card mt-6">
    <h2>Request products for review</h2>
    <p>Choose clinical and nonclinical items in one private request. Submission does not approve treatment, place an order or collect payment.</p>
    {state.kind === "enabled" ? <a className="btn btn-primary mt-4" href="/research/early-access/order-request">Open request form</a>
      : <p role="status">Request intake is currently unavailable. No request has been submitted.</p>}
  </section>;
}
export function RequestIntentEntry({ admissionRequired=false, embedded = false, continuationEnabled = true, onStepChange, entryIntent, entryCategory, onConfirmedReceipt, onAgreementStandingRequired, onCatalogPresentationChange }: Readonly<{
  admissionRequired?:boolean; embedded?: boolean; continuationEnabled?: boolean; onStepChange?: (step: Step) => void;
  entryIntent?: StorefrontIntent | null;
  /** The route's one read of a category link. Forwarded unchanged; the admission gate below renders the same form. */
  entryCategory?: EarlyAccessCatalogCategory | null;
  onConfirmedReceipt?: (receipt: RequestIntentReceipt) => void;
  onAgreementStandingRequired?: () => void;
  onCatalogPresentationChange?: (presented: boolean) => void;
}>) {
  const { member, memberToken, memberChecking, recovery, memberSessionStatus, refreshMember } = useResearch();
  const owner = member ? (isResearchCartScope(member.cartScope) ? member.cartScope : null)
    : memberSessionStatus === "signed_out" ? "early-access-session" : null;
  const [standing, setStanding] = useState(false);
  const [standingRevision, setStandingRevision] = useState(0);
  const refreshStandaloneStanding = useCallback(() => {
    setStanding(false);
    setStandingRevision((revision) => revision + 1);
  }, []);
  useEffect(() => {
    if (embedded) return;
    let current = true;
    setStanding(false);
    void loadEarlyAccessAgreementState().then((value) => {
      if (current) setStanding(value.kind === "accepted");
    }).catch(() => { if (current) setStanding(false); });
    return () => { current = false; };
  }, [embedded, owner, memberSessionStatus, standingRevision]);
  const tokenRef = useRef(memberToken);
  tokenRef.current = memberToken;
  const api = useMemo(() => createRequestIntentApi(() => tokenRef.current), []);
  const admissionApi=useMemo(()=>admissionRequired ? createCatalogAdmissionApi(()=>tokenRef.current) : null,[admissionRequired]);
  const hint = useMemo(() => entryIntent ?? orderEntryIntentFromSearch(
    typeof window === "undefined" ? "" : window.location.search), [entryIntent]);
  if (memberChecking || memberSessionStatus === "checking") return <p role="status">Checking your existing session...</p>;
  if (recovery !== "none" || memberSessionStatus === "verification_failed") {
    return <section key={recovery + memberSessionStatus}><div role="alert">
      {recovery !== "none" ? <><p>Complete secure account recovery to use your account.</p><a href="/research/reset-password">Continue secure account recovery</a></>
        : <><p>Your account could not be verified right now. Try the account check again.</p>
          <button type="button" onClick={() => void refreshMember?.()}>Retry account check</button><a href="/research/sign-in">Sign in</a></>}
      <a href="/research/support">Contact support</a></div>
      <CatalogBrowseOption policyAccepted={embedded ? continuationEnabled : standing} admissionRequired={admissionRequired} />
    </section>;
  }
  if (owner === null) return <section role="alert">
    <p>Your account could not be confirmed for this request. Contact support before continuing.</p><a href="/research/support">Contact support</a></section>;
  // Key by the confirmed opaque owner, never token. Token-only rerenders keep
  // the form; account switches remount it. Checking/recovery renders no form.
  const form=<RequestIntentForm key={owner} api={api} ownerKey={owner}
    embedded={embedded} continuationEnabled={embedded ? continuationEnabled : standing}
    onStepChange={onStepChange} entryIntent={hint} entryCategory={entryCategory} onConfirmedReceipt={onConfirmedReceipt}
    onCatalogPresentationChange={onCatalogPresentationChange}
    browseAdmissionRequired={admissionRequired}
    onAgreementStandingRequired={embedded ? onAgreementStandingRequired : refreshStandaloneStanding} />;
  if(!admissionRequired)return form;
  if(!admissionApi)return <p role="status">Catalog access could not be confirmed.</p>;
  if(!(embedded?continuationEnabled:standing))return <p role="status">Accept the current policy to continue.</p>;
  return <BoundCatalogAdmission key={owner} api={admissionApi}>{form}</BoundCatalogAdmission>;
}
