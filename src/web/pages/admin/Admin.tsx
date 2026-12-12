import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Empty, ErrorState, Loading, PageTitle, SignInRequired } from "@/components/States";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger, underlineTabsList, underlineTabsTrigger } from "@/components/ui/tabs";
import { api, ApiError, post } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { credits, dateTime } from "@/lib/format";
import { useMe } from "@/lib/hooks";
import { Analytics } from "./Analytics";
import { AdminLog } from "./AdminLog";
import { ADMIN_SECTIONS, adminSection } from "./sections";

export function Admin() {
  const { me, isPending } = useMe();
  // The section lives in ?tab= so the site header, which lists the sections on wider screens, can switch it.
  const [params, setParams] = useSearchParams();
  const tab = adminSection(params.get("tab"));
  if (isPending) return <Loading />;
  if (!me) return <SignInRequired />;
  if (me.role !== "admin") return <ErrorState error={new Error("需要管理員權限")} />;
  return (
    <div>
      <PageTitle>管理後台</PageTitle>
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v })}>
        {/* Phones only: from sm up the header shows these sections instead. */}
        <TabsList variant="line" className={`${underlineTabsList} sm:hidden`}>
          {ADMIN_SECTIONS.map((s) => (
            <TabsTrigger key={s.value} value={s.value} className={underlineTabsTrigger}>
              {s.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="reports" className="pt-4">
          <Reports />
        </TabsContent>
        <TabsContent value="users" className="pt-4">
          <Users />
        </TabsContent>
        <TabsContent value="grants" className="pt-4">
          <Grants />
        </TabsContent>
        <TabsContent value="analytics" className="pt-4">
          <Analytics />
        </TabsContent>
        <TabsContent value="logs" className="pt-4">
          <AdminLog />
        </TabsContent>
      </Tabs>
    </div>
  );
}

interface ReportRow {
  report_id: number;
  title: string;
  content: string | null;
  submitted_at: string;
  status: "A" | "R";
  fundraiser_id: number;
  fundraiser_title: string;
  fundraiser_status: "A" | "C" | "D";
  reporter_name: string;
  reporter_student_id: string | null;
}

function Reports() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<"A" | "R" | "all">("A");
  const reports = useQuery({ queryKey: ["admin-reports", status], queryFn: () => api<ReportRow[]>(`/admin/reports?status=${status}`) });
  const resolve = useMutation({
    mutationFn: ({ id, action }: { id: number; action: "dismiss" | "remove" }) => post(`/admin/reports/${id}/resolve`, { action }),
    onSuccess: (_, { action }) => {
      toast.success(action === "remove" ? "已下架募資活動" : "已駁回檢舉");
      qc.invalidateQueries({ queryKey: ["admin-reports"] });
    },
  });
  return (
    <div className="space-y-4">
      <Tabs value={status} onValueChange={(v) => setStatus(v as typeof status)}>
        <TabsList variant="line" className={underlineTabsList}>
          <TabsTrigger value="A" className={underlineTabsTrigger}>待審核</TabsTrigger>
          <TabsTrigger value="R" className={underlineTabsTrigger}>已處理</TabsTrigger>
          <TabsTrigger value="all" className={underlineTabsTrigger}>全部</TabsTrigger>
        </TabsList>
      </Tabs>
      {reports.isPending ? (
        <Loading />
      ) : reports.error ? (
        <ErrorState error={reports.error} />
      ) : reports.data.length === 0 ? (
        <Empty>沒有檢舉</Empty>
      ) : (
        <div className="space-y-3">
          {reports.data.map((r) => (
            <Card key={r.report_id} className="gap-3">
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                  {r.title}
                  {r.status === "R" && <Badge variant="secondary">已處理</Badge>}
                  {r.fundraiser_status === "D" && <Badge variant="destructive">已下架</Badge>}
                </CardTitle>
                <CardDescription>
                  針對 <Link to={`/fundraisers/${r.fundraiser_id}`} className="underline">{r.fundraiser_title}</Link> · 由 {r.reporter_name}
                  {r.reporter_student_id && `（${r.reporter_student_id}）`}於 {dateTime(r.submitted_at)} 提出
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {r.content && <p className="whitespace-pre-wrap text-sm">{r.content}</p>}
                {r.status === "A" && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: r.report_id, action: "dismiss" })}>
                      駁回
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={resolve.isPending}
                      onClick={() => confirm("下架此募資活動？同活動的其他檢舉會一併結案。") && resolve.mutate({ id: r.report_id, action: "remove" })}
                    >
                      下架募資活動
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

interface UserRow {
  id: number;
  student_id: string | null;
  display_name: string;
  email: string;
  role: "user" | "admin";
  status: "A" | "D";
  banned: boolean;
  ban_reason: string | null;
  account_balance: number;
}

function Users() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const users = useQuery({
    queryKey: ["admin-users", query],
    queryFn: () => api<{ items: UserRow[]; total: number }>(`/admin/users?${new URLSearchParams({ q: query })}`),
  });
  // Ban / unban through better-auth's admin plugin (it also revokes the user's sessions).
  const toggleBan = useMutation({
    mutationFn: async (u: UserRow) => {
      const { error } = u.banned
        ? await authClient.admin.unbanUser({ userId: String(u.id) })
        : await authClient.admin.banUser({ userId: String(u.id), banReason: prompt("停權原因") ?? undefined });
      if (error) throw new ApiError(error.status, error.message ?? "操作失敗");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-users"] }),
  });
  return (
    <div className="space-y-4">
      <form
        className="flex max-w-md gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <Input placeholder="學號、Email 或名稱" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit">搜尋</Button>
      </form>
      {users.isPending ? (
        <Loading />
      ) : users.error ? (
        <ErrorState error={users.error} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">共 {users.data.total} 位使用者（顯示前 50 位）</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>學號</TableHead>
                <TableHead>名稱</TableHead>
                <TableHead>Email</TableHead>
                <TableHead className="text-right">餘額</TableHead>
                <TableHead>狀態</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.data.items.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="font-mono text-xs">{u.student_id ?? "—"}</TableCell>
                  <TableCell>
                    {u.display_name} {u.role === "admin" && <Badge variant="outline">管理員</Badge>}
                  </TableCell>
                  <TableCell className="text-xs">{u.email}</TableCell>
                  <TableCell className="text-right tabular-nums">{credits(u.account_balance)}</TableCell>
                  <TableCell>
                    {u.status === "D" ? (
                      <Badge variant="secondary">已刪除</Badge>
                    ) : u.banned ? (
                      <Badge variant="destructive" title={u.ban_reason ?? ""}>
                        停權
                      </Badge>
                    ) : (
                      <Badge variant="outline">正常</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {u.status === "A" && u.role !== "admin" && (
                      <Button size="sm" variant="ghost" disabled={toggleBan.isPending} onClick={() => toggleBan.mutate(u)}>
                        {u.banned ? "解除停權" : "停權"}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </div>
  );
}

function Grants() {
  const qc = useQueryClient();
  const [amount, setAmount] = useState(1000);
  const grant = useMutation({
    mutationFn: (force: boolean) => post<{ students: number; amount: number }>("/admin/grants", { amount, force }),
    onSuccess: (r) => {
      toast.success(`已發放 ${credits(r.amount)} 給 ${r.students} 位同學`);
      qc.invalidateQueries();
    },
    onError: (err, force) => {
      if (err instanceof ApiError && err.status === 409 && !force && confirm(`${err.message}\n\n仍要強制發放嗎？`)) grant.mutate(true);
    },
  });
  return (
    <Card className="max-w-lg">
      <CardHeader>
        <CardTitle>學期點數發放</CardTitle>
        <CardDescription>為所有已驗證臺大信箱、未停權的學生帳號加值，並在儲值紀錄中留下「學期發放」紀錄。整批在單一交易中完成。</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="grant">每人點數</Label>
          <Input id="grant" type="number" min={1} value={amount} onChange={(e) => setAmount(Math.floor(Number(e.target.value)))} />
        </div>
        <Button disabled={amount <= 0 || grant.isPending} onClick={() => confirm(`確定發放每人 ${amount} 點？`) && grant.mutate(false)}>
          發放
        </Button>
      </CardContent>
    </Card>
  );
}
