import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Empty, ErrorState, Loading } from "@/components/States";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { credits, dateTime } from "@/lib/format";

interface LogRow {
  log_id: number;
  action: string;
  target_type: string;
  target_id: number | null;
  detail: Record<string, unknown>;
  created_at: string;
  admin_name: string;
  fundraiser_id: number | null;
  fundraiser_title: string | null;
  target_user_name: string | null;
}

const ACTION_LABEL: Record<string, string> = {
  "report.dismiss": "駁回檢舉",
  "report.remove": "檢舉成立並下架",
  "fundraiser.status": "變更募資狀態",
  "fundraiser.update": "編輯募資活動",
  grant: "發放學期點數",
  "user.ban": "停權使用者",
  "user.unban": "解除停權",
  "staff.add": "新增團隊成員",
  "staff.role": "變更成員角色",
  "staff.remove": "移除團隊成員",
  "post.create": "發布動態",
  "post.update": "編輯動態",
  "post.delete": "刪除動態",
  "comment.delete": "刪除留言",
};

const FUNDRAISER_STATUS: Record<string, string> = { A: "進行中", C: "已結束", D: "已下架" };
const STAFF_ROLE: Record<string, string> = { admin: "負責人", staff: "協作者" };
const FIELD_LABEL: Record<string, string> = {
  title: "標題",
  description: "介紹",
  createdBy: "發起團隊",
  endsAt: "截止時間",
  images: "圖片",
  milestones: "里程碑",
  tiers: "支持者等級",
  tags: "標籤",
};

const TYPES = [
  ["all", "全部"],
  ["report", "檢舉"],
  ["fundraiser", "募資活動"],
  ["user", "使用者"],
  ["grant", "點數發放"],
  ["content", "動態與留言"],
] as const;

export function AdminLog() {
  const [type, setType] = useState("all");
  const [page, setPage] = useState(1);
  const logs = useQuery({
    queryKey: ["admin-logs", type, page],
    queryFn: () =>
      api<{ items: LogRow[]; total: number; pageSize: number }>(`/admin/logs?${new URLSearchParams({ type, page: String(page) })}`),
    placeholderData: keepPreviousData,
  });
  const pages = logs.data ? Math.max(1, Math.ceil(logs.data.total / logs.data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select
          value={type}
          onValueChange={(v) => {
            setType(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-40" aria-label="篩選操作類型">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TYPES.map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {logs.data && <p className="text-sm text-muted-foreground">共 {logs.data.total} 筆</p>}
      </div>

      {logs.isPending ? (
        <Loading />
      ) : logs.error ? (
        <ErrorState error={logs.error} />
      ) : logs.data.items.length === 0 ? (
        <Empty>還沒有操作紀錄</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>時間</TableHead>
              <TableHead>管理員</TableHead>
              <TableHead>操作</TableHead>
              <TableHead>對象</TableHead>
              <TableHead>內容</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {logs.data.items.map((l) => (
              <TableRow key={l.log_id} className="align-top">
                <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">{dateTime(l.created_at)}</TableCell>
                <TableCell className="whitespace-nowrap">{l.admin_name}</TableCell>
                <TableCell>
                  <Badge variant={l.action.endsWith("remove") || l.action.endsWith("delete") || l.action === "user.ban" ? "destructive" : "secondary"}>
                    {ACTION_LABEL[l.action] ?? l.action}
                  </Badge>
                </TableCell>
                <TableCell className="min-w-48 whitespace-normal break-words">
                  <Target l={l} />
                </TableCell>
                <TableCell className="min-w-56 whitespace-normal break-words">{describe(l)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            上一頁
          </Button>
          <span className="text-sm text-muted-foreground tabular-nums">
            {page} / {pages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            下一頁
          </Button>
        </div>
      )}
    </div>
  );
}

/** What the operation was done to, linked where there is a page for it. */
function Target({ l }: { l: LogRow }): ReactNode {
  const fundraiser = l.fundraiser_id && (
    <Link to={`/fundraisers/${l.fundraiser_id}`} className="underline-offset-4 hover:underline">
      {l.fundraiser_title ?? `#${l.fundraiser_id}`}
    </Link>
  );
  switch (l.target_type) {
    case "user":
      return `${l.target_user_name ?? "使用者"} (#${l.target_id})`;
    case "grant":
      return "所有符合資格的學生";
    case "report":
      return <>檢舉 #{l.target_id}{fundraiser && <>：{fundraiser}</>}</>;
    case "post":
      return (
        <>
          <Link to={`/posts/${l.target_id}`} className="underline-offset-4 hover:underline">
            動態 #{l.target_id}
          </Link>
          {fundraiser && <>（{fundraiser}）</>}
        </>
      );
    case "comment_fundraiser":
    case "comment_post":
      return <>留言 #{l.target_id}{fundraiser && <>（{fundraiser}）</>}</>;
    default:
      return fundraiser || `#${l.target_id}`;
  }
}

/** One readable line from the entry's detail JSON. */
function describe(l: LogRow): string {
  const d = l.detail;
  const status = (s: unknown) => FUNDRAISER_STATUS[String(s)] ?? String(s);
  const role = (r: unknown) => STAFF_ROLE[String(r)] ?? String(r);
  switch (l.action) {
    case "report.remove": {
      const others = (d.also_resolved_reports as number[] | undefined)?.filter((id) => id !== l.target_id) ?? [];
      const change = d.fundraiser_status as { from?: string } | undefined;
      return `募資狀態 ${status(change?.from)} → ${status("D")}${others.length ? `，一併結案檢舉 #${others.join("、#")}` : ""}`;
    }
    case "fundraiser.status":
    case "fundraiser.update": {
      const parts = [];
      if (d.to) parts.push(`狀態 ${status(d.from)} → ${status(d.to)}`);
      const fields = ((d.fields as string[] | undefined) ?? []).map((f) => FIELD_LABEL[f] ?? f);
      if (fields.length) parts.push(`修改：${fields.join("、")}`);
      return parts.join("；") || "—";
    }
    case "grant":
      return `每人 ${credits(Number(d.amount))}，共 ${Number(d.students)} 位學生${d.force ? "（強制發放）" : ""}`;
    case "user.ban":
      return d.reason ? `原因：${String(d.reason)}` : "未填寫原因";
    case "staff.add":
      return `使用者 #${d.user_id}，角色：${role(d.role)}`;
    case "staff.role":
      return `使用者 #${d.user_id}：${role(d.from)} → ${role(d.to)}`;
    case "staff.remove":
      return `使用者 #${d.user_id}（${role(d.role)}）`;
    case "post.create":
    case "post.update":
      return d.title ? `標題：${String(d.title)}` : "—";
    case "comment.delete":
      return `留言者：使用者 #${d.author_id}`;
    default:
      return "—";
  }
}
