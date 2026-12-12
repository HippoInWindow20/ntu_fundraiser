import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { FundraiserForm, type FundraiserInput } from "@/components/FundraiserForm";
import { Empty, ErrorState, Loading, PageTitle, SignInRequired } from "@/components/States";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger, underlineTabsList, underlineTabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, del, patch, post } from "@/lib/api";
import { credits, dateTime } from "@/lib/format";
import { useMe } from "@/lib/hooks";
import type { FundraiserDetail, Post } from "@/lib/types";

export function ManageFundraiser() {
  const { id } = useParams();
  const { me, isPending } = useMe();
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: ["fundraiser", id], queryFn: () => api<FundraiserDetail>(`/fundraisers/${id}?poll=1`) });
  const save = useMutation({
    mutationFn: (v: Partial<FundraiserInput> & { status?: "A" | "C" }) => patch(`/fundraisers/${id}`, v),
    onSuccess: () => {
      toast.success("已儲存");
      qc.invalidateQueries({ queryKey: ["fundraiser", id] });
    },
  });

  if (isPending || detail.isPending) return <Loading />;
  if (!me) return <SignInRequired />;
  if (detail.error) return <ErrorState error={detail.error} />;
  const f = detail.data;
  const isAdmin = f.me?.role === "admin" || me.role === "admin";
  if (!f.me?.role && me.role !== "admin") return <ErrorState error={new Error("你不是此募資活動的成員")} />;

  return (
    <div className="mx-auto max-w-4xl">
      <Link to={`/fundraisers/${id}`} className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> 回到募資頁面
      </Link>
      <PageTitle
        actions={
          isAdmin &&
          f.status !== "D" && (
            <Button
              variant="outline"
              onClick={() => {
                if (f.status === "A") return confirm("提前結束募資？結束後將無法再收到贊助。") && save.mutate({ status: "C" });
                if (f.ends_at && new Date(f.ends_at).getTime() <= Date.now()) {
                  return toast.error("截止時間已過，請先在「基本資料」設定新的截止時間再重新開放");
                }
                return confirm("重新開放募資？") && save.mutate({ status: "A" });
              }}
            >
              {f.status === "A" ? "結束募資" : "重新開放"}
            </Button>
          )
        }
      >
        管理：{f.title}
      </PageTitle>
      <Tabs defaultValue={isAdmin ? "info" : "posts"}>
        <TabsList variant="line" className={underlineTabsList}>
          {isAdmin && <TabsTrigger value="info" className={underlineTabsTrigger}>基本資料</TabsTrigger>}
          <TabsTrigger value="posts" className={underlineTabsTrigger}>動態貼文</TabsTrigger>
          <TabsTrigger value="staff" className={underlineTabsTrigger}>團隊成員</TabsTrigger>
          <TabsTrigger value="supporters" className={underlineTabsTrigger}>支持者</TabsTrigger>
        </TabsList>
        {isAdmin && (
          <TabsContent value="info" className="pt-4">
            <FundraiserForm
              key={f.fundraiser_id}
              initial={{
                title: f.title,
                description: f.description,
                createdBy: f.created_by,
                endsAt: f.ends_at,
                images: f.images.map((i) => i.url),
                tags: f.tags,
                milestones: f.milestones.map((m) => ({ name: m.name, description: m.description, goalAmt: m.goal_amt })),
                tiers: f.tiers.map((t) => ({ name: t.name, description: t.description, minAmount: t.min_amount })),
              }}
              submitLabel="儲存變更"
              pending={save.isPending}
              onSubmit={(v) => save.mutate(v)}
            />
          </TabsContent>
        )}
        <TabsContent value="posts" className="pt-4">
          <PostManager fundraiserId={f.fundraiser_id} />
        </TabsContent>
        <TabsContent value="staff" className="pt-4">
          <StaffManager f={f} canEdit={isAdmin} />
        </TabsContent>
        <TabsContent value="supporters" className="pt-4">
          <Supporters fundraiserId={f.fundraiser_id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function PostManager({ fundraiserId }: { fundraiserId: number }) {
  const qc = useQueryClient();
  const queryKey = ["posts", fundraiserId];
  const posts = useQuery({ queryKey, queryFn: () => api<Post[]>(`/fundraisers/${fundraiserId}/posts`) });
  const [editing, setEditing] = useState<Post | "new" | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey });

  const startEdit = (p: Post | "new") => {
    setEditing(p);
    setTitle(p === "new" ? "" : p.title);
    setContent(p === "new" ? "" : p.content);
  };
  const save = useMutation({
    mutationFn: () =>
      editing === "new"
        ? post(`/fundraisers/${fundraiserId}/posts`, { title, content })
        : patch(`/posts/${(editing as Post).post_id}`, { title, content, lastModifiedAt: (editing as Post).last_modified_at }),
    onSuccess: () => {
      toast.success("已發布");
      setEditing(null);
      refresh();
    },
    onError: async (err) => {
      // 409 = someone else edited the post since it was loaded (optimistic concurrency). Load the
      // latest version so the next save is based on it; the draft text stays in the editor.
      if (!(err instanceof ApiError && err.status === 409) || editing === "new" || !editing) return;
      const latest = (
        await qc.fetchQuery({ queryKey, queryFn: () => api<Post[]>(`/fundraisers/${fundraiserId}/posts`), staleTime: 0 })
      ).find(
        (p) => p.post_id === editing.post_id,
      );
      if (!latest) {
        setEditing(null);
        return toast.error("這則動態已被刪除");
      }
      setEditing(latest);
      toast(`對方的版本：「${latest.title}」。你的草稿仍保留，再次發布會以你的內容覆蓋。`);
    },
  });
  const remove = useMutation({ mutationFn: (postId: number) => del(`/posts/${postId}`), onSuccess: refresh });

  return (
    <div className="space-y-4">
      {editing ? (
        <Card>
          <CardHeader>
            <CardTitle>{editing === "new" ? "新增動態" : "編輯動態"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input placeholder="標題" maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />
            <Textarea placeholder="內容" rows={8} maxLength={1000} value={content} onChange={(e) => setContent(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEditing(null)}>
                取消
              </Button>
              <Button disabled={!title.trim() || !content.trim() || save.isPending} onClick={() => save.mutate()}>
                發布
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Button onClick={() => startEdit("new")}>
          <Pencil /> 新增動態
        </Button>
      )}
      {posts.isPending ? (
        <Loading />
      ) : posts.error ? (
        <ErrorState error={posts.error} />
      ) : posts.data.length === 0 ? (
        <Empty>還沒有動態貼文，發布第一則更新讓支持者知道進度吧！</Empty>
      ) : (
        posts.data.map((p) => (
          <div key={p.post_id} className="flex items-start justify-between gap-3 rounded-lg border p-4">
            <div className="min-w-0">
              <Link to={`/posts/${p.post_id}`} className="font-semibold hover:underline">
                {p.title}
              </Link>
              <div className="text-xs text-muted-foreground">
                {p.creator_name} · {dateTime(p.created_at)} · {p.comment_count} 則留言
              </div>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button variant="ghost" size="icon" onClick={() => startEdit(p)}>
                <Pencil />
              </Button>
              <Button variant="ghost" size="icon" onClick={() => confirm("刪除這則動態？") && remove.mutate(p.post_id)}>
                <Trash2 />
              </Button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

function StaffManager({ f, canEdit }: { f: FundraiserDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const { me } = useMe();
  const [identifier, setIdentifier] = useState("");
  const [role, setRole] = useState<"staff" | "admin">("staff");
  const refresh = () => qc.invalidateQueries({ queryKey: ["fundraiser", String(f.fundraiser_id)] });
  const add = useMutation({
    mutationFn: () => post(`/fundraisers/${f.fundraiser_id}/staff`, { identifier, role }),
    onSuccess: () => {
      toast.success("已加入團隊");
      setIdentifier("");
      refresh();
    },
  });
  const remove = useMutation({ mutationFn: (userId: number) => del(`/fundraisers/${f.fundraiser_id}/staff/${userId}`), onSuccess: refresh });
  // A fundraiser always keeps at least one 負責人 (the server enforces it too), so the last one can't be demoted or removed.
  const adminCount = f.staff.filter((s) => s.role === "admin").length;
  const isLastAdmin = (s: FundraiserDetail["staff"][number]) => s.role === "admin" && adminCount <= 1;
  const changeRole = useMutation({
    mutationFn: ({ userId, role }: { userId: number; role: "admin" | "staff" }) =>
      patch(`/fundraisers/${f.fundraiser_id}/staff/${userId}`, { role }),
    onSuccess: () => {
      toast.success("已更新角色");
      refresh();
    },
  });
  return (
    <div className="space-y-4">
      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle>新增成員</CardTitle>
            <CardDescription>負責人可編輯所有內容與成員；協作者可發布動態與查看支持者。</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                add.mutate();
              }}
            >
              <div className="min-w-48 flex-1 space-y-1.5">
                <Label htmlFor="identifier">Email 或學號</Label>
                <Input id="identifier" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
              </div>
              <Select value={role} onValueChange={(v) => setRole(v as "staff" | "admin")}>
                <SelectTrigger className="w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="staff">協作者</SelectItem>
                  <SelectItem value="admin">負責人</SelectItem>
                </SelectContent>
              </Select>
              <Button type="submit" disabled={!identifier.trim() || add.isPending}>
                <UserPlus /> 加入
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>名稱</TableHead>
            <TableHead>學號</TableHead>
            <TableHead>角色</TableHead>
            {canEdit && <TableHead />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {f.staff.map((s) => (
            <TableRow key={s.user_id}>
              <TableCell>{s.display_name}</TableCell>
              <TableCell className="font-mono text-xs">{s.student_id ?? "—"}</TableCell>
              <TableCell>
                {canEdit ? (
                  <Select
                    value={s.role}
                    disabled={changeRole.isPending}
                    onValueChange={(v) => {
                      const role = v as "admin" | "staff";
                      // Demoting yourself takes away your access to this page's admin tools.
                      if (s.user_id === me?.id && role === "staff" && !confirm("將自己改為協作者？之後將無法編輯內容與成員。")) return;
                      changeRole.mutate({ userId: s.user_id, role });
                    }}
                  >
                    <SelectTrigger size="sm" className="w-28" aria-label={`${s.display_name} 的角色`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="staff" disabled={isLastAdmin(s)}>
                        協作者{isLastAdmin(s) && "（需至少一位負責人）"}
                      </SelectItem>
                      <SelectItem value="admin">負責人</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <Badge variant={s.role === "admin" ? "default" : "secondary"}>{s.role === "admin" ? "負責人" : "協作者"}</Badge>
                )}
              </TableCell>
              {canEdit && (
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={isLastAdmin(s) || remove.isPending}
                    title={isLastAdmin(s) ? "募資活動至少需要一位負責人" : undefined}
                    onClick={() => confirm(`將 ${s.display_name} 移出團隊？`) && remove.mutate(s.user_id)}
                  >
                    移除
                  </Button>
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

interface Supporter {
  user_id: number;
  display_name: string;
  student_id: string | null;
  email: string | null;
  total: number;
  times: number;
  last_at: string;
  tier_name: string | null;
}

function Supporters({ fundraiserId }: { fundraiserId: number }) {
  const q = useQuery({ queryKey: ["supporters", fundraiserId], queryFn: () => api<Supporter[]>(`/fundraisers/${fundraiserId}/supporters`) });
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  if (q.data.length === 0) return <Empty>還沒有支持者</Empty>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>支持者</TableHead>
          <TableHead>Email</TableHead>
          <TableHead className="text-right">累計</TableHead>
          <TableHead className="text-right">次數</TableHead>
          <TableHead>等級</TableHead>
          <TableHead>最近贊助</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {q.data.map((s) => (
          <TableRow key={s.user_id}>
            <TableCell>
              {s.display_name} <span className="font-mono text-xs text-muted-foreground">{s.student_id ?? ""}</span>
            </TableCell>
            <TableCell className="text-xs">{s.email ?? "—"}</TableCell>
            <TableCell className="text-right tabular-nums">{credits(s.total)}</TableCell>
            <TableCell className="text-right tabular-nums">{s.times}</TableCell>
            <TableCell>{s.tier_name ? <Badge>{s.tier_name}</Badge> : <span className="text-muted-foreground">—</span>}</TableCell>
            <TableCell className="text-xs text-muted-foreground">{dateTime(s.last_at)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
