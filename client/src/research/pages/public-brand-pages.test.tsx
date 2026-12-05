// @vitest-environment jsdom

import { act } from "react";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import AboutResearch from "./AboutResearch";
import AccessHub from "./AccessHub";
import Faq from "./Faq";
import Gateway from "./Gateway";
import gatewayHero from "./assets/editorial-hero-warm-silver.jpg";
import HowItWorks from "./HowItWorks";
import PoliciesIndex from "./PoliciesIndex";
import { PublicEditorialFooter, PublicEditorialNav } from "./PublicEditorialNav";
import ResearchContact from "./ResearchContact";
import Support from "./Support";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const INITIAL_HEAD_HTML = document.head.innerHTML;
const INITIAL_TITLE = document.title;
let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  document.head.innerHTML = INITIAL_HEAD_HTML;
  document.title = INITIAL_TITLE;
  window.history.replaceState({}, "", "/");
});

async function renderPage(component: React.ReactNode): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(component);
  });
  return host;
}

function hrefs(view: ParentNode): string[] {
  return Array.from(view.querySelectorAll<HTMLAnchorElement>("a[href]"), (anchor) =>
    anchor.getAttribute("href") ?? "",
  );
}

describe("public editorial page system", () => {
  const pages = [
    ["About", <AboutResearch />],
    ["How it works", <HowItWorks />],
    ["Access Hub", <AccessHub />],
    ["FAQ", <Faq />],
    ["Policies", <PoliciesIndex />],
    ["Contact", <ResearchContact />],
    ["Support", <Support />],
  ] as const;

  for (const [name, page] of pages) {
    it(`${name} has one page heading and a keyboard-reachable action`, async () => {
      const view = await renderPage(page);
      expect(view.querySelectorAll("h1")).toHaveLength(1);
      const actions = Array.from(view.querySelectorAll<HTMLElement>("a[href], button"));
      expect(actions.length).toBeGreaterThan(0);
      for (const action of actions) {
        expect(action.getAttribute("tabindex")).not.toBe("-1");
        if (action instanceof HTMLButtonElement) expect(action.disabled).toBe(false);
      }
    });
  }

  it("exports one responsive public nav and footer for Lead-owned MinimalChrome", async () => {
    const view = await renderPage(
      <>
        <PublicEditorialNav current="/research/about" />
        <PublicEditorialFooter />
      </>,
    );
    expect(view.querySelector('nav[aria-label="Research information"]')).not.toBeNull();
    expect(view.querySelector('nav[aria-label="Research information mobile"]')).not.toBeNull();
    expect(view.querySelector('nav[aria-label="Research public footer"]')).not.toBeNull();
    expect(view.querySelector("details.public-editorial-menu summary")?.textContent).toContain("Explore Xenios");
    expect(view.querySelector('a[href="/research/about"]')?.getAttribute("aria-current")).toBe("page");
    for (const label of ["Research information", "Research information mobile", "Research public footer"]) {
      const nav = view.querySelector(`nav[aria-label="${label}"]`)!;
      const links = hrefs(nav);
      expect(links.filter((href) => href === "/earlyaccess")).toHaveLength(1);
      expect(links).not.toContain("/research/access-hub");
      expect(links).toContain("/research/sign-in");
      expect(links).toContain("/research/support");
    }
    const footerHrefs = hrefs(view.querySelector("footer")!);
    expect(footerHrefs).toContain("mailto:team@xeniostechnology.com");
    expect(footerHrefs).toContain("https://calendly.com/team-xeniostechnology/30min");
    expect(footerHrefs.some((href) => href.startsWith("tel:"))).toBe(false);
    const footerLinks = Array.from(view.querySelectorAll(".public-editorial-footer-link"));
    expect(footerLinks.length).toBeGreaterThanOrEqual(10);
  });

  it("keeps the Access Hub public and fail-closed instead of linking to unprovisioned workspaces", async () => {
    const view = await renderPage(<AccessHub />);
    const links = hrefs(view);
    const start = view.querySelector('section[aria-labelledby="access-start"]')!;
    expect(hrefs(start)).toEqual(["/earlyaccess", "/research/sign-in", "/care/how-it-works", "/research/support"]);
    expect(links).not.toContain("/care/schedule");
    expect(links).not.toContain("/research/order");
    expect(links).not.toContain("/research/early-access");
    expect(links).toContain("/research/organizations");
    expect(links).toContain("/research/partners");
    expect(links).toContain("/research/affiliates");
    expect(links).not.toContain("/research/partners/apply");
    expect(links).toContain("/research/supplier-access");
    expect(links).toContain("/research/support");
    expect(view.textContent).toContain("No public supplier workspace is promised");
    expect(view.textContent).toContain("must fail closed");
    expect(view.textContent).toContain("Browse Early Access");
    expect(view.textContent).toContain("does not establish");
    expect(view.textContent).toContain("clinical availability, a provider relationship");
    expect(view.textContent).not.toContain("Xenios Care is available nationwide");
    expect(view.textContent).not.toContain("Begin clinical intake");
    expect(view.textContent).not.toContain("Invited early-access users");
    expect(view.querySelectorAll("article")).toHaveLength(3);
  });

  it("opens FAQ panels with explicit button and region relationships", async () => {
    const view = await renderPage(<Faq />);
    const buttons = Array.from(view.querySelectorAll<HTMLButtonElement>('[data-testid^="button-faq-"]'));
    // The November 18 Early Access brief expands the same accessible accordion
    // to thirty operational answers across fifteen categories.
    expect(buttons).toHaveLength(30);
    expect(buttons[0].getAttribute("aria-expanded")).toBe("true");
    expect(view.querySelector(`#${buttons[0].getAttribute("aria-controls")}`)).not.toBeNull();

    await act(async () => {
      buttons[1].click();
    });

    expect(buttons[0].getAttribute("aria-expanded")).toBe("false");
    expect(buttons[1].getAttribute("aria-expanded")).toBe("true");
    const panel = view.querySelector(`#${buttons[1].getAttribute("aria-controls")}`);
    expect(panel?.getAttribute("role")).toBe("region");
    expect(panel?.getAttribute("aria-labelledby")).toBe(buttons[1].id);
  });

  it.each([
    ["FAQ", <Faq />, "section.container-x.section-y.rule-top", ["/earlyaccess", "/care/how-it-works", "/research/support"]],
    ["How it works", <HowItWorks />, 'section[aria-labelledby="how-next"]', ["/earlyaccess", "/care/how-it-works"]],
    ["About", <AboutResearch />, 'section[aria-labelledby="about-next"]', ["/earlyaccess", "/care/how-it-works"]],
  ] as const)("routes %s discovery directly while preserving the clinical boundary", async (_name, page, selector, expectedLinks) => {
    const view = await renderPage(page);
    const next = view.querySelector(selector)!;
    expect(next).not.toBeNull();
    expect(hrefs(next)).toEqual(expectedLinks);
    expect(next.querySelector('a[href="/earlyaccess"]')?.textContent).toBe("Browse Early Access");
    expect(next.querySelector('a[href="/care/how-it-works"]')?.textContent).toBe("How Care works");
    expect(view.textContent).not.toContain("Begin clinical intake");
    expect(view.textContent).not.toContain("Xenios Care is available nationwide");
  });

  it("keeps Care information and partnership support beside direct Research discovery", async () => {
    const view = await renderPage(<HowItWorks />);
    const pathways = view.querySelector('section[aria-labelledby="pathway-choices"]')!;
    expect(hrefs(pathways)).toEqual(["/care/how-it-works", "/earlyaccess", "/research/support"]);
    expect(pathways.textContent).toContain("No request, product interest, or payment guarantees treatment or a prescription.");
    expect(pathways.querySelector('a[href="/earlyaccess"]')?.textContent).toBe("Browse Early Access");
  });

  it("makes policy status discoverable without presenting draft or unconfirmed documents as approved", async () => {
    const view = await renderPage(<PoliciesIndex />);
    expect(view.textContent).toContain("Operational draft");
    expect(view.textContent).toContain("Publication status unconfirmed");
    expect(view.textContent).not.toContain("Approved policy");
    expect(view.querySelector("form")).toBeNull();
    const links = hrefs(view);
    expect(links).toContain("/research/policies/early-access-product-policy");
    expect(links).toContain("/research/policies/research-use");
    expect(links).toContain("/research/policies/shipping");
    expect(links).toContain("/research/policies/returns");
    expect(links).toContain("/research/privacy");
    expect(links).toContain("/research/terms");
    expect(links).toContain("/research/policies/accessibility");
  });

  it("keeps Contact read-only, routes clinical questions away, and makes no SLA promise", async () => {
    const view = await renderPage(<ResearchContact />);
    expect(view.querySelector("form")).toBeNull();
    expect(hrefs(view)).toContain("mailto:team@xeniostechnology.com");
    expect(hrefs(view)).toContain("/care");
    const options = view.querySelector('section[aria-label="Research contact options"]')!;
    expect(hrefs(options)).toEqual(["mailto:team@xeniostechnology.com", "/research/support", "/earlyaccess"]);
    expect(options.querySelector('a[href="/earlyaccess"]')?.textContent).toBe("Browse Early Access");
    expect(options.textContent).toContain("does not guarantee availability, treatment, or a prescription");
    expect(view.textContent).toContain("No response-time promise");
    expect(view.textContent).toContain("Do not email passwords");
  });

  it("uses shared rules for 44px targets, narrow reflow, and forced colors", () => {
    const css = readFileSync(resolve(TEST_DIR, "public-editorial.css"), "utf8");
    expect(css).toContain("min-width: 44px");
    expect(css).toContain("min-height: 44px");
    expect(css).toContain("white-space: normal");
    expect(css).toContain("minmax(min(100%, 280px), 1fr)");
    expect(css).toContain("@media (max-width: 900px)");
    expect(css).toContain("@media (max-width: 260px)");
    expect(css).toContain("@media (forced-colors: active)");
    expect(css).toContain("max-height: min(70vh, calc(100dvh - 120px))");
  });
});

describe("editorial homepage reconciliation", () => {
  it("keeps the premium hero while routing every public entry through reviewed doors", async () => {
    const view = await renderPage(<Gateway />);
    expect(view.querySelectorAll("main")).toHaveLength(1);
    expect(view.querySelectorAll("h1")).toHaveLength(1);
    expect(view.querySelector("#research-main")?.getAttribute("tabindex")).toBe("-1");
    expect(view.textContent).toContain("Provider-guided peptide care.Evidence-led Research access.");
    expect(view.textContent).toContain("Browse Early Access");
    expect(view.textContent).not.toContain("Care access requests are open.");

    const hero = view.querySelector<HTMLImageElement>('.rg-hero-image');
    expect(hero?.getAttribute("src")).toBe(gatewayHero);
    expect(hero?.getAttribute("alt")).toBe("");
    expect(hero?.getAttribute("aria-hidden")).toBe("true");

    const links = hrefs(view);
    for (const required of [
      "/earlyaccess",
      "/research/organizations",
      "/research/partners",
      "/research/affiliates",
      "/research/how-it-works",
      "/research/quality",
      "/research/about",
      "/research/faq",
      "/research/policies",
      "/research/contact",
      "/research/support",
      "/research/privacy",
      "/research/terms",
      "/care",
    ]) {
      expect(links).toContain(required);
    }
    expect(links.some((href) => /\/research\/(catalog|products|member\/products)/i.test(href))).toBe(false);
    for (const retiredEntry of ["/care/schedule", "/research/access-hub", "/research/order", "/research/early-access"]) {
      expect(links).not.toContain(retiredEntry);
    }
    for (const selector of [
      ".rg-header-nav-desktop a.rg-header-apply",
      ".rg-mobile-menu nav a:first-child",
      '[data-testid="link-gateway-access-hub"]',
      ".rg-categories a.rg-category-cta",
      ".rg-pathways a.rg-inline-link",
      '[data-testid="link-gateway-apply"]',
      ".rg-mobile-access",
    ]) {
      expect(view.querySelector(selector)?.getAttribute("href"), selector).toBe("/earlyaccess");
    }
    const footerHrefs = hrefs(view.querySelector("footer")!);
    expect(footerHrefs).toEqual(expect.arrayContaining([
      "/earlyaccess",
      "/research/sign-in",
      "/research/support",
      "mailto:team@xeniostechnology.com",
      "https://calendly.com/team-xeniostechnology/30min",
    ]));
    expect(footerHrefs.some((href) => href.startsWith("tel:"))).toBe(false);
  });

  it("pins the verified warm-silver asset and its intrinsic dimensions", () => {
    const assetPath = resolve(TEST_DIR, "../../../public/research/editorial-hero-warm-silver.jpg");
    const bytes = readFileSync(assetPath);
    const moduleBytes = readFileSync(resolve(TEST_DIR, "assets/editorial-hero-warm-silver.jpg"));
    expect(moduleBytes.equals(bytes)).toBe(true);
    expect(statSync(assetPath).size).toBe(133_404);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      "23ef8826a45f67652525a593cacc15f6af05168346ae6bf64db1abc523d99679",
    );
  });

  it("retains the inherited accessibility motifs and closes the footer-width defect", () => {
    const css = readFileSync(resolve(TEST_DIR, "gateway-editorial.css"), "utf8");
    expect(css).toContain(".rg-skip-link");
    expect(css).toContain(".rg-header::before");
    expect(css).toContain("rgba(18,17,15,.84)");
    expect(css).toMatch(/\.rg-header-nav a\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);
    expect(css).toContain(".rg-current .rg-section-label { color: #3c3832; }");
    expect(css).toMatch(/\.rg-footer nav a\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);
    expect(css).toContain("@media (max-width: 260px)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (forced-colors: active)");
    expect(css).toContain("max-height: min(70vh, calc(100dvh - 120px))");
  });

  it("does not revive stale editorial claims or protected catalog routes", () => {
    const files = ["Gateway.tsx", "AboutResearch.tsx", "HowItWorks.tsx", "Faq.tsx"];
    const source = files.map((file) => readFileSync(resolve(TEST_DIR, file), "utf8")).join("\n");
    expect(source).not.toContain("/research/member/products");
    expect(source).not.toContain("/research/catalog");
    expect(source).not.toContain("Some workflows are live");
    expect(source).not.toContain("Current identity");
    expect(source).not.toContain("member catalog is the current record");
    expect(source).not.toContain("Status — Current at time of review");
    expect(source).not.toContain("A single verified Xenios identity");
    expect(source).not.toContain("people already approved");
  });
});
