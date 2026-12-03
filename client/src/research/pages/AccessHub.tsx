import { Link } from "wouter";
import SeoHead from "@/components/SeoHead";
import { ResearchPublicShell } from "../ui/shells";
import { PublicBoundaryNote } from "./PublicEditorialNav";

const ACCESS_OPTIONS = [
  {
    id: "organization",
    eyebrow: "Clinics, practices, gyms, marketplaces, and businesses",
    title: "Organization buyer",
    body: "Begin an organization or professional-buyer conversation for Care or Research context, documentation needs, account review, and human follow-up.",
    availability: "Organization workspaces require review and may not yet be provisioned.",
    primary: { label: "Explore organization access", href: "/research/organizations" },
    secondary: { label: "Compare partnership paths", href: "/research/partners" },
  },
  {
    id: "partner",
    eyebrow: "Affiliates and referral partners",
    title: "Partner program",
    body: "Review Care + Research relationship types, compliance boundaries, application and onboarding expectations, and the resources available only after approval.",
    availability: "No approval, commission, payout, or commercial term is implied publicly.",
    primary: { label: "Compare partnership paths", href: "/research/partners" },
    secondary: { label: "Review affiliate access", href: "/research/affiliates" },
  },
  {
    id: "supplier",
    eyebrow: "Suppliers, labs, and fulfillment partners",
    title: "Supplier access",
    body: "Supplier, laboratory, and fulfillment relationships begin with human review. Any future workspace must remain limited to assigned work and the minimum required operational information.",
    availability: "No public supplier workspace is promised. Access requires a provisioned, authorized relationship.",
    primary: { label: "Review supplier access", href: "/research/supplier-access" },
    secondary: { label: "How access works", href: "/research/how-it-works" },
  },
] as const;

function Action({ href, label, primary = false }: { href: string; label: string; primary?: boolean }) {
  const className = `${primary ? "btn btn-primary" : "btn btn-secondary"} public-editorial-action`;
  return <Link className={className} href={href}>{label}</Link>;
}

export default function AccessHub() {
  return (
    <>
      <SeoHead
        title="Xenios Care + Research access"
        description="Browse and request products through Xenios Early Access. Find account, Care, organization, partner, supplier, and support resources."
        path="/research/access-hub"
      />
      <ResearchPublicShell
        eyebrow="Care + Research access"
        title="Start with Xenios Early Access."
        lead="Use Early Access to browse products, submit a request, or explore Xenios Care and Research."
      >
        <section className="card bg-paper-2 mt-6" aria-labelledby="access-start">
          <h2 id="access-start" className="body-l font-700">Browse and request products</h2>
          <p className="body-s text-ink-2 mt-3 max-w-[68ch]">
            Review the required acknowledgment and contact steps before browsing. A public request does not establish
            clinical availability, a provider relationship, a treatment decision, payment, or fulfillment.
          </p>
          <div className="mt-5 public-editorial-actions">
            <Action primary href="/earlyaccess" label="Browse Early Access" />
            <Action href="/research/sign-in" label="Member sign in" />
            <Action href="/care/how-it-works" label="How Care works" />
            <Action href="/research/support" label="Get support" />
          </div>
        </section>

        <div className="grid gap-4 mt-6 public-editorial-grid">
          {ACCESS_OPTIONS.map((option) => (
            <article className="card" key={option.id}>
              <p className="mono-label text-ink-mute">{option.eyebrow}</p>
              <h2 className="body-l font-700 mt-2">{option.title}</h2>
              <p className="body-s text-ink-2 mt-3">{option.body}</p>
              <p className="body-s text-ink-mute mt-3">{option.availability}</p>
              <div className="mt-5 public-editorial-actions">
                <Action primary href={option.primary.href} label={option.primary.label} />
                <Action href={option.secondary.href} label={option.secondary.label} />
              </div>
            </article>
          ))}
        </div>

        <section className="card mt-6" aria-labelledby="one-account">
          <p className="mono-label text-ink-mute">Identity and privacy</p>
          <h2 id="one-account" className="body-l font-700 mt-2">Each workspace requires its own server authority.</h2>
          <p className="body-s text-ink-2 mt-3 max-w-[72ch]">
            The browser never chooses its own role. Any signed-in surface and data scope must come from the canonical
            server-side authority applicable to that workspace. Membership or access to one workspace does not imply
            organization, partner, supplier, provider, or administrative authority. An absent or unprovisioned authority must fail closed.
          </p>
        </section>

        <div className="mt-6">
          <PublicBoundaryNote />
        </div>
      </ResearchPublicShell>
    </>
  );
}
