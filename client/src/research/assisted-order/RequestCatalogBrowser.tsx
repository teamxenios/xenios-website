import { useEffect, useMemo, useRef, useState } from "react";
import { REQUEST_INTENT_CATALOG_SEARCH_MAX_LENGTH, type RequestIntentCatalogPage } from "../../../../shared/research/assisted-order/request-intent";
import { createRequestIntentApi } from "./request-intent-api";
import { createCatalogAdmissionApi } from "../early-access/catalog-admission-api";
import { BoundCatalogAdmission } from "../early-access/BoundCatalogAdmission";
import { useEntryDestination, useEntryNavigation } from "../early-access/EntryNavigation";
import { ReviewedProductContent } from "../master-offerings/ReviewedProductContent";
import { loadEarlyAccessAgreementState } from "../adapters/earlyAccessAgreement";
import { useOrderRequestMode } from "./order-request-mode";

// A deliberately capability-limited view of the existing cookie-authorized API.
// No token getter, attempt/receipt/storage access, submit, recover or UUID source.
const cookieCatalog = createRequestIntentApi();
export const readGuestRequestCatalog = cookieCatalog.catalog;

export function RequestCatalogBrowser({ read = readGuestRequestCatalog }: {
  read?: typeof readGuestRequestCatalog;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<RequestIntentCatalogPage | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const catalogHeading = useEntryDestination("catalog");
  useEffect(() => {
    let current = true;
    setPhase("loading"); setResult(null);
    void read({ search, page, pageSize: 24 }).then(value => {
      if (current) { setResult(value); setPhase("ready"); }
    }, () => { if (current) setPhase("error"); });
    return () => { current = false; };
  }, [read, search, page, retry]);
  return <section className="xenios-order-page xenios-order-page--embedded" aria-label="Read-only catalog">
    <h2 ref={catalogHeading} tabIndex={-1} className="xenios-order-catalog-start">Browse the catalog</h2>
    <p>Browsing does not start or replace a request. Your earlier request and account recovery remain separate.</p>
    <label>Search catalog<input type="search" maxLength={REQUEST_INTENT_CATALOG_SEARCH_MAX_LENGTH} value={search}
      onChange={event => { setSearch(event.currentTarget.value); setPage(1); }} /></label>
    {phase === "loading" && <p role="status">Loading the current catalog…</p>}
    {phase === "error" && <div role="alert"><p>Catalog access could not be confirmed. Your earlier request has not been changed.</p>
      <button type="button" onClick={() => setRetry(value => value + 1)}>Retry catalog access</button></div>}
    {phase === "ready" && result && <>
      <p role="status">{result.total} catalog entries. Browsing only.</p>
      {!result.items.length && <p>No catalog entries match this search.</p>}
      <div className="xenios-order-catalog-grid">{result.items.map(item => <article className="xenios-order-card"
        key={JSON.stringify([item.productId, item.variantId])} data-product-id={item.productId} data-variant-id={item.variantId}>
        <h3>{item.productName}</h3><p>{item.specification || "Form not stated"}</p>
        <p>{item.clinicalReviewRequired ? "Clinical review required. Not a prescription." : item.researchUseOnly ? "Research Use Only. Nonclinical use only." : "Internal review required."}</p>
        <p>Final availability and pricing require review.</p>
        {item.accessNotice && <p>{item.accessNotice}</p>}
        {item.reviewMessage && <p>{item.reviewMessage}</p>}
        {item.reviewedContent && <details><summary>View details for {item.productName}</summary>
          <ReviewedProductContent content={item.reviewedContent} /></details>}
      </article>)}</div>
      <nav aria-label="Catalog pages"><button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous page</button>
        <span>Page {page}</span><button type="button" disabled={page * result.pageSize >= result.total}
          onClick={() => setPage(value => value + 1)}>Next page</button></nav>
    </>}
  </section>;
}

/** The existing policy and contact gates remain authoritative and separate from
 * this GET-only reader. Their explicit admission action never submits a request. */
export function CatalogBrowseOption({ policyAccepted, admissionRequired, returnDestination }: {
  policyAccepted?: boolean; admissionRequired?: boolean;
  /** Only the still-mounted original review may request this return target. */
  returnDestination?: "review";
}) {
  const [open, setOpen] = useState(false);
  const [standing, setStanding] = useState<boolean | null | "unavailable">(null);
  const mode = useOrderRequestMode(open && admissionRequired === undefined, "independent-catalog-browse");
  const navigation = useEntryNavigation();
  const admissionApi = useMemo(() => createCatalogAdmissionApi(), []);
  const action = useRef<ReturnType<NonNullable<typeof navigation>["begin"]> | null>(null);
  useEffect(() => {
    if (!open || policyAccepted !== undefined) return;
    let current = true;
    void loadEarlyAccessAgreementState().then(value => {
      if (current) setStanding(value.kind === "error" ? "unavailable" : value.kind === "accepted");
    }, () => { if (current) setStanding("unavailable"); });
    return () => { current = false; };
  }, [open, policyAccepted]);
  const accepted = policyAccepted ?? standing;
  useEffect(() => {
    if (open && accepted === true) navigation?.complete(action.current, "next");
  }, [open, accepted, navigation]);
  return <section aria-label="Independent catalog browsing">
    {!open ? <button type="button" className="xenios-order-button" onClick={() => {
      action.current = navigation?.begin() ?? null; setOpen(true);
    }}>Browse the catalog</button> : <>
      <button type="button" onClick={() => {
        if (!returnDestination) { navigation?.cancel(); setOpen(false); return; }
        const intent = navigation?.begin() ?? null;
        setOpen(false);
        navigation?.complete(intent, returnDestination);
      }}>Back to account or earlier request</button>
      {accepted === null ? <p role="status">Checking the current Early Access policy…</p>
        : accepted === "unavailable" ? <p role="alert">Your policy standing could not be confirmed. <a href="/earlyaccess">Check Early Access again</a></p>
        : !accepted ? <p role="status">Review and accept the current Early Access policy before catalog access can be confirmed. <a href="/earlyaccess">Review the policy</a></p>
        : admissionRequired === undefined && mode.kind === "checking" ? <p role="status">Checking the current catalog path…</p>
        : admissionRequired === undefined && mode.kind !== "mixed" ? <p role="alert">The current catalog path could not be confirmed. Keep your earlier request and contact support.</p>
        : (admissionRequired ?? mode.contactAdmissionRequired === true) ? <BoundCatalogAdmission api={admissionApi}><RequestCatalogBrowser /></BoundCatalogAdmission>
          : <RequestCatalogBrowser />}
    </>}
  </section>;
}
