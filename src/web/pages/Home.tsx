import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search, Tag } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { FundraiserCard } from "@/components/FundraiserCard";
import { Empty, ErrorState, Loading } from "@/components/States";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, underlineTabsList, underlineTabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import type { FundraiserSummary } from "@/lib/types";
import { splitTags } from "../../shared/validation";

interface ListResponse {
  items: FundraiserSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export function Home() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const tags = splitTags(params.get("tags") ?? "").join(",");
  const status = params.get("status") ?? "active";
  const sort = params.get("sort") ?? "new";
  const page = Number(params.get("page") ?? 1);
  const [draft, setDraft] = useState(q);
  useEffect(() => setDraft(q), [q]);
  const [tagDraft, setTagDraft] = useState(tags.replaceAll(",", ", "));
  useEffect(() => setTagDraft(tags.replaceAll(",", ", ")), [tags]);
  const searching = !!(q || tags);

  const update = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) (v ? p.set(k, v) : p.delete(k));
    if (!("page" in next)) p.delete("page");
    setParams(p);
  };

  const list = useQuery({
    queryKey: ["fundraisers", { q, tags, status, sort, page }],
    queryFn: () => api<ListResponse>(`/fundraisers?${new URLSearchParams({ q, tags, status, sort, page: String(page) })}`),
    placeholderData: keepPreviousData,
  });
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  return (
    <div className="space-y-6">
      {!searching && page === 1 && (
        <section className="rounded-2xl bg-gradient-to-br from-primary/15 via-accent to-background px-6 py-10">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">每個臺大人的夢想，都值得被支持</h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            學校每學期發給每位同學 1000 點，用點數支持你覺得值得的計畫：社團活動、創業點子、或是一場說走就走的追夢旅程。
          </p>
        </section>
      )}

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          update({ q: draft.trim() || null, tags: splitTags(tagDraft).join(",") || null });
        }}
      >
        <div className="relative flex-1">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="搜尋募資活動或團隊名稱" className="pl-9" />
        </div>
        <div className="flex gap-2">
          <div className="relative flex-1 sm:w-64 sm:flex-none">
            <Tag className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              placeholder="標籤，以逗號分隔"
              aria-label="依標籤篩選（以逗號分隔，需符合全部標籤）"
              className="pl-9"
            />
          </div>
          <Button type="submit">搜尋</Button>
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={status} onValueChange={(v) => update({ status: v })} className="min-w-0 flex-1">
          <TabsList variant="line" className={underlineTabsList}>
            {[
              ["active", "進行中"],
              ["ended", "已結束"],
              ["all", "全部"],
            ].map(([value, label]) => (
              <TabsTrigger key={value} value={value} className={underlineTabsTrigger}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Select value={sort} onValueChange={(v) => update({ sort: v })}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="new">最新發起</SelectItem>
            <SelectItem value="popular">近期熱門</SelectItem>
            <SelectItem value="raised">募得最多</SelectItem>
            <SelectItem value="ending">即將結束</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {searching && list.data && (
        <p className="text-sm text-muted-foreground">
          {q && `「${q}」`}
          {tags && `${q ? "，" : ""}標籤 ${tags.split(",").map((t) => `#${t}`).join(" ")}`}
          {" "}共 {list.data.total} 筆結果
        </p>
      )}

      {list.isPending ? (
        <Loading />
      ) : list.error ? (
        <ErrorState error={list.error} />
      ) : list.data.items.length === 0 ? (
        <Empty>沒有符合的募資活動</Empty>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.data.items.map((f) => (
            <FundraiserCard
              key={f.fundraiser_id}
              f={f}
              linkSearch={searching ? `?${new URLSearchParams({ src: "search", q })}` : "?src=home"}
            />
          ))}
        </div>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
            上一頁
          </Button>
          <span className="text-sm text-muted-foreground tabular-nums">
            {page} / {pages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })}>
            下一頁
          </Button>
        </div>
      )}
    </div>
  );
}
