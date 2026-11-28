const nf = new Intl.NumberFormat("zh-TW");
export const credits = (n: number | string | null | undefined) => `${nf.format(Number(n ?? 0))} 點`;
export const num = (n: number | string | null | undefined) => nf.format(Number(n ?? 0));

const dtf = new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Taipei" });
const df = new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeZone: "Asia/Taipei" });
export const dateTime = (d: string | Date | null | undefined) => (d ? dtf.format(new Date(d)) : "—");
export const date = (d: string | Date | null | undefined) => (d ? df.format(new Date(d)) : "—");

/** "還剩 3 天" / "已結束" */
export function remaining(endsAt: string | null) {
  if (!endsAt) return "無截止日期";
  const ms = new Date(endsAt).getTime() - Date.now();
  if (ms <= 0) return "已結束";
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return `還剩 ${days} 天`;
  return `還剩 ${Math.max(1, Math.floor(ms / 3_600_000))} 小時`;
}

export const isEnded = (f: { status: string; ends_at: string | null }) =>
  f.status !== "A" || (f.ends_at !== null && new Date(f.ends_at).getTime() <= Date.now());
