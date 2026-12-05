export const EARLY_ACCESS_BOOKING = {
  id: "booking",
  label: "Book the team",
  href: "https://calendly.com/team-xeniostechnology/30min",
  group: "Explore",
} as const;

const TEAM_EMAIL_HREF = "mailto:team@xeniostechnology.com";

/** Approved public destinations. Never includes a customer reference or session data. */
export const EARLY_ACCESS_CONTACTS = Object.freeze([
  { id: "website", label: "Xenios website", href: "https://xeniostechnology.com", group: "Explore" },
  { id: "early-access", label: "Early Access", href: "https://xeniostechnology.com/earlyaccess", group: "Explore" },
  EARLY_ACCESS_BOOKING,
  { id: "team", label: "Email the Xenios team", href: TEAM_EMAIL_HREF, group: "People" },
  { id: "support", label: "Contact support", href: "/research/support", group: "People" },
  { id: "instagram", label: "Xenios on Instagram", href: "https://www.instagram.com/officialxenios/", group: "Follow" },
  { id: "x", label: "Xenios on X", href: "https://x.com/xenioshealth", group: "Follow" },
  { id: "linkedin", label: "Xenios on LinkedIn", href: "https://www.linkedin.com/company/officialxenios", group: "Follow" },
  { id: "facebook", label: "Xenios on Facebook", href: "https://www.facebook.com/people/Xenios/61590788618749/", group: "Follow" },
] as const);

/** Interests start a conversation, never a product recommendation or eligibility decision. */
export const EARLY_ACCESS_INTERESTS = Object.freeze([
  "Weight management", "Sleep", "Recovery", "Muscle and strength", "Skin and hair", "Energy",
] as const);

export function earlyAccessInterestHref(interest: typeof EARLY_ACCESS_INTERESTS[number]): string {
  return `${TEAM_EMAIL_HREF}?subject=${encodeURIComponent(`Early Access conversation: ${interest}`)}`;
}
