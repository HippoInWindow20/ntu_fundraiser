import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ErrorState, Loading } from "@/components/States";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { credits, date, num } from "@/lib/format";
import { useState } from "react";

type Row = Record<string, string | number | null>;

function useAnalysis(name: string, params: Record<string, string>) {
  return useQuery({
    queryKey: ["analytics", name, params],
    queryFn: () => api<Row[]>(`/admin/analytics/${name}?${new URLSearchParams(params)}`),
  });
}

/** Last `days` days as from/to dates (Asia/Taipei), plus the bucket that keeps the chart readable. */
function rangeParams(days: number) {
  const today = new Date(Date.now() + 8 * 3_600_000);
  const to = new Date(today.getTime() + 86_400_000).toISOString().slice(0, 10);
  const from = new Date(today.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  return { from, to, days: String(days), bucket: days > 90 ? "week" : "day" };
}

export function Analytics() {
  const [days, setDays] = useState(90);
  const params = rangeParams(days);
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <span className="text-sm text-muted-foreground">期間</span>
        <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="7">最近 7 天</SelectItem>
            <SelectItem value="30">最近 30 天</SelectItem>
            <SelectItem value="90">最近 90 天</SelectItem>
            <SelectItem value="180">最近 180 天</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <DonationTrend params={params} />
      <div className="grid gap-6 xl:grid-cols-2">
        <TopFundraisers params={params} />
        <Funnel params={params} />
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Searches params={params} />
        <Loyalty />
      </div>
      <CreditUtilization />
      <div className="grid gap-6 xl:grid-cols-2">
        <TierReach />
        <ReportHotspots />
      </div>
    </div>
  );
}

function Section({ title, description, source, children }: { title: string; description: string; source: "SQL" | "MongoDB"; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          {title}
          <Badge variant="outline" className="font-mono text-[10px]">
            {source}
          </Badge>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Result({ q, children }: { q: ReturnType<typeof useAnalysis>; children: (rows: Row[]) => ReactNode }) {
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  if (q.data.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">此期間沒有資料</p>;
  return <>{children(q.data)}</>;
}

/** Simple table: columns are [key, header, align?, format?]. */
function DataTable({ rows, cols }: { rows: Row[]; cols: [string, string, ("right" | "left")?, ((v: Row[string], r: Row) => ReactNode)?][] }) {
  return (
    <div className="max-h-96 overflow-auto">
      <Table>
        <TableHeader>
          <TableRow>
            {cols.map(([k, h, align]) => (
              <TableHead key={k} className={align === "right" ? "text-right" : ""}>
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={i}>
              {cols.map(([k, , align, fmt]) => (
                <TableCell key={k} className={align === "right" ? "text-right tabular-nums" : ""}>
                  {fmt ? fmt(r[k], r) : (r[k] ?? "—")}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const fundraiserLink = (v: Row[string], r: Row) => (
  <Link to={`/fundraisers/${r.fundraiser_id}`} className="hover:underline">
    {v}
  </Link>
);

const trendConfig = { amount: { label: "贊助點數", color: "var(--chart-1)" } } satisfies ChartConfig;

function DonationTrend({ params }: { params: Record<string, string> }) {
  const q = useAnalysis("donations", params);
  const totals = q.data?.reduce<{ amount: number; donations: number }>(
    (t, r) => ({ amount: t.amount + Number(r.amount), donations: t.donations + Number(r.donations) }),
    { amount: 0, donations: 0 },
  );
  return (
    <Section title="贊助點數趨勢" description={`每${params.bucket === "week" ? "週" : "日"}贊助點數（Asia/Taipei）`} source="SQL">
      <Result q={q}>
        {(rows) => (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-8">
              <Stat label="期間贊助點數" value={credits(totals?.amount)} />
              <Stat label="贊助筆數" value={num(totals?.donations)} />
            </div>
            <ChartContainer config={trendConfig} className="h-64 w-full">
              <BarChart data={rows} margin={{ left: 8, right: 8 }}>
                <CartesianGrid vertical={false} strokeOpacity={0.4} />
                <XAxis dataKey="bucket" tickLine={false} axisLine={false} tickFormatter={(v) => String(v).slice(5)} minTickGap={24} />
                <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(v) => num(v)} />
                <ChartTooltip
                  cursor={{ fillOpacity: 0.08 }}
                  content={<ChartTooltipContent labelFormatter={(v) => date(String(v))} formatter={(v) => credits(v as number)} />}
                />
                <Bar dataKey="amount" fill="var(--color-amount)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ChartContainer>
          </div>
        )}
      </Result>
    </Section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function TopFundraisers({ params }: { params: Record<string, string> }) {
  const q = useAnalysis("top-fundraisers", params);
  return (
    <Section title="募得點數排行" description="期間內收到最多點數的募資活動與佔比（RANK 視窗函數）" source="SQL">
      <Result q={q}>
        {(rows) => (
          <DataTable
            rows={rows}
            cols={[
              ["rank", "#"],
              ["title", "募資活動", "left", fundraiserLink],
              ["amount", "點數", "right", (v) => num(v)],
              ["donors", "支持者", "right"],
              ["share_pct", "佔比", "right", (v) => `${v}%`],
            ]}
          />
        )}
      </Result>
    </Section>
  );
}

function Funnel({ params }: { params: Record<string, string> }) {
  const q = useAnalysis("funnel", { days: params.days! });
  return (
    <Section title="瀏覽 → 贊助轉換" description="MongoDB 瀏覽紀錄（不重複訪客）對照 Postgres 贊助者數" source="MongoDB">
      <Result q={q}>
        {(rows) => (
          <DataTable
            rows={rows}
            cols={[
              ["title", "募資活動", "left", fundraiserLink],
              ["views", "瀏覽", "right", (v) => num(v)],
              ["unique_viewers", "訪客", "right", (v) => num(v)],
              ["from_search", "來自搜尋", "right", (v) => num(v)],
              ["donors", "贊助者", "right", (v) => num(v)],
              ["conversion_pct", "轉換率", "right", (v) => `${v}%`],
            ]}
          />
        )}
      </Result>
    </Section>
  );
}

function Searches({ params }: { params: Record<string, string> }) {
  const q = useAnalysis("searches", { days: params.days! });
  return (
    <Section title="熱門搜尋與無結果搜尋" description="使用者在找什麼、哪些搜尋找不到東西（點擊 = 從搜尋結果進入活動頁）" source="MongoDB">
      <Result q={q}>
        {(rows) => (
          <DataTable
            rows={rows}
            cols={[
              ["q", "關鍵字"],
              ["searches", "次數", "right", (v) => num(v)],
              ["avg_results", "平均結果數", "right"],
              ["zero_results", "無結果", "right", (v) => (Number(v) > 0 ? <span className="font-medium text-destructive">{num(v)}</span> : "0")],
              ["clicks", "點擊", "right", (v) => num(v)],
            ]}
          />
        )}
      </Result>
    </Section>
  );
}

const loyaltyConfig = { users: { label: "使用者數", color: "var(--chart-1)" } } satisfies ChartConfig;

function Loyalty() {
  const q = useAnalysis("loyalty", {});
  return (
    <Section title="支持者黏著度" description="每位支持者贊助過幾個不同的募資活動" source="SQL">
      <Result q={q}>
        {(rows) => (
          <div className="space-y-3">
            <ChartContainer config={loyaltyConfig} className="h-56 w-full">
              <BarChart data={rows} margin={{ left: 8, right: 8 }}>
                <CartesianGrid vertical={false} strokeOpacity={0.4} />
                <XAxis dataKey="fundraisers_supported" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={(v) => num(v)} />
                <ChartTooltip
                  cursor={{ fillOpacity: 0.08 }}
                  content={<ChartTooltipContent labelFormatter={(v) => `支持 ${v} 個活動`} formatter={(v) => `${num(v as number)} 人`} />}
                />
                <Bar dataKey="users" fill="var(--color-users)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ChartContainer>
            <DataTable
              rows={rows}
              cols={[
                ["fundraisers_supported", "支持活動數"],
                ["users", "人數", "right", (v) => num(v)],
                ["avg_donations", "平均贊助次數", "right"],
                ["repeat_donors", "重複贊助者", "right", (v) => num(v)],
              ]}
            />
          </div>
        )}
      </Result>
    </Section>
  );
}

function CreditUtilization() {
  const q = useAnalysis("credit-utilization", {});
  return (
    <Section title="各入學年度點數使用率" description="學期發放與自行儲值的點數中，實際用於贊助的比例" source="SQL">
      <Result q={q}>
        {(rows) => (
          <DataTable
            rows={rows}
            cols={[
              ["cohort", "入學年度"],
              ["students", "學生數", "right", (v) => num(v)],
              ["donors", "曾贊助", "right", (v) => num(v)],
              ["granted", "發放點數", "right", (v) => num(v)],
              ["purchased", "儲值點數", "right", (v) => num(v)],
              ["donated", "已贊助", "right", (v) => num(v)],
              ["unspent", "未使用", "right", (v) => num(v)],
              [
                "utilization_pct",
                "使用率",
                "right",
                (v) => (
                  <span className="inline-flex items-center gap-2">
                    <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                      <span className="block h-full rounded-full bg-chart-1" style={{ width: `${Math.min(100, Number(v ?? 0))}%` }} />
                    </span>
                    {v ?? 0}%
                  </span>
                ),
              ],
            ]}
          />
        )}
      </Result>
    </Section>
  );
}

function TierReach() {
  const q = useAnalysis("tiers", {});
  return (
    <Section title="支持者等級達成人數" description="募得最多的 10 個活動中，各等級的支持者人數" source="SQL">
      <Result q={q}>
        {(rows) => (
          <DataTable
            rows={rows}
            cols={[
              ["title", "募資活動", "left", fundraiserLink],
              ["tier_name", "等級"],
              ["min_amount", "門檻", "right", (v) => num(v)],
              ["supporters", "人數", "right", (v) => num(v)],
            ]}
          />
        )}
      </Result>
    </Section>
  );
}

function ReportHotspots() {
  const q = useAnalysis("report-hotspots", {});
  return (
    <Section title="檢舉熱點" description="待審檢舉最多、且近 7 天仍持續收到贊助的活動優先處理" source="SQL">
      <Result q={q}>
        {(rows) => (
          <DataTable
            rows={rows}
            cols={[
              ["title", "募資活動", "left", fundraiserLink],
              ["pending_reports", "待審", "right"],
              ["total_reports", "總檢舉", "right"],
              ["raised_7d", "近 7 天募得", "right", (v) => num(v)],
              ["oldest_pending", "最早檢舉", "left", (v) => date(v as string)],
            ]}
          />
        )}
      </Result>
    </Section>
  );
}
