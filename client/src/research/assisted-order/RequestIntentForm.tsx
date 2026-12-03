import { useContext, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { validateAddress, type AssistedOrderCatalogSort, type AssistedOrderContactInput } from "../../../../shared/research/assisted-order/contract";
import {
  REQUEST_INTENT_CATALOG_SEARCH_MAX_LENGTH, REQUEST_INTENT_NOTICE, REQUEST_INTENT_RECOVERY_NOTICE, validateRequestIntentInput,
  type RequestIntentCatalogItem, type RequestIntentCatalogPage, type RequestIntentInput, type RequestIntentReceipt,
} from "../../../../shared/research/assisted-order/request-intent";
import type { DirectPurchaseRefusal } from "../../../../shared/research/master-offerings/pathway-authority";
import { mixedInquiryPriceNote } from "../../../../shared/research/early-access/quote-only";
import { HCG_STRENGTH_REVIEW } from "../../../../shared/research/master-offerings/hcg-strength-review";
import { catalogItemKey, clampQuantity, requiredAcknowledgmentEntries, agreementRequirementKey, type AssistedOrderWizardConfig } from "./wizard-state";
import { createRequestIntentApi, RequestIntentHttpError, isKnownIntentPrewriteRefusal, intentRefusalGuidance, type RequestIntentApi } from "./request-intent-api";
import { clearConfirmedIntentAttempt, clearFirstRefusedIntentAttempt, postIntentAttempt, readIntentAttempt, type IntentAttempt } from "./request-intent-attempt";
import { forgetConfirmedReceipt, readConfirmedReceiptRecord, rememberConfirmedReceipt } from "./request-intent-continuation";
import type { StorefrontIntent } from "../storefront/entry-intent";
import { isResearchCartScope } from "../cart-session";
import { ProductMedia } from "../product-media/ProductMedia";
import { ListingQuestion } from "../catalog-help/ListingQuestion";
import { ReviewedProductContent } from "../master-offerings/ReviewedProductContent";
import { reviewedBrowseSummary, reviewedPackage } from "@shared/research/master-offerings/approved-content";
import { EARLY_ACCESS_ENTRY_PATH, normalizeResearchPath } from "@shared/research/paths";
import { CatalogStartingPointGuide } from "../early-access/CatalogStartingPointGuide";
import { RequestIntentReceipt as ReceiptView } from "./RequestIntentReceipt";
import { ReferralCodeCheck } from "./ReferralCodeCheck";
import { matchesOrderEntryIntent, orderEntryQuantityAllowed } from "../early-access/orderEntryIntent";
import { catalogPresentationLabel } from "../master-offerings/catalog-presentation-labels";
import { MASTER_OFFERING_FAMILY_LABELS, isMasterOfferingFamily } from "../../../../shared/research/master-offerings/contract";
import { catalogQueryForCategory, type EarlyAccessCatalogCategory } from "../../../../shared/research/assisted-order/catalog-category";
import { catalogFamilyLabel, familyNamedBySearch } from "./catalog-no-result";
import "./assisted-order.css";
import "./guest-catalog-phone.css";
import { EARLY_ACCESS_REQUEST_CTA, finalRequestActionLabel } from "../early-access/request-experience-copy";
import { PersistentRequestBar } from "./PersistentRequestBar";
import { EarlyAccessCatalogNavigation, EarlyAccessContactLinks } from "../early-access/EarlyAccessContactLinks";
import { CatalogContactDraftContext, CatalogAdmissionStandingContext, type CatalogContactDraft, type CatalogAdmissionView } from "../early-access/PreCatalogContact";
import { EntryNavigationBoundary, useEntryDestination, useEntryNavigation } from "../early-access/EntryNavigation";
import { CatalogBrowseOption } from "./RequestCatalogBrowser";

import { REQUEST_GOALS, normalizeOptionalIntake, type RequestGoal, type ReferralChoice } from "../../../../shared/research/assisted-order/optional-intake";
import { parseReferralSelector } from "../../../../shared/research/referral-v1";

const defaultApi = createRequestIntentApi();

/** The longest selector the canonical referral parser reads, so the browser never cuts a pasted link short. */
export const REFERRAL_FIELD_MAX_LENGTH = 512;
export type ReferralLinkNote = "" | "private_link" | "other_link";
export const REFERRAL_LINK_NOTES: Readonly<Record<Exclude<ReferralLinkNote, "">, string>> = {
  private_link: "This kind of referral link can't be entered here. Open it in a new tab to use it, or enter a referral code if you have one.",
  other_link: "This link can't be used here. Enter the referral code itself, or clear the field to skip.",
};
/** Announced politely when a pasted link was replaced by the code it carries, so the changed value is not silent. */
export const REFERRAL_LINK_USED = "We used the code from the link.";
/**
 * A pasted Xenios share link that carries a readable code becomes that code, read by the
 * same parser the referral routes use. Any other text is kept exactly as entered, so the
 * existing 2–24 character check still decides what can be sent with the request.
 */
export function readReferralField(raw: string, origin: string): Readonly<{ value: string; note: ReferralLinkNote; fromLink: boolean }> {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return { value: raw, note: "", fromLink: false };
  const selector = parseReferralSelector(trimmed, origin);
  if (selector?.kind === "alias") return { value: selector.value, note: "", fromLink: true };
  return { value: raw, note: selector?.kind === "opaque" ? "private_link" : "other_link", fromLink: false };
}
type Selection = Readonly<{ item: RequestIntentCatalogItem; quantity: number }>;

function hasHcgSource(item: RequestIntentCatalogItem): boolean {
  const source = item.sourceSelection;
  return source?.family === HCG_STRENGTH_REVIEW.family &&
    source.variantId === HCG_STRENGTH_REVIEW.variantId &&
    (source.slug === HCG_STRENGTH_REVIEW.legacySlug || source.slug === HCG_STRENGTH_REVIEW.slug);
}

// The status of any row whose details are under review. It is printed from this
// constant, never from the row's action label, which the quote-only list may
// replace with the quote wording.
const DETAILS_UNDER_REVIEW = HCG_STRENGTH_REVIEW.actionLabel;

function isHeldHcg(item: RequestIntentCatalogItem): boolean {
  return item.intentExclusion === "specification_review" && hasHcgSource(item);
}

function presentHeldHcg(item: RequestIntentCatalogItem): RequestIntentCatalogItem {
  if (!hasHcgSource(item) || item.intentExclusion === "specification_review") return item;
  // A copy loaded before the hold still carries the disputed strength. Show the held form.
  return {
    ...item,
    specification: HCG_STRENGTH_REVIEW.specification,
    accessNotice: HCG_STRENGTH_REVIEW.notice,
    reviewedContent: undefined,
    reviewedMedia: undefined,
    sourceSelection: {
      family: HCG_STRENGTH_REVIEW.family,
      slug: HCG_STRENGTH_REVIEW.slug,
      variantId: HCG_STRENGTH_REVIEW.variantId,
    },
    // Held is a review reason, not a refusal: the listing can still be asked about.
    selectableForReview: true,
    intentExclusion: "specification_review",
    actionLabel: HCG_STRENGTH_REVIEW.actionLabel,
  };
}

function refreshHeldSelections(
  selected: ReadonlyMap<string, Selection>,
  items: readonly RequestIntentCatalogItem[],
): ReadonlyMap<string, Selection> {
  let next: Map<string, Selection> | undefined;
  for (const item of items) {
    if (item.intentExclusion !== "specification_review" || !item.sourceSelection) continue;
    const key = catalogItemKey(item);
    const prior = selected.get(key);
    if (!prior || prior.item.sourceSelection?.variantId !== item.sourceSelection.variantId) continue;
    next ??= new Map(selected);
    next.set(key, { item, quantity: prior.quantity });
  }
  return next ?? selected;
}
function browserStorage(): Storage | null { try { return window.sessionStorage; } catch { return null; } }

// Presentation of the server's reason only. Request eligibility remains the
// server's selectableForReview/intentExclusion decision, separate from purchase.
const RESTRICTION_COPY: Readonly<Record<DirectPurchaseRefusal, string>> = {
  provider_pathway_family: "Provider review is required before any purchase.",
  care_pathway_display_state: "Provider review is required before any purchase.",
  family_outside_launch_scope: "This item is not offered for direct purchase.",
  classification_pending: "Product classification must be confirmed before purchase.",
  formulation_hold: "This formulation is on hold pending review.",
  non_merchandise_family: "This shipping or service entry is not a product request.",
};
function restrictionCopy(code: string): string {
  return Object.prototype.hasOwnProperty.call(RESTRICTION_COPY, code)
    ? RESTRICTION_COPY[code as DirectPurchaseRefusal]
    : "A purchase restriction applies. Its details need to be confirmed.";
}

/** The same words, ignoring case and spacing. */
function samePresentation(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (value: string | null | undefined) => (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return Boolean(norm(a)) && norm(a) === norm(b);
}

/**
 * Distinguish rows of the same strength using the reviewed package shown in Details.
 * Some variants are named by their package ("30 capsules"), so the variant label and
 * the reviewed package are the same words. They are said once.
 */
function rowSpecification(item: RequestIntentCatalogItem, fallbackSpecification?: string): string {
  const specification = item.specification || fallbackSpecification;
  const packageLabel = reviewedPackage(item.reviewedContent)
    ?? item.reviewedContent?.specifications?.find(({ label }) => label === "Listed package")?.value;
  return [specification, samePresentation(packageLabel, specification) ? undefined : packageLabel]
    .filter(Boolean).join(", ");
}

function catalogRowName(item: RequestIntentCatalogItem, fallbackSpecification?: string): string {
  return [item.productName, rowSpecification(item, fallbackSpecification)].filter(Boolean).join(", ");
}

function CatalogDetails({ item, variantIds, showMedia }: {
  item: RequestIntentCatalogItem;
  variantIds: readonly string[];
  showMedia: boolean;
}) {
  return <Dialog>
    <DialogTrigger asChild>
      <button type="button" className="xenios-order-link"
        aria-label={"View details for " + catalogRowName(item)}>
        View details
      </button>
    </DialogTrigger>
    <DialogContent className="xenios-premium-product-dialog max-h-[calc(100dvh_-_2rem)] w-[calc(100vw_-_2rem)] min-w-0 overflow-y-auto rounded-xl bg-paper text-ink max-[701px]:grid-cols-[minmax(0,1fr)] max-[701px]:px-[16px]">
      <DialogTitle className="break-words pr-8 max-[701px]:pr-[max(40px,calc(2rem_+_8px))]">{item.productName}</DialogTitle>
      <DialogDescription className="text-ink-mute">
        {item.selectableForReview
          ? "Return to the catalog to add this selection for review. Final quantities, prices and availability are confirmed during review."
          : "Return to the catalog for this listing’s current availability and request options."}
      </DialogDescription>
      <DialogClose asChild>
        <button type="button" className="min-h-11 justify-self-start rounded-md px-2 text-sm font-semibold text-ink underline">
          Back to catalog
        </button>
      </DialogClose>
      {showMedia && <ProductMedia productName={item.productName} variantIds={variantIds} reviewedMedia={item.reviewedMedia} detail />}
      <ListingQuestion variantReference={item.sourceSelection?.variantId} />
      {item.reviewedContent && item.reviewMessage && <p><strong>{DETAILS_UNDER_REVIEW}.</strong> {item.reviewMessage}</p>}
      {item.reviewedContent && <ReviewedProductContent content={item.reviewedContent} inDialog />}
      {(item.specification || item.format || item.packBasis) && <dl className="grid min-w-0 gap-2 break-words text-sm">
        {item.specification && <div><dt className="font-semibold">Specification</dt><dd>{item.specification}</dd></div>}
        {item.format && <div><dt className="font-semibold">Format</dt><dd>{item.format}</dd></div>}
        {item.packBasis && <div><dt className="font-semibold">Pack basis</dt><dd>{item.packBasis}</dd></div>}
      </dl>}
      <EarlyAccessContactLinks compact />
    </DialogContent>
  </Dialog>;
}

/** The price line on a request-intent card. Quote-only items read "Request a quote". */
export function requestIntentPriceNote(item: Readonly<{ unitPriceCents: number | null; clinicalReviewRequired: boolean }>): string {
  return mixedInquiryPriceNote(item.clinicalReviewRequired);
}

type RequestIntentFormProps = Readonly<{ api?: RequestIntentApi; storage?: Storage | null; embedded?: boolean;
  continuationEnabled?: boolean; onStepChange?: (step: "products" | "contact" | "review") => void;
  /** Called only after a proven first prewrite agreement refusal, never an uncertain retry. */
  onAgreementStandingRequired?: () => void;
  /** Reports existing admission for surrounding presentation only. */
  onCatalogPresentationChange?: (presented: boolean) => void;
  entryIntent?: StorefrontIntent | null; onConfirmedReceipt?: (receipt: RequestIntentReceipt, recovered?: boolean) => void;
  /** A category link the route read once, before any intake or history change. It only pre-sets the catalog view. */
  entryCategory?: EarlyAccessCatalogCategory | null;
  /** The opaque owner this mount is keyed by. A reference confirmed earlier in this tab reopens only for the same owner. */
  ownerKey?: string;
  /** Existing server configuration, never admission or request authority. */
  browseAdmissionRequired?: boolean }>;

/** Reusable inside the existing customer shell. No new global Auth, cart, catalog or legal authority. */
const CLINICAL_REVIEW_SENTENCE = "Clinical review required.";

export function RequestIntentForm(props: RequestIntentFormProps) {
  return <EntryNavigationBoundary scope={props.ownerKey ?? "unscoped"}><OwnedRequestIntentForm {...props} /></EntryNavigationBoundary>;
}

function OwnedRequestIntentForm(props: RequestIntentFormProps) {
  // "Start another request" remounts the session, so every selection, contact
  // draft, acknowledgment and frozen attempt of the confirmed request is gone.
  const [generation, setGeneration] = useState(0);
  const navigation = useEntryNavigation();
  const admissionContact = useContext(CatalogContactDraftContext);
  const admissionStanding = useContext(CatalogAdmissionStandingContext);
  // Like the admission contact, a category link applies to the first session only, so a view the
  // customer cleared does not come back on "Start another request".
  return <RequestIntentFormSession key={generation} {...props}
    entryCategory={generation === 0 ? props.entryCategory : null}
    admissionContact={generation === 0 ? admissionContact : null}
    admissionStanding={generation === 0 ? admissionStanding : null}
    presentationStanding={admissionStanding?.admitted === true}
    onStartAnother={() => {
      const intent = navigation?.begin() ?? null;
      setGeneration((value) => value + 1);
      navigation?.complete(intent, "catalog");
    }} />;
}

function RequestIntentFormSession({
  api = defaultApi, storage = browserStorage(), embedded = false, continuationEnabled = true, onStepChange, entryIntent, entryCategory, onConfirmedReceipt,
  ownerKey = "unscoped", onStartAnother, onAgreementStandingRequired, onCatalogPresentationChange, admissionContact, admissionStanding, presentationStanding, browseAdmissionRequired = false,
}: RequestIntentFormProps & Readonly<{
  onStartAnother: () => void; admissionContact: CatalogContactDraft | null;
  admissionStanding: CatalogAdmissionView | null;
  /** Current gate standing survives the deliberate clearing of old contact/referral prefills. */
  presentationStanding: boolean;
}>) {
  // Only the public guest mount has non-sticky chrome. Member shells retain their
  // current layout and own sticky-header behavior.
  const compactGuestCatalog = embedded && ownerKey === "early-access-session";
  const catalogStartRef = useRef<HTMLHeadingElement | null>(null);
  const catalogSearchRef = useRef<HTMLInputElement>(null);
  const pendingLastRemovalFocus = useRef(false);
  const pendingCatalogAddFocus = useRef<{ key: string; trigger: HTMLButtonElement } | null>(null);
  const catalogQuantityInputs = useRef(new Map<string, HTMLInputElement>());
  const pendingCatalogScroll = useRef(false);
  const pendingPageFocus = useRef<"previous" | "next" | null>(null);
  const previousPageButton = useRef<HTMLButtonElement>(null);
  const nextPageButton = useRef<HTMLButtonElement>(null);
  // A search, filter, sort or view change starts a different catalog read, so a
  // page control pressed earlier no longer owns where focus returns.
  const clearPendingCatalogNavigation = () => { pendingCatalogScroll.current = false; pendingPageFocus.current = null; };
  const requestSummaryId = useId();
  const catalogToolsId = useId();
  const contactFormId = useId();
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);
  const [restored] = useState(() => storage ? readIntentAttempt(storage) : null);
  // A reference confirmed in an earlier page load of this tab is shown again. An
  // uncertain attempt still takes precedence, because it may need recovery.
  const [reopened] = useState(() => storage && !restored ? readConfirmedReceiptRecord(storage, ownerKey) : null);
  // A reopened receipt reports the final step, as a live confirmation does, so a surrounding shell matches it.
  const [step, setStep] = useState<"products" | "contact" | "review">(reopened ? "review" : "products");
  const [config, setConfig] = useState<AssistedOrderWizardConfig | null>(null);
  const [requirementsNeedRefresh, setRequirementsNeedRefresh] = useState(false);
  const [catalog, setCatalog] = useState<RequestIntentCatalogPage | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [catalogPolicyRefused, setCatalogPolicyRefused] = useState(false);
  const catalogAdmitted = continuationEnabled && !catalogPolicyRefused;
  useEffect(() => {
    if (!continuationEnabled) setCatalogPolicyRefused(false);
  }, [continuationEnabled]);
  function lostCatalogStanding(error: unknown) {
    return error instanceof RequestIntentHttpError && error.status === 403
      && error.code === "agreement_standing_required";
  }
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [search, setSearch] = useState("");
  // A category link pre-sets the view once, when this session mounts. It selects no item and
  // grants nothing. A product link keeps its own lookup, so it takes precedence.
  const [family, setFamily] = useState(() => entryIntent || !entryCategory ? "" : catalogQueryForCategory(entryCategory).family ?? "");
  const [presentation, setPresentation] = useState<"" | "topicals">(() =>
    !entryIntent && entryCategory === "topicals" ? "topicals" : "");
  const [rankingNotice, setRankingNotice] = useState(false);
  const [sort, setSort] = useState<"" | AssistedOrderCatalogSort>("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<ReadonlyMap<string, Selection>>(new Map());
  const [selectionAnnouncement, setSelectionAnnouncement] = useState("");
  const [editingSelection, setEditingSelection] = useState<string | null>(null);
  const selectedEditFocus = useRef<string | null>(null);
  const [contact, setContact] = useState<AssistedOrderContactInput | null>(null);
  // Unreviewed values belong only to this mounted form, never retry storage.
  const [contactDraft, setContactDraft] = useState<FormData | null>(null);
  const [goal, setGoal] = useState<RequestGoal | "">("");
  const [referralCode, setReferralCode] = useState("");
  const [referralLinkNote, setReferralLinkNote] = useState<ReferralLinkNote>("");
  const [referralFromLink, setReferralFromLink] = useState(false);
  const enterReferralCode = (raw: string) => {
    const next = readReferralField(raw, window.location.origin);
    setReferralCode(next.value);
    setReferralLinkNote(next.note);
    setReferralFromLink(next.fromLink);
  };
  const [referralName, setReferralName] = useState("");
  // No implicit use of saved PII. An unanswered choice blocks only when a saved
  // temporary row is available; omission is always an explicit review control.
  const [referralMode, setReferralMode] = useState<ReferralChoice["mode"] | "">("");
  const referralAvailable = Boolean(admissionStanding?.admitted && admissionStanding.referralRevision);
  const referralEnabled = config?.optionalIntakeEnabled === true && admissionStanding?.referralEnabled === true;
  const referralCodeAccepted = /^[A-Za-z0-9][A-Za-z0-9-]{1,23}$/.test(referralCode.trim());
  function optionalAnswers() {
    if (!config?.optionalIntakeEnabled) return undefined;
    if (!referralEnabled) return normalizeOptionalIntake({goal:goal || undefined,referralCode});
    if (referralAvailable && !referralMode) throw new Error("Choose whether to include the saved referral information.");
    const referralChoice: ReferralChoice | undefined = referralMode === "use_saved"
      ? {mode:"use_saved",admissionRevision:admissionStanding!.referralRevision!}
      : referralMode === "replace" ? {mode:"replace",referralName,referralCode}
      : referralMode === "omit" ? {mode:"omit"} : undefined;
    return normalizeOptionalIntake({goal:goal || undefined,...(referralChoice?{referralChoice}: {referralCode})});
  }
  const [billingSame, setBillingSame] = useState(true);
  const [acknowledged, setAcknowledged] = useState<ReadonlySet<string>>(new Set());
  const [receipt, setReceipt] = useState<RequestIntentReceipt | null>(reopened);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const frozen = useRef<{ readonly attempt: IntentAttempt; readonly input: RequestIntentInput; postsStarted: number } | null>(null);
  const locked = useRef(false);
  const hcgHoldConfirmed = useRef(false);
  const mounted = useRef(true);
  const heading = catalogStartRef;
  const navigation = useEntryNavigation();
  const catalogTarget = useEntryDestination("catalog");
  const contactTarget = useEntryDestination("contact");
  const reviewTarget = useEntryDestination("review");
  const receiptTarget = useEntryDestination("receipt");
  const stepIntent = useRef<ReturnType<NonNullable<typeof navigation>["begin"]> | null>(null);
  function moveToStep(next: "products" | "contact" | "review") {
    stepIntent.current = navigation?.begin() ?? null;
    setStep(next);
    navigation?.complete(stepIntent.current, next === "products" ? "catalog" : next);
  }
  const setCatalogHeading = useCallback((node: HTMLHeadingElement | null) => {
    heading.current = node;
    catalogTarget(step === "products" ? node : null);
  }, [catalogTarget, step]);
  const setReceiptHeading = useCallback((node: HTMLHeadingElement | null) => {
    heading.current = node;
    receiptTarget(node);
  }, [receiptTarget]);
  const [hintItem, setHintItem] = useState<RequestIntentCatalogItem | null>(null);
  const [hintChecked, setHintChecked] = useState(false);
  const hintKey = entryIntent ? JSON.stringify(entryIntent) : "";

  const confirmHcgHold = useCallback(() => {
    if (hcgHoldConfirmed.current) return;
    hcgHoldConfirmed.current = true;
    setHintItem((prior) => prior && presentHeldHcg(prior));
    setSelected((prior) => refreshHeldSelections(
      prior, [...prior.values()].map(({ item }) => presentHeldHcg(item)),
    ));
    setCatalog((prior) => prior ? { ...prior, items: prior.items.map(presentHeldHcg) } : prior);
  }, []);

  function addCatalogSelection(item: RequestIntentCatalogItem, quantity: number, trigger?: HTMLButtonElement) {
    if (!item.selectableForReview) return;
    // Once the hold is known, a stale copy of the listing is added in its held form.
    const chosen = hcgHoldConfirmed.current ? presentHeldHcg(item) : item;
    const key = catalogItemKey(chosen);
    if (selected.has(key) || selected.size >= 200) return;
    // Only the actual focused row Add owns a focus return. Hints and unfocused
    // programmatic clicks keep their current focus and do not create this intent.
    if (trigger && trigger.ownerDocument === document && trigger.isConnected
      && !trigger.disabled && document.activeElement === trigger) {
      pendingCatalogAddFocus.current = { key, trigger };
    }
    setSelected((prior) => {
      if (prior.has(key) || prior.size >= 200) return prior;
      return new Map(prior).set(key, { item: chosen, quantity });
    });
  }
  useLayoutEffect(() => {
    const pending = pendingCatalogAddFocus.current;
    if (!pending) return;
    pendingCatalogAddFocus.current = null;
    if (step !== "products" || !catalogAdmitted || !selected.has(pending.key)) return;
    const input = catalogQuantityInputs.current.get(pending.key);
    if (!input || !input.isConnected || input.ownerDocument !== document || input.disabled
      || input.closest('[hidden],[inert],[aria-hidden="true"]')) return;
    const active = document.activeElement;
    // React replaced the focused Add. A customer who moved elsewhere owns that
    // new focus; do not pull Search or another control back into the row.
    if (active === document.body || active === pending.trigger && !pending.trigger.isConnected) input.focus();
  }, [selected, step, catalogAdmitted]);
  useEffect(() => { onStepChange?.(step); }, [step, onStepChange]);
  useEffect(() => {
    let current = true;
    setHintItem(null); setHintChecked(false);
    if (!catalogAdmitted || !entryIntent || restored || reopened) return;
    // Navigation is only a hint. Re-resolve the full family from the neutral
    // audience-scoped catalog; CARE never takes the old Research redirect.
    void (async () => {
      const matches: RequestIntentCatalogItem[] = [];
      let sawHcgHold = false;
      let total: number | null = null, scanned = 0;
      const seen = new Set<string>();
      for (let page = 1; page <= 500; page += 1) {
        const result = await api.catalog({ family: entryIntent.family, page, pageSize: 100 });
        if (!current) return;
        if (result.page !== page || result.pageSize !== 100
          || (total !== null && total !== result.total)
          || result.items.length !== Math.min(100, Math.max(0, result.total - (page - 1) * 100))) throw new Error("Incomplete hint.");
        total = result.total;
        for (const item of result.items) {
          const key = catalogItemKey(item);
          if (seen.has(key)) throw new Error("Ambiguous hint.");
          seen.add(key);
          if (isHeldHcg(item)) sawHcgHold = true;
          if (matchesOrderEntryIntent(item, entryIntent)) matches.push(item);
        }
        scanned += result.items.length;
        if (scanned === total) {
          if (sawHcgHold) confirmHcgHold();
          const match = matches.length === 1 ? matches[0] : null;
          if (match && match.selectableForReview && orderEntryQuantityAllowed(match, entryIntent.quantity)) {
            setHintItem(hcgHoldConfirmed.current ? presentHeldHcg(match) : match);
          }
          setHintChecked(true); return;
        }
      }
      throw new Error("Incomplete hint.");
    })().catch((error: unknown) => {
      if (!current) return;
      if (lostCatalogStanding(error)) setCatalogPolicyRefused(true);
      else setHintChecked(true);
    });
    return () => { current = false; };
  }, [api, hintKey, restored, reopened, confirmHcgHold, catalogAdmitted]);
  const selections = [...selected.values()];
  const selectedUnits = selections.reduce((total, selection) => total + selection.quantity, 0);
  const selectedProducts = new Set(selections.map(({ item }) => item.productId)).size;
  const requirements = config ? requiredAcknowledgmentEntries(config, selections.some(({ item }) => item.researchUseOnly)) : [];
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!pendingLastRemovalFocus.current || selected.size !== 0) return;
    pendingLastRemovalFocus.current = false;
    // Both the card Remove and the inline-summary Remove disappear here.
    // Search stays available even when that item is off the current page.
    if (step === "products" && catalogAdmitted) catalogSearchRef.current?.focus();
  }, [selected, step, catalogAdmitted]);
  const confirmedCatalogPresentation = catalogAdmitted && presentationStanding;
  useEffect(() => {
    onCatalogPresentationChange?.(confirmedCatalogPresentation);
    return () => onCatalogPresentationChange?.(false);
  }, [confirmedCatalogPresentation, onCatalogPresentationChange]);
  useEffect(() => {
    if (restored || reopened) return;
    let current = true;
    void api.config().then((value) => { if (current) setConfig(value); })
      .catch(() => { if (current) setError("Current request requirements are unavailable. Submission remains closed."); });
    return () => { current = false; };
  }, [api, restored, reopened]);
  useEffect(() => {
    if (restored || reopened || !catalogAdmitted) {
      setCatalog(null);
      return;
    }
    let current = true;
    setCatalog(null);
    setCatalogFailed(false);
    void api.catalog({ search, family: family || undefined, presentation: presentation || undefined,
      sort: sort || undefined, page, pageSize: 24 })
      .then((value) => {
        if (!current) return;
        if (value.rankUnavailable && (sort === "best_sellers" || sort === "most_requested_research_peptides")) {
          setRankingNotice(true); setSort(""); setPage(1);
        }
        if (value.items.some(isHeldHcg)) confirmHcgHold();
        const items = hcgHoldConfirmed.current ? value.items.map(presentHeldHcg) : value.items;
        setCatalog(items === value.items ? value : { ...value, items });
        setSelected((prior) => refreshHeldSelections(prior, items));
      })
      .catch((error: unknown) => {
        if (!current) return;
        if (lostCatalogStanding(error)) setCatalogPolicyRefused(true);
        else setCatalogFailed(true);
      });
    return () => { current = false; };
  }, [api, search, family, presentation, sort, page, restored, reopened, catalogRetry, confirmHcgHold, catalogAdmitted]);

  async function refreshRequirements() {
    if (locked.current || !requirementsNeedRefresh || frozen.current) return;
    locked.current = true; setBusy(true);
    try {
      const value = await api.config();
      if (!mounted.current) return;
      setConfig(value); setAcknowledged(new Set()); setRequirementsNeedRefresh(false); setError("");
    } catch {
      if (mounted.current) setError("The current requirements could not be refreshed. Your selections and contact details are still here. Try again or contact support.");
    } finally { locked.current = false; if (mounted.current) setBusy(false); }
  }

  async function recover() {
    if (!restored || !storage || locked.current) return;
    const intent = navigation?.begin() ?? null;
    locked.current = true; setBusy(true);
    try {
      const saved = await api.recover(restored.key);
      if (!mounted.current) return;
      if (!saved) { setError("The saved result is not yet confirmed. Keep this attempt and check again, or contact support before any replacement."); return; }
      if (!clearConfirmedIntentAttempt(storage, restored)) throw new Error("Session changed.");
      setReceipt(saved); setError("");
      rememberConfirmedReceipt(storage, ownerKey, saved);
      onConfirmedReceipt?.(saved, true);
      navigation?.complete(intent, "receipt");
    } catch { if (mounted.current) setError(REQUEST_INTENT_RECOVERY_NOTICE); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }
  function rememberContactDraft(form: HTMLFormElement) {
    const data = new FormData(form);
    // Hidden billing fields are absent; explicit empty values are still current.
    for (const suffix of ["Line1", "Line2", "City", "Region", "PostalCode", "CountryCode"]) {
      const name = "billing" + suffix, retained = contactDraft?.get(name) ?? null;
      if (!data.has(name) && retained !== null) data.set(name, retained);
    }
    setContactDraft(data);
  }
  function captureContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    try { optionalAnswers(); }
    catch { setError("Return to products to check the referral choice or optional referral information."); return; }
    const address = (prefix: string) => validateAddress(prefix, {
      line1: text(prefix + "Line1"), line2: text(prefix + "Line2") || undefined, city: text(prefix + "City"),
      region: text(prefix + "Region"), postalCode: text(prefix + "PostalCode"), countryCode: text(prefix + "CountryCode"),
    });
    try {
      const shippingAddress = address("shipping");
      if (data.get("age") !== "on") throw new Error("Age confirmation is required.");
      setContact({ fullLegalName: text("name"), email: text("email"), mobilePhone: text("phone"),
        ageConfirmed: true, shippingAddress, billingSameAsShipping: billingSame,
        billingAddress: billingSame ? shippingAddress : address("billing") });
      setContactDraft(null);
      moveToStep("review"); setError("");
    } catch { setError("Complete the required contact and address fields."); }
  }
  async function submit() {
    if (locked.current || !storage || !config || !contact || !continuationEnabled || requirementsNeedRefresh) return;
    const intent = navigation?.begin() ?? null;
    locked.current = true; setBusy(true);
    let firstPost = false;
    let sentSnapshot: typeof frozen.current = null;
    try {
      if (!frozen.current) {
        if (!requirements.length || requirements.some((entry) => !acknowledged.has(agreementRequirementKey(entry)))) {
          throw new Error("Confirm the displayed acknowledgments.");
        }
        const acceptedAt = new Date().toISOString();
        const attempt: IntentAttempt = { key: crypto.randomUUID(), acceptedAt, state: "in_flight" };
        const input = validateRequestIntentInput({
          idempotencyKey: attempt.key, contact,
          ...(optionalAnswers() ? {optionalIntake:optionalAnswers()} : {}),
          lines: selections.map(({ item, quantity }) => ({ productId: item.productId, variantId: item.variantId, quantity })),
          agreements: requirements.map(({ kind, version }) => ({ kind, version, accepted: true, acceptedAt })),
        });
        frozen.current = { attempt, input, postsStarted: 0 };
      }
      const snapshot = frozen.current;
      sentSnapshot = snapshot;
      const saved = await postIntentAttempt(storage, snapshot.attempt, () => {
        // The marker has already been preserved. Count the ACTUAL call before
        // awaiting it, so a later refusal can never erase an earlier lost reply.
        firstPost = snapshot.postsStarted === 0;
        snapshot.postsStarted += 1;
        return api.submit(snapshot.input);
      }, () => mounted.current);
      if (mounted.current) {
        setReceipt(saved); setError("");
        // Display continuity only; the marker above is already cleared and the server holds the request.
        rememberConfirmedReceipt(storage, ownerKey, saved);
        onConfirmedReceipt?.(saved);
        navigation?.complete(intent, "receipt");
      }
    } catch (error) {
      if (sentSnapshot && frozen.current === sentSnapshot && isKnownIntentPrewriteRefusal(error)
        && clearFirstRefusedIntentAttempt(storage, sentSnapshot.attempt,
          { firstPost, stillCurrent: mounted.current, error })) {
        frozen.current = null;
        setAcknowledged(new Set());
        if (error.status === 400 && error.code === "current_acknowledgments_required") {
          // Only a proven first prewrite refusal may replace the requirements.
          // An earlier uncertain POST retains its original payload and key.
          setConfig(null); setRequirementsNeedRefresh(true);
          setError("This request was not saved. Refresh the current requirements, then review and confirm them before submitting a new attempt.");
        } else if (error.status === 403 && error.code === "agreement_standing_required"
          && onAgreementStandingRequired) {
          // We are inside the existing first-post + owned-marker clearance
          // proof. A lost reply or later refusal never reaches this callback.
          // Keep the request form mounted: selections, contact and billing stay
          // in memory. Reaccepting the policy must NOT auto-submit this request.
          setConfig(null);
          setRequirementsNeedRefresh(true);
          setError("This request was not saved. Review the current access policy and refresh the request requirements before submitting again. Your selections and contact details are still on this page. Nothing will be submitted automatically.");
          onAgreementStandingRequired();
        } else {
          if (error.status === 400 && error.code === "selection_requires_refresh" &&
            selections.some(({ item }) => hasHcgSource(item))) {
            confirmHcgHold();
          }
          setError(intentRefusalGuidance(error));
        }
      } else if (mounted.current) {
        setError(REQUEST_INTENT_RECOVERY_NOTICE);
      }
    }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }
  const contactValue = (name: string, fallback: string) => String(contactDraft?.get(name) ?? fallback);
  const addressFields = (prefix: "shipping" | "billing", label: string) => {
    const address = prefix === "shipping" ? contact?.shippingAddress ?? admissionContact?.postalAddress : contact?.billingAddress;
    return <fieldset className="xenios-order-grid">
    <legend>{label}</legend>
    {([["Line1", "line1", "Street address"], ["Line2", "line2", "Apartment or suite (optional)"], ["City", "city", "City"],
      ["Region", "region", "State or region"], ["PostalCode", "postalCode", "Postal code"], ["CountryCode", "countryCode", "Country code"]] as const).map(([suffix, key, text]) =>
      <label key={suffix}>{text}<input name={prefix + suffix} required={suffix !== "Line2"}
        maxLength={suffix === "CountryCode" ? 2 : 200} defaultValue={contactValue(prefix + suffix, address?.[key] ?? (suffix === "CountryCode" ? "US" : ""))}
        autoComplete={prefix + " " + ({ Line1: "address-line1", Line2: "address-line2", City: "address-level2",
          Region: "address-level1", PostalCode: "postal-code", CountryCode: "country" } as Record<string, string>)[suffix]} /></label>)}
    </fieldset>;
  };

  // Wait for the next page to mount: the existing fetch clears the old cards,
  // which can temporarily shorten the document and clamp an earlier scroll.
  // Both page controls are disabled while the next page loads. Depending on the
  // browser, the pressed one either drops keyboard focus to the document or
  // keeps it while disabled; both count as lost. Once the page has mounted,
  // return focus only if it is still lost: to the pressed control, to the other
  // control when the pressed one now marks the first or last page, or, on a
  // phone where the catalog start was just scrolled into view, to that heading.
  // Any other control the customer moved to while the page loaded keeps its focus.
  useEffect(() => {
    if (!catalog) return;
    const pressed = pendingPageFocus.current;
    pendingPageFocus.current = null;
    const scrolled = pendingCatalogScroll.current
      && compactGuestCatalog && Boolean(window.matchMedia?.("(max-width: 700px)")?.matches);
    pendingCatalogScroll.current = false;
    if (scrolled) catalogStartRef.current?.scrollIntoView?.({ block: "start", behavior: "auto" });
    if (!pressed) return;
    const active = document.activeElement;
    const onPager = active !== null && (active === previousPageButton.current || active === nextPageButton.current);
    // On a phone the pager has just scrolled out of view, so focus left on it is lost too.
    const pagerFocusLost = onPager && (scrolled || (active as HTMLButtonElement).disabled);
    if (active && active !== document.body && !pagerFocusLost) return;
    if (scrolled) { catalogStartRef.current?.focus({ preventScroll: true }); return; }
    const [own, other] = pressed === "next"
      ? [nextPageButton.current, previousPageButton.current] : [previousPageButton.current, nextPageButton.current];
    (own && !own.disabled ? own : other && !other.disabled ? other : catalogStartRef.current)?.focus();
  }, [catalog, compactGuestCatalog]);

  // Inside a page that already has its own h1, the form's top heading sits one level below it.
  const Heading = embedded ? "h2" : "h1";
  const catalogPages = catalog ? Math.max(1, Math.ceil(catalog.total / catalog.pageSize)) : null;
  const catalogPagination = <nav className="xenios-order-pagination" aria-label="Catalog pages">
    <button type="button" ref={previousPageButton} disabled={page <= 1 || !catalog} onClick={() => {
      pendingCatalogScroll.current = compactGuestCatalog && Boolean(window.matchMedia?.("(max-width: 700px)")?.matches);
      pendingPageFocus.current = "previous";
      setPage((value) => value - 1);
    }}>Previous</button>
    <span aria-live="polite" aria-atomic="true">{catalogPages ? "Page " + page + " of " + catalogPages : "Page " + page}</span>
    <button type="button" ref={nextPageButton} disabled={!catalog || page * catalog.pageSize >= catalog.total} onClick={() => {
      pendingCatalogScroll.current = compactGuestCatalog && Boolean(window.matchMedia?.("(max-width: 700px)")?.matches);
      pendingPageFocus.current = "next";
      setPage((value) => value + 1);
    }}>Next</button>
  </nav>;
  const hasFrozenAttempt = frozen.current !== null;
  // The one condition that mounts the request dock; the skip control below uses it too,
  // so it never appears without a dock to move to.
  const showRequestBar = !compactGuestCatalog || step !== "products" || hasFrozenAttempt || selections.length > 0;
  // The dock is portaled to the end of the document, after every catalog row.
  // Move focus to its first usable control; leave focus alone if there is none.
  const focusRequestActions = () => {
    const dock = document.querySelector<HTMLElement>(".xenios-request-dock");
    const target = dock && Array.from(dock.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea"))
      .find(node => !(node as HTMLButtonElement).disabled && node.tabIndex >= 0 && !node.closest("[hidden], [inert]"));
    target?.focus();
  };
  if (receipt) return <ReceiptView receipt={receipt} headingRef={setReceiptHeading} headingLevel={embedded ? 2 : 1}
    reopened={receipt === reopened} recovered={restored !== null} workflowRead={api.workflow}
    onStartAnother={() => { if (storage) forgetConfirmedReceipt(storage); onStartAnother(); }} />;

  if (restored) return <section className="xenios-order-page"><Heading ref={heading} tabIndex={-1}>Check your earlier request</Heading>
    <p>Only the attempt marker was retained. Product selections and contact information were not saved in this browser.</p>
    <p>{REQUEST_INTENT_RECOVERY_NOTICE}</p>{error && <p role="alert">{error}</p>}
    <button className="xenios-order-button" disabled={busy} onClick={() => void recover()}>Check saved request</button>
    <a href="/research/support">Contact support before a replacement</a>
    <CatalogBrowseOption policyAccepted={continuationEnabled} admissionRequired={browseAdmissionRequired} />
    <EarlyAccessContactLinks compact /></section>;

  // Keep the form mounted during reacceptance so in-memory selections and an
  // uncertain retry are not replaced. Confirmed receipts and recovery render above.
  if (!catalogAdmitted) return <section className="xenios-order-page" data-testid="request-catalog-policy-gate">
    <Heading ref={heading} tabIndex={-1}>Access the catalog</Heading>
    <p>Review and accept the current Early Access Product Policy to see products and request a quote.</p>
    <p>Accepting it is not consent to treatment, not a prescription and not an approval.</p>
    {error && <p role="alert">{error}</p>}
    {catalogPolicyRefused && onAgreementStandingRequired && <button type="button"
      className="xenios-order-button" onClick={() => {
        // Ask the server again as well: if the policy is in fact accepted, the catalog
        // returns without a reload; if not, the refusal puts this step back.
        setCatalogPolicyRefused(false);
        onAgreementStandingRequired();
      }}>Recheck policy status</button>}
    {!embedded && <a href="/earlyaccess">Review the Early Access policy</a>}
    {frozen.current && <p>Keep this tab. Reload to recover your existing attempt before starting another.</p>}
  </section>;

  const currentPath = typeof window === "undefined" ? "/" : normalizeResearchPath(window.location.pathname);
  const showEarlyAccessGuide = embedded && storage !== null && config !== null && !catalogFailed
    && (currentPath === EARLY_ACCESS_ENTRY_PATH || currentPath === "/research/early-access/order-request");

  const removeSelection = (key: string) => {
    if (compactGuestCatalog && step === "products" && selected.size === 1 && selected.has(key)) {
      pendingLastRemovalFocus.current = true;
      setSelectionAnnouncement("Item removed. No products selected.");
    }
    setSelected((prior) => { const next = new Map(prior); next.delete(key); return next; });
  };

  // The optional guide may only change the view, exactly as the family control and the topical view do.
  const applyGuideView = (category: EarlyAccessCatalogCategory | null) => {
    clearPendingCatalogNavigation();
    const query: { family?: string; presentation?: "topicals" } = category ? catalogQueryForCategory(category) : {};
    setFamily(query.family ?? ""); setPresentation(query.presentation ?? ""); setPage(1);
    catalogStartRef.current?.focus();
  };

  return <section className={(embedded ? "xenios-order-page xenios-order-page--embedded" : "xenios-order-page")
    + (compactGuestCatalog ? " xenios-order-page--guest-catalog" : "")}>
    <EarlyAccessCatalogNavigation count={selections.length} onViewCart={step === "products" ? () => {
      setMobileSummaryOpen(true);
      requestAnimationFrame(() => document.getElementById(requestSummaryId)?.focus());
    } : undefined} />
    <header className="xenios-order-hero"><Heading ref={setCatalogHeading} tabIndex={-1}
      id={showEarlyAccessGuide ? "early-access-catalog" : undefined} className="xenios-order-catalog-start">
      {onCatalogPresentationChange && step === "products" ? "Browse the catalog" : "Build your request"}</Heading>
      <p>{REQUEST_INTENT_NOTICE}</p>
      {(!compactGuestCatalog || step !== "products") && <p>Clinical and nonclinical selections can be reviewed in one request. Do not enter medical history, upload documents or send payment here.</p>}</header>
    {!continuationEnabled && <p role="status">Complete the existing access and agreement requirements before continuing. No request has been submitted.</p>}
    {!embedded && <p><a href="/research/early-access">Review access and agreement requirements</a></p>}
    {!storage && <p role="alert">This browser cannot preserve a safe retry marker. Submission is unavailable. Contact support.</p>}
    {error && <p className="xenios-order-error" role="alert">{error}</p>}
    {requirementsNeedRefresh && !frozen.current && <section className="xenios-order-panel" aria-label="Refresh request requirements">
      <p role="status">{busy ? "Refreshing current requirements..." : "Refresh the current requirements to continue with your existing selections and contact details."}</p>
      <button type="button" className="xenios-order-button" disabled={busy} onClick={() => void refreshRequirements()}>Refresh requirements</button>
    </section>}
    {step === "products" && <>
      {/* Hidden until it has keyboard focus, like the site's skip link. */}
      {showRequestBar && <button type="button" data-testid="skip-to-request-actions"
        className="sr-only focus:not-sr-only focus:inline-flex focus:items-center focus:justify-self-start focus:min-h-11 focus:px-3 focus:rounded-md focus:bg-paper focus:text-ink focus:underline"
        onClick={focusRequestActions}>Skip to request actions</button>}
      {compactGuestCatalog && <p role="status" aria-atomic="true" className="sr-only">
        {selected.size === 0 ? selectionAnnouncement : ""}
      </p>}
      {entryIntent && <section aria-label="Selection from your link" className="xenios-order-panel">
        <h2>Selection from your link</h2>
        <p>{!hintChecked ? "Checking the exact product and quantity..." : !hintItem
          ? "The current catalog did not confirm one requestable match. Review the catalog below; no item was added."
          : hintItem.productName + (hintItem.intentExclusion === "specification_review" ? " | " + DETAILS_UNDER_REVIEW : "")
            + " | Requested quantity: " + entryIntent.quantity}</p>
        {hintItem?.selectableForReview &&
          <button type="button" disabled={selected.has(catalogItemKey(hintItem)) || selected.size >= 200}
            onClick={() => addCatalogSelection(hintItem, entryIntent.quantity)}>Add linked selection for review</button>}
        <p>A link never approves a clinical item or places an order.</p>
      </section>}
      {continuationEnabled && config?.optionalIntakeEnabled && <details className="xenios-order-panel" open={referralAvailable || undefined}>
        <summary>Tell us what you need (optional)</summary>
        <p>Your answers go to the review team only if you send this request. You can skip the goal and choose not to include referral information. The team can explain a listing, availability and how requests work. For questions about your own care, ask your healthcare provider.</p>
        <label>What would you like help with?<select value={goal}
          onChange={e => setGoal(e.target.value as RequestGoal | "")}>
          <option value="">Skip this question</option>
          {Object.entries(REQUEST_GOALS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {!referralAvailable && !referralMode && <label>Referral code (optional)<input value={referralCode} maxLength={REFERRAL_FIELD_MAX_LENGTH} autoComplete="off"
          spellCheck={false} onChange={e => enterReferralCode(e.target.value)} /></label>
        }
        {!referralAvailable && !referralMode && referralCodeAccepted && <ReferralCodeCheck code={referralCode} disabled={busy} />}
        {referralEnabled && <fieldset><legend>Referral information for this request</legend>
          {referralAvailable && <label><input type="radio" name="referralChoice" value="use_saved" checked={referralMode === "use_saved"}
            onChange={() => {setReferralMode("use_saved");setReferralFromLink(false);}} />Use the referral information saved with my catalog access</label>}
          <label><input type="radio" name="referralChoice" value="replace" checked={referralMode === "replace"}
            onChange={() => {setReferralMode("replace");setReferralFromLink(false);}} />Enter different referral information</label>
          <label><input type="radio" name="referralChoice" value="omit" checked={referralMode === "omit"}
            onChange={() => {setReferralMode("omit");setReferralName("");setReferralCode("");setReferralLinkNote("");setReferralFromLink(false);}} />Do not include referral information</label>
          {referralMode === "replace" && <><label>Referring person's name (optional)<input value={referralName} maxLength={512}
            autoComplete="off" onChange={e => setReferralName(e.target.value)} /></label>
            <label>Referral code (optional)<input value={referralCode} maxLength={REFERRAL_FIELD_MAX_LENGTH} autoComplete="off"
              onChange={e => enterReferralCode(e.target.value)} /></label>
            {referralCodeAccepted && <ReferralCodeCheck code={referralCode} disabled={busy} />}
            <p>Enter a name or a code. A name is not looked up or matched to an account.</p></>}
        </fieldset>}
        <p>We record the code with your request. It does not change which products you can see or request. Enter the code, or paste a Xenios referral link that ends in the code.</p>
        <p role="status">{referralFromLink ? REFERRAL_LINK_USED : ""}</p>
        {referralCode.trim() && !referralCodeAccepted &&
          <p role="alert">{referralLinkNote ? REFERRAL_LINK_NOTES[referralLinkNote] : "Use 2–24 letters, numbers or hyphens, or clear the code to skip."}</p>}
      </details>}
      <div id={catalogToolsId} tabIndex={-1} className={compactGuestCatalog ? "xenios-order-catalog-toolbar" : undefined}>
        <div className="xenios-order-grid">
          <label>Search catalog<input ref={catalogSearchRef} data-testid="request-catalog-search" value={search} maxLength={REQUEST_INTENT_CATALOG_SEARCH_MAX_LENGTH} onChange={(event) => { clearPendingCatalogNavigation(); setSearch(event.target.value); setPage(1); }} /></label>
          <label>Product family<select value={family} onChange={(event) => { clearPendingCatalogNavigation(); setFamily(event.target.value); setPage(1); }}>
            <option value="">All families</option>{catalog?.families.map((value) => <option key={value} value={value}>{catalogPresentationLabel(value, isMasterOfferingFamily(value) ? MASTER_OFFERING_FAMILY_LABELS[value] : value.replaceAll("_", " "))}</option>)}
          </select></label>
          <label>Sort<select value={sort} onChange={(event) => {
            clearPendingCatalogNavigation(); setRankingNotice(false); setSort(event.target.value as "" | AssistedOrderCatalogSort); setPage(1);
          }}>
            <option value="">Catalog order</option>
            <option value="name_asc">Name A to Z</option>
            <option value="name_desc">Name Z to A</option>
            {catalog?.availableRankSorts?.includes("best_sellers") && <option value="best_sellers">Best sellers (nonclinical)</option>}
            {catalog?.availableRankSorts?.includes("most_requested_research_peptides") && <option value="most_requested_research_peptides">Most requested research peptides</option>}
          </select></label>
        </div>
        {presentation === "topicals" && <div className="xenios-order-notice" data-testid="catalog-topical-view">
          <p>Showing topical products only.</p>
          <button type="button" className="xenios-order-link" onClick={() => {
            clearPendingCatalogNavigation(); setPresentation(""); setPage(1);
          }}>Show all products</button></div>}
        {rankingNotice && <p role="status">This ranking is no longer available for these results. Showing catalog order.</p>}
        {sort === "best_sellers" && <p>Based on completed nonclinical sales in a reviewed 30-day period.</p>}
        {sort === "most_requested_research_peptides" && <p>Based on requests for research peptides in a reviewed 30-day period. Requests are not sales or recommendations.</p>}
      </div>
      {showEarlyAccessGuide && !entryIntent && <details className="xenios-order-optional-guide">
        <summary>Help me browse (optional)</summary>
        <CatalogStartingPointGuide availableFamilies={catalog?.families ?? []}
          onApplyView={applyGuideView} onBrowseAll={() => catalogStartRef.current?.focus()} />
      </details>}
      {catalogFailed ? <section className="xenios-order-panel" aria-label="Catalog unavailable">
        <p role="alert">The current catalog could not be confirmed. Retry to continue with your existing selections.</p>
        <button type="button" className="xenios-order-button" onClick={() => setCatalogRetry((value) => value + 1)}>Retry catalog</button>
        <p>For manual catalog and ordering help, <a href="/research/support">contact support</a>.</p>
      </section> : <p role="status">{catalog ? catalog.total + " visible catalog entries. " + selected.size + " selected." : "Loading catalog..."}</p>}
      {compactGuestCatalog && <button type="button" className="xenios-order-find-tools"
        aria-controls={catalogToolsId} onClick={() => {
          const tools = document.getElementById(catalogToolsId);
          if (!tools) return;
          tools.focus({ preventScroll: true });
          tools.scrollIntoView?.({ block: "start", behavior: "auto" });
        }}>Search &amp; pages</button>}
      {!catalogFailed && catalog && catalog.total === 0 && (search.trim() || family) && (() => {
        // A search or filter that finds nothing says so, and offers ways back. It never adds a result.
        const named = search.trim() ? familyNamedBySearch(search, catalog.families) : null;
        return <section className="xenios-order-notice" aria-label="No matching listings" data-testid="catalog-no-result">
          <p>{search.trim() ? "No listings match “" + search.trim() + "”" + (family ? " in " + catalogFamilyLabel(family) : "") + "."
            : "No listings in " + catalogFamilyLabel(family) + "."}</p>
          {search.trim() && <p>Search looks at product names, other names, strengths and forms.</p>}
          {named && named !== family && <button type="button" className="xenios-order-link" onClick={() => {
            clearPendingCatalogNavigation(); setSearch(""); setFamily(named); setPresentation(""); setPage(1);
          }}>{"Show " + catalogFamilyLabel(named)}</button>}
          {search.trim() && <button type="button" className="xenios-order-link" onClick={() => {
            clearPendingCatalogNavigation(); setSearch(""); setPage(1);
          }}>Clear search</button>}
          {family && !presentation && <button type="button" className="xenios-order-link" onClick={() => {
            clearPendingCatalogNavigation(); setFamily(""); setPage(1);
          }}>Show all families</button>}
          <p>Can&rsquo;t find what you need? <a href="/research/support">Ask the team</a>.</p>
        </section>;
      })()}
      <div className="xenios-order-catalog-layout"><div><div className="xenios-order-cards">{catalog?.items.map((item) => {
        const key = catalogItemKey(item), selection = selected.get(key);
        const sourceVariantId = item.sourceSelection?.variantId;
        const variantIds = sourceVariantId ? [sourceVariantId] : [];
        const packageLabel = reviewedPackage(item.reviewedContent);
        const addLabel = compactGuestCatalog ? EARLY_ACCESS_REQUEST_CTA.add : "Add " + item.productName + " to quote cart";
        const guestCatalog = ownerKey === "early-access-session";
        const reviewedMemberListing = isResearchCartScope(ownerKey) && Boolean(sourceVariantId) &&
          !item.clinicalReviewRequired;
        // Only reviewed artwork is shown. A row without it shows no image, not a form
        // illustration: the form map is not a reviewed source. The guest keeps Details
        // on every row, as before.
        const showMedia = Boolean(item.reviewedMedia) && (guestCatalog || reviewedMemberListing);
        const heldEducation = Boolean(item.reviewMessage && item.reviewedContent);
        const showDetails = guestCatalog || showMedia || (reviewedMemberListing && Boolean(item.reviewedContent)) || heldEducation;
        // A reviewed card summary can already end with the clinical-review sentence.
        // The notice line then adds only what the summary does not say.
        const displaySummary = reviewedBrowseSummary(item.reviewedContent);
        const summaryStatesClinicalReview = Boolean(displaySummary?.trimEnd().endsWith(CLINICAL_REVIEW_SENTENCE));
        const reviewedSummary = item.reviewedContent ? <p className="xenios-order-card-description xenios-order-card-description--reviewed">
          {item.reviewedContent.brand && <strong>{item.reviewedContent.brand} · </strong>}{displaySummary}
        </p> : null;
        const detailsControl = showDetails ? <CatalogDetails item={item} variantIds={variantIds} showMedia={showMedia} />
          : <ListingQuestion variantReference={sourceVariantId} />;
        return <article className="xenios-order-card" key={key}
          data-product-id={item.productId} data-variant-id={item.variantId}>
          <div className={"xenios-order-card-intro" + (showMedia ? "" : " xenios-order-card-intro--no-media")}>
            {showMedia && <div className="xenios-order-card-media">
              <ProductMedia productName={item.productName} variantIds={variantIds} reviewedMedia={item.reviewedMedia} />
            </div>}
            <div className="xenios-order-card-identity">
              <h2>{item.productName}</h2>
              {compactGuestCatalog && showDetails && detailsControl}
              <p>{item.specification || "Form not stated"}</p>
              {!compactGuestCatalog && reviewedSummary}
              {packageLabel && !samePresentation(packageLabel, item.specification) && <p><strong>Package</strong> · {packageLabel}</p>}
            </div>
          </div>
          {compactGuestCatalog && reviewedSummary}
          <div className="xenios-order-card-meta">
            <p>{item.clinicalReviewRequired ? (summaryStatesClinicalReview ? "Not a prescription." : CLINICAL_REVIEW_SENTENCE + " Not a prescription.") : item.researchUseOnly ? "Research Use Only. Nonclinical use only." : "Internal review required."}</p>
            {item.sourceRefusal && <p>Current restriction: {restrictionCopy(item.sourceRefusal)} Adding a request does not remove this restriction.</p>}
            <p>{requestIntentPriceNote(item)}</p>
            {(item.intentExclusion === "specification_review" || heldEducation) && item.selectableForReview && <p>
              <strong>{DETAILS_UNDER_REVIEW}.</strong> {item.reviewMessage ?? item.accessNotice ?? "You can still add it to your quote cart."}</p>}
          </div>
          <div className="xenios-order-card-actions">
          {(!compactGuestCatalog || !showDetails) && detailsControl}
          {!item.selectableForReview ? <>
            <p>{
              item.intentExclusion === "specification_review" ? DETAILS_UNDER_REVIEW
                : item.intentExclusion === "coming_soon" ? "Coming soon" : "Shipping or service entry, not a product request"
            }{item.reviewMessage ? ". " + item.reviewMessage : ""}</p>
            {/* A row that cannot go in the cart is never a dead end: the question,
                with its exact variant reference, is on the card, not only in Details. */}
            {showDetails && <ListingQuestion variantReference={sourceVariantId} />}
          </> : selection
            ? <div className="xenios-order-quantity">
              <button type="button" aria-label={"Decrease requested quantity for " + catalogRowName(item)}
                disabled={clampQuantity(item, selection.quantity - item.quantityIncrement) === selection.quantity}
                onClick={() => setSelected((prior) => {
                  const current = prior.get(key); if (!current) return prior;
                  return new Map(prior).set(key, { item, quantity: clampQuantity(item, current.quantity - item.quantityIncrement) });
                })}>−</button>
              <label><span className="xenios-order-card-quantity-label">Requested quantity for {item.productName}</span>
                <input type="number" aria-label={"Requested quantity for " + catalogRowName(item)}
                  ref={(input) => { if (input) catalogQuantityInputs.current.set(key, input); else catalogQuantityInputs.current.delete(key); }}
                  min={item.minimumQuantity} max={item.maximumQuantity ?? undefined} step={item.quantityIncrement} value={selection.quantity}
                onChange={(event) => setSelected((prior) => new Map(prior).set(key, { item, quantity: clampQuantity(item, Number(event.target.value)) }))} /></label>
              <button type="button" aria-label={"Increase requested quantity for " + catalogRowName(item)}
                disabled={clampQuantity(item, selection.quantity + item.quantityIncrement) === selection.quantity}
                onClick={() => setSelected((prior) => {
                  const current = prior.get(key); if (!current) return prior;
                  return new Map(prior).set(key, { item, quantity: clampQuantity(item, current.quantity + item.quantityIncrement) });
                })}>+</button>
              <button type="button" className="xenios-order-link" aria-label={"Remove " + catalogRowName(item)} onClick={() => removeSelection(key)}>Remove {item.productName}</button></div>
            : <button type="button" className="xenios-order-button" disabled={selected.size >= 200}
                aria-label={compactGuestCatalog
                  ? addLabel + ": " + catalogRowName(item)
                  : [addLabel, rowSpecification(item)].filter(Boolean).join(", ")}
                onClick={(event) => addCatalogSelection(item, item.minimumQuantity, event.currentTarget)}>{addLabel}</button>}
          </div>
        </article>;
      })}</div>
      <div className="xenios-order-bottom-pagination">{catalogPagination}</div>
      <p>Up to 200 exact variants per request. Unavailable and coming-soon entries remain visible with their restrictions.</p>
      </div><aside className="xenios-order-summary" aria-label="Selected request items">
        {compactGuestCatalog && <button type="button" className="xenios-order-summary-toggle"
          aria-expanded={mobileSummaryOpen} aria-controls={requestSummaryId}
          onClick={() => setMobileSummaryOpen((value) => !value)}>
          <span>{EARLY_ACCESS_REQUEST_CTA.summary} ({selections.length})</span>
          <span aria-hidden="true">{mobileSummaryOpen ? "−" : "+"}</span>
        </button>}
        <div id={requestSummaryId} tabIndex={-1} className={"xenios-order-summary-content" + (mobileSummaryOpen ? " is-open" : "")}>
        <h2>Your request</h2>
        <p role="status">{selectedProducts} products | {selections.length} exact variants | {selectedUnits} requested units</p>
        {!selections.length ? <p>No products selected yet. Add an eligible item from the catalog.</p> : <ul>
          {selections.map(({ item, quantity }) => <li key={catalogItemKey(item)}>
            <strong>{item.productName}</strong><span>{rowSpecification(item, item.variantId)}</span>
            <span>Requested quantity: {quantity}</span>
            {item.intentExclusion === "specification_review" && <span>{DETAILS_UNDER_REVIEW}</span>}
            {editingSelection === catalogItemKey(item) ? <>
              <label>Requested quantity for selected {item.productName} {rowSpecification(item, item.variantId)}
                <input type="number" min={item.minimumQuantity} max={item.maximumQuantity ?? undefined}
                  step={item.quantityIncrement} value={quantity} autoFocus
                  onChange={(event) => setSelected((prior) => new Map(prior).set(catalogItemKey(item),
                    { item, quantity: clampQuantity(item, Number(event.target.value)) }))} />
              </label>
              <button type="button" className="xenios-order-link" onClick={() => {
                selectedEditFocus.current = catalogItemKey(item);
                setEditingSelection(null);
              }}>Done editing quantity</button>
            </> : <button type="button" className="xenios-order-link"
              ref={(button) => {
                if (button && selectedEditFocus.current === catalogItemKey(item)) {
                  selectedEditFocus.current = null;
                  button.focus();
                }
              }}
              aria-label={"Edit selected quantity for " + catalogRowName(item, item.variantId)}
              onClick={() => setEditingSelection(catalogItemKey(item))}>Edit quantity</button>}
            <button type="button" className="xenios-order-link" aria-label={"Remove selected " + catalogRowName(item, item.variantId)}
              onClick={() => removeSelection(catalogItemKey(item))}>Remove</button>
          </li>)}
        </ul>}
        <p className="xenios-order-small">A request is not an approved order. Final quantities, prices and availability require review.</p>
        <button className="xenios-order-button" disabled={!selected.size || !config || !storage || !continuationEnabled} onClick={() => { moveToStep("contact"); setError(""); }}>{EARLY_ACCESS_REQUEST_CTA.details}</button>
        </div>
      </aside></div>
    </>}
    {step === "contact" && <form id={contactFormId} onSubmit={captureContact}>
      <h2 ref={contactTarget} tabIndex={-1}>Contact details</h2>
      {admissionContact && <p>Review the details from your catalog access form. You can edit them before sending your request.</p>}
      <div className="xenios-order-grid"><label>Full legal name<input name="name" required autoComplete="name" maxLength={200} defaultValue={contactValue("name", contact?.fullLegalName ?? admissionContact?.fullLegalName ?? "")} /></label>
        <label>Email<input name="email" type="email" required autoComplete="email" maxLength={320} defaultValue={contactValue("email", contact?.email ?? admissionContact?.email ?? "")} /></label>
        <label>Phone<input name="phone" type="tel" required autoComplete="tel" maxLength={50} defaultValue={contactValue("phone", contact?.mobilePhone ?? "")} /></label></div>
      {addressFields("shipping", "Delivery address")}
      <label className="xenios-order-check"><input type="checkbox" checked={billingSame} onChange={(event) => {
        const form = event.currentTarget.form;
        if (event.currentTarget.checked && form) rememberContactDraft(form);
        setBillingSame(event.currentTarget.checked);
      }} />Billing address is the same</label>
      {!billingSame && addressFields("billing", "Billing address")}
      <label className="xenios-order-check"><input name="age" type="checkbox" required defaultChecked={contactDraft ? contactDraft.get("age") === "on" : contact?.ageConfirmed ?? false} />I confirm I am at least 18 years old.</label>
      <div className="xenios-order-actions"><button type="button" onClick={(event) => {
        const form = event.currentTarget.form;
        if (!form) return;
        rememberContactDraft(form); moveToStep("products");
      }}>Back to products</button><button className="xenios-order-button" type="submit">{EARLY_ACCESS_REQUEST_CTA.finalReview}</button></div>
    </form>}
    {step === "review" && <section className="xenios-order-panel"><h2 ref={reviewTarget} tabIndex={-1}>{EARLY_ACCESS_REQUEST_CTA.finalHeading}</h2>
      <p>{hasFrozenAttempt
        ? "If the result is unconfirmed, choose Retry same request to send the original details again."
        : "Check your items and contact details, then choose " + EARLY_ACCESS_REQUEST_CTA.submit + ". The team will review your request before any approval or payment."}</p>
      <p>{contact?.fullLegalName} | {contact?.email}</p>
      {referralEnabled && referralMode && <p>Referral choice: {referralMode === "use_saved" ? "Use the saved catalog-entry answer" : referralMode === "omit" ? "No referral information" : "Replace with the reported name/code below"}.</p>}
      {referralEnabled && referralMode === "replace" && referralName && <p>Customer-reported referring name: {referralName}</p>}
      {(goal || (referralMode !== "omit" && referralCode.trim())) && <p>Optional request information: {goal && REQUEST_GOALS[goal]}
        {goal && referralCode.trim() && " · "}{referralCode.trim() && "Referral code: " + referralCode.trim()}</p>}
      {(goal || referralCode.trim() || referralMode === "use_saved" || referralName) && <button type="button" disabled={busy || hasFrozenAttempt}
        onClick={() => { setGoal(""); setReferralCode(""); setReferralName(""); setReferralMode(referralEnabled?"omit":""); }}>Remove optional answers</button>}
      <ul>{selections.map(({ item, quantity }) => <li key={catalogItemKey(item)}>
        {item.productName} | {rowSpecification(item, item.variantId)} | Requested quantity: {quantity} | {
          item.intentExclusion === "specification_review"
            ? DETAILS_UNDER_REVIEW
            : "Pending " + (item.clinicalReviewRequired ? "clinical" : "internal") + " review"
        }
      </li>)}</ul>
      <fieldset disabled={busy || frozen.current !== null} className="xenios-order-acknowledgments"><legend>Confirm the current requirements</legend>
        {requirements.map((entry) => { const key = agreementRequirementKey(entry); return <label className="xenios-order-check" key={key}>
          <input type="checkbox" checked={acknowledged.has(key)} onChange={(event) => setAcknowledged((prior) => {
            const next = new Set(prior); if (event.target.checked) next.add(key); else next.delete(key); return next;
          })} />{entry.label}</label>; })}</fieldset>
      <p>{REQUEST_INTENT_NOTICE}</p><p>Delivery dates are not guaranteed by this request. The team must confirm any proposed arrival date after review.</p>
      <div className="xenios-order-actions">
        <button disabled={busy || frozen.current !== null} onClick={() => { setAcknowledged(new Set()); moveToStep("products"); }}>Edit selection</button>
        <button className="xenios-order-button" disabled={busy || !continuationEnabled || !requirements.length || requirements.some((entry) => !acknowledged.has(agreementRequirementKey(entry)))}
          onClick={() => void submit()}>{finalRequestActionLabel(hasFrozenAttempt, busy && hasFrozenAttempt)}</button>
      </div><a href="/research/support">Contact support</a>
    </section>}
    {hasFrozenAttempt && !busy && <section className="xenios-order-panel" aria-label="Browse without replacing this request">
      <p>You can browse separately while this request remains unconfirmed. Keep this original review and use Retry same request to check its outcome without starting a replacement.</p>
      <CatalogBrowseOption policyAccepted={catalogAdmitted} admissionRequired={browseAdmissionRequired} returnDestination="review" />
    </section>}
    {showRequestBar && <PersistentRequestBar
      state={{ step, selectedCount: selected.size, continuationEnabled,
        storageReady: Boolean(storage), configReady: Boolean(config), contactReady: Boolean(contact),
        requirementsNeedRefresh, requirementsCount: requirements.length,
        allAcknowledged: requirements.every((entry) => acknowledged.has(agreementRequirementKey(entry))),
        busy, frozen: frozen.current !== null }}
      lines={selections.map(({ item, quantity }) => ({ key: catalogItemKey(item),
        name: item.productName, specification: rowSpecification(item, item.variantId), quantity }))}
      contactFormId={contactFormId}
      focusContactHeading={() => navigation?.complete(stepIntent.current, "contact")}
      onContinue={() => {
        if (!selected.size || !config || !storage || !continuationEnabled || busy || requirementsNeedRefresh) return;
        moveToStep("contact"); setError("");
      }}
      onSubmit={() => void submit()} />}
  </section>;
}
