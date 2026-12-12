// Admin back-office sections. Kept apart from Admin.tsx so the site header can list them
// without pulling the lazily loaded admin page (and its charts) into the main bundle.
export const ADMIN_SECTIONS = [
  { value: "reports", label: "檢舉審核" },
  { value: "users", label: "使用者" },
  { value: "grants", label: "點數發放" },
  { value: "analytics", label: "數據分析" },
  { value: "logs", label: "操作紀錄" },
] as const;

export type AdminSection = (typeof ADMIN_SECTIONS)[number]["value"];

/** The section named by ?tab=, falling back to the first one. */
export const adminSection = (tab: string | null): AdminSection =>
  ADMIN_SECTIONS.find((s) => s.value === tab)?.value ?? "reports";
