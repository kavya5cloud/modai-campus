/** What the business said about itself, and what modAI suggests for each kind. Keys match backend/app/services/business.py. */
export type BusinessFields = { name: string; kind: string; kind_other: string; size: string; about: string; customers: string; words: string };
export type Business = BusinessFields & { workspace_id: string; status: "new" | "started" | "skipped" | "done"; empty: boolean; logo: string | null };

export const SIZES = [["1", "Just me"], ["2-10", "2 to 10"], ["11-50", "11 to 50"], ["51+", "More than 50"]] as const;

type Kind = { label: string; about: string; customers: string; files: string[]; ask: string[] };

const GENERAL = ["What changed this week, and what needs a decision?", "Where do our documents disagree with each other?"];

export const KINDS: Record<string, Kind> = {
  agency: { label: "Agency or studio", about: "We design brands and websites for small companies.", customers: "Founders and marketing managers.", files: ["Rate card", "Client briefs", "Proposals and contracts"], ask: ["What do we charge for a project like the last one?", "What did we promise each client, and by when?"] },
  services: { label: "Professional services", about: "We do bookkeeping and tax returns for small firms.", customers: "Owners of local businesses.", files: ["Engagement letters", "Price list", "Checklists you follow"], ask: ["What is included in our standard engagement?", "Which client deadlines are coming up?"] },
  software: { label: "Software or technology", about: "We build scheduling software for clinics.", customers: "Clinic managers.", files: ["Product specs", "Support answers", "Security and privacy policy"], ask: ["What did we decide about the next release?", "How do we answer questions about security?"] },
  shop: { label: "Shop or online store", about: "We sell handmade furniture online and in one shop.", customers: "People furnishing a first home.", files: ["Returns and delivery policy", "Product list with prices", "Supplier agreements"], ask: ["What is our returns policy?", "Which supplier has the longest delivery time?"] },
  food: { label: "Restaurant or café", about: "We run a neighbourhood café with a small kitchen.", customers: "Office workers at lunch, families at weekends.", files: ["Menu with allergens", "Opening and closing checklist", "Supplier price lists"], ask: ["Which dishes contain nuts?", "What has to be done before we close?"] },
  making: { label: "Manufacturing", about: "We make packaging for food companies.", customers: "Food brands and co-packers.", files: ["Machine manuals", "Quality procedures", "Customer specifications"], ask: ["How do we change over the main machine?", "What tolerances did our largest customer ask for?"] },
  building: { label: "Construction or property", about: "We renovate homes and small offices.", customers: "Homeowners and landlords.", files: ["Quotes and contracts", "Safety procedures", "Site notes"], ask: ["What did we include in the last quote?", "Which safety checks apply on site?"] },
  health: { label: "Health or care", about: "We run a physiotherapy clinic with four therapists.", customers: "Patients recovering from injuries.", files: ["Clinic policies", "Patient information leaflets (no patient records)", "Staff handbook"], ask: ["What is our cancellation policy?", "What do we tell patients before a first visit?"] },
  education: { label: "Education or training", about: "We teach coding to adults in evening classes.", customers: "People changing career.", files: ["Course outlines", "Student handbook", "Fee schedule"], ask: ["What does each course cover?", "How do refunds work if someone drops out?"] },
  nonprofit: { label: "Non-profit", about: "We run a food bank with volunteers.", customers: "Families in our district, and the donors who support us.", files: ["Grant agreements", "Volunteer handbook", "Annual report"], ask: ["What did we promise our funders to report?", "How do new volunteers get started?"] },
  other: { label: "Something else", about: "We …", customers: "", files: ["Prices", "Policies", "Contracts or proposals"], ask: ["What do our documents say we charge?", "What do new people need to know first?"] },
};

export const kindName = (b: BusinessFields) => (b.kind === "other" ? b.kind_other || "Business" : KINDS[b.kind]?.label ?? "");

/** Questions worth asking first, for this kind of business. */
export const suggestions = (b?: BusinessFields | null) => [
  ...(KINDS[b?.kind ?? ""]?.ask ?? []),
  ...GENERAL,
  "Who owes us money, and what did we agree with them?",
  "Create an invoice for Acme Corp: 10 hours of design at $50 an hour, due in 15 days",
].slice(0, 5);

export const EMPTY: BusinessFields = { name: "", kind: "", kind_other: "", size: "", about: "", customers: "", words: "" };
export const fields = (b: BusinessFields): BusinessFields => ({ name: b.name, kind: b.kind, kind_other: b.kind_other, size: b.size, about: b.about, customers: b.customers, words: b.words });
