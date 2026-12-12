import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CheckCircle2, Flag, Gift, Mail, Settings, Trophy, Users } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { CommentThread } from "@/components/CommentThread";
import { ErrorState, Loading } from "@/components/States";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger, underlineTabsList, underlineTabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, post } from "@/lib/api";
import { credits, date, dateTime, isEnded, num, remaining } from "@/lib/format";
import { useMe } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import type { Comment, FundraiserDetail, Post } from "@/lib/types";

const LIVE_MS = 5_000;

export function FundraiserPage() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const { me } = useMe();
  const firstLoad = useRef(true);

  const detail = useQuery({
    queryKey: ["fundraiser", id],
    queryFn: () => {
      // Only the first load is a "view"; later polls just refresh the live totals.
      const p = new URLSearchParams();
      if (firstLoad.current) {
        firstLoad.current = false;
        for (const k of ["src", "q"]) if (search.get(k)) p.set(k, search.get(k)!);
      } else {
        p.set("poll", "1");
      }
      return api<FundraiserDetail>(`/fundraisers/${id}?${p}`);
    },
    refetchInterval: LIVE_MS,
  });

  if (detail.isPending) return <Loading />;
  if (detail.error) return <ErrorState error={detail.error} />;
  const f = detail.data;
  const ended = isEnded(f);
  const nextMilestone = f.milestones.find((m) => m.status === "F");
  const goal = nextMilestone?.goal_amt ?? f.milestones.at(-1)?.goal_amt;
  const pct = goal ? Math.min(100, Math.round((100 * f.amount_raised) / goal)) : 100;
  const isStaff = !!f.me?.role || me?.role === "admin";
  const isSupporter = (f.me?.totalDonated ?? 0) > 0;

  return (
    <div className="space-y-6">
      {f.status === "D" && (
        <Alert variant="destructive">
          <AlertDescription>此募資活動已被管理員下架，只有管理員看得到。</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <Gallery images={f.images.map((i) => i.url)} title={f.title} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold">{f.title}</h1>
              {ended && <Badge variant="secondary">已結束</Badge>}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              由 <span className="font-medium text-foreground">{f.created_by}</span> 於 {date(f.created_at)} 發起
            </p>
            {f.tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {f.tags.map((t) => (
                  <Link
                    key={t}
                    to={`/?${new URLSearchParams({ tags: t })}`}
                    className="rounded-full bg-accent px-2.5 py-0.5 text-sm text-accent-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
                  >
                    #{t}
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="h-fit space-y-4 lg:sticky lg:top-20">
          <Card>
            <CardContent className="space-y-4">
              <div>
                <div className="text-3xl font-bold tabular-nums text-primary">{credits(f.amount_raised)}</div>
                {goal && (
                  <p className="text-sm text-muted-foreground">
                    {nextMilestone ? `下一個里程碑「${nextMilestone.name}」：${credits(goal)}` : "所有里程碑都已達成！"}
                  </p>
                )}
              </div>
              <Progress value={pct} className="h-2.5" />
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="flex items-center gap-1.5">
                  <Users className="size-4 text-muted-foreground" />
                  {num(f.supporter_count)} 位支持者
                </div>
                <div className="flex items-center gap-1.5">
                  <CalendarClock className="size-4 text-muted-foreground" />
                  {remaining(f.ends_at)}
                </div>
              </div>
              {f.me && f.me.totalDonated > 0 && (
                <div className="rounded-md bg-accent px-3 py-2 text-sm">
                  你已支持 {credits(f.me.totalDonated)}
                  {f.me.tier && (
                    <>
                      ，達成 <Badge className="ml-1">{f.me.tier.name}</Badge>
                    </>
                  )}
                </div>
              )}
              {me ? (
                <DonateDialog fundraiser={f} balance={me.account_balance} disabled={ended} />
              ) : (
                <Button asChild className="w-full" size="lg">
                  <Link to="/sign-in">登入後支持</Link>
                </Button>
              )}
              {isStaff && (
                <Button asChild variant="outline" className="w-full">
                  <Link to={`/fundraisers/${f.fundraiser_id}/manage`}>
                    <Settings /> 管理
                  </Link>
                </Button>
              )}
            </CardContent>
          </Card>
          <ContactCard createdBy={f.created_by} contacts={f.contacts} />
          {/* Any signed-in user may report, except the fundraiser's own team (server rule). */}
          {!f.me?.role && <ReportButton fundraiserId={f.fundraiser_id} signedIn={!!me} />}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Tabs defaultValue="about">
          <TabsList variant="line" className={underlineTabsList}>
            <TabsTrigger value="about" className={underlineTabsTrigger}>介紹</TabsTrigger>
            <TabsTrigger value="posts" className={underlineTabsTrigger}>動態</TabsTrigger>
            <TabsTrigger value="comments" className={underlineTabsTrigger}>留言</TabsTrigger>
            <TabsTrigger value="supporters" className={underlineTabsTrigger}>贊助紀錄</TabsTrigger>
          </TabsList>
          <TabsContent value="about" className="space-y-6 pt-2">
            <p className="whitespace-pre-wrap leading-relaxed">{f.description}</p>
            <div>
              <h3 className="mb-2 font-semibold">團隊成員</h3>
              <div className="flex flex-wrap gap-2">
                {f.staff.map((s) => (
                  <Badge key={s.user_id} variant="outline">
                    {s.display_name}
                    {s.role === "admin" && " · 負責人"}
                  </Badge>
                ))}
              </div>
            </div>
          </TabsContent>
          <TabsContent value="posts" className="pt-2">
            <PostList fundraiserId={f.fundraiser_id} />
          </TabsContent>
          <TabsContent value="comments" className="pt-2">
            <FundraiserComments
              fundraiserId={f.fundraiser_id}
              meId={me?.id ?? null}
              canComment={!!me && (isSupporter || isStaff)}
              canModerate={isStaff}
            />
          </TabsContent>
          <TabsContent value="supporters" className="pt-2">
            <RecentDonations fundraiserId={f.fundraiser_id} />
          </TabsContent>
        </Tabs>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Trophy className="size-4 text-primary" /> 里程碑
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {f.milestones.length === 0 && <p className="text-sm text-muted-foreground">尚未設定里程碑</p>}
              {f.milestones.map((m) => (
                <div key={m.seq_no} className="flex gap-2">
                  <CheckCircle2 className={m.status === "R" ? "size-4 shrink-0 text-primary" : "size-4 shrink-0 text-muted-foreground/40"} />
                  <div className="text-sm">
                    <div className="font-medium">
                      {m.name} <span className="text-muted-foreground tabular-nums">· {credits(m.goal_amt)}</span>
                    </div>
                    <p className="text-muted-foreground">{m.description}</p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Gift className="size-4 text-primary" /> 支持者等級
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {f.tiers.length === 0 && <p className="text-sm text-muted-foreground">尚未設定支持者等級</p>}
              {f.tiers.map((t) => (
                <div key={t.seq_no} className="rounded-md border p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{t.name}</span>
                    <span className="tabular-nums text-muted-foreground">累計 {credits(t.min_amount)}</span>
                  </div>
                  <p className="mt-1 text-muted-foreground">{t.description}</p>
                  {f.me && f.me.totalDonated >= t.min_amount && <Badge className="mt-2">已達成</Badge>}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Gallery({ images, title }: { images: string[]; title: string }) {
  const [i, setI] = useState(0);
  if (images.length === 0) return <div className="aspect-[16/9] rounded-xl bg-muted" />;
  return (
    <div className="space-y-2">
      <img src={images[i]} alt={title} className="aspect-[16/9] w-full rounded-xl object-cover" />
      {images.length > 1 && (
        // The scroll container clips anything outside it, so pad it enough for the 2px selection ring
        // (and the focus ring), and pull it back by the same amount so the thumbnails stay aligned.
        <div className="-m-1 flex gap-2 overflow-x-auto p-1">
          {images.map((src, idx) => (
            <button
              key={src + idx}
              type="button"
              aria-label={`第 ${idx + 1} 張圖片`}
              aria-current={idx === i || undefined}
              onClick={() => setI(idx)}
              className={cn(
                "shrink-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
                idx === i ? "ring-2 ring-primary" : "opacity-70 hover:opacity-100",
              )}
            >
              <img src={src} alt="" className="h-14 w-24 rounded-md object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function DonateDialog({ fundraiser, balance, disabled }: { fundraiser: FundraiserDetail; balance: number; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(100);
  const qc = useQueryClient();
  const donate = useMutation({
    mutationFn: () =>
      post<{ balance: number; amountRaised: number; milestonesReached: string[] }>(`/fundraisers/${fundraiser.fundraiser_id}/donations`, {
        amount,
      }),
    onSuccess: (r) => {
      toast.success(`感謝支持！已贊助 ${credits(amount)}`);
      for (const m of r.milestonesReached) toast(`🎉 達成里程碑「${m}」`);
      setOpen(false);
      qc.invalidateQueries({ queryKey: ["fundraiser", String(fundraiser.fundraiser_id)] });
      qc.invalidateQueries({ queryKey: ["me"] });
      qc.invalidateQueries({ queryKey: ["donations", fundraiser.fundraiser_id] });
    },
  });
  const presets = [50, 100, 200, 500];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="w-full" size="lg" disabled={disabled}>
          {disabled ? "募資已結束" : "用點數支持"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>支持「{fundraiser.title}」</DialogTitle>
          <DialogDescription>目前餘額 {credits(balance)}。點數無法兌換現金，贊助後不可退回。</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {presets.map((p) => (
              <Button key={p} type="button" variant={amount === p ? "default" : "outline"} size="sm" onClick={() => setAmount(p)}>
                {p} 點
              </Button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="amount">贊助點數</Label>
            <Input id="amount" type="number" min={1} value={amount} onChange={(e) => setAmount(Math.floor(Number(e.target.value)))} />
          </div>
          {fundraiser.tiers.length > 0 && (
            <p className="text-xs text-muted-foreground">
              累計贊助達到門檻即可獲得支持者等級：
              {fundraiser.tiers.map((t) => `${t.name}（${t.min_amount}）`).join("、")}
            </p>
          )}
          {amount > balance && (
            <p className="text-sm text-destructive">
              餘額不足，<Link to="/wallet" className="underline">前往儲值</Link>
            </p>
          )}
        </div>
        <DialogFooter>
          <Button disabled={amount <= 0 || amount > balance || donate.isPending} onClick={() => donate.mutate()}>
            確認贊助 {credits(amount)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The fundraiser's contact: the name it was created under, and the name and email of each 負責人. */
function ContactCard({ createdBy, contacts }: { createdBy: string; contacts: FundraiserDetail["contacts"] }) {
  return (
    <Card className="gap-3 py-5">
      <CardHeader className="px-5">
        <CardTitle className="text-base">聯絡發起人</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 px-5 text-sm">
        <p className="font-medium">{createdBy}</p>
        {!contacts && (
          <p className="text-muted-foreground">
            <Link to="/sign-in" className="font-medium text-foreground underline underline-offset-4">
              登入
            </Link>
            後即可查看負責人的聯絡方式
          </p>
        )}
        {contacts?.map((c) => (
          <div key={c.email} className="space-y-0.5">
            <p className="text-muted-foreground">負責人：{c.display_name}</p>
            <a href={`mailto:${c.email}`} className="flex items-center gap-1.5 break-all text-primary underline-offset-4 hover:underline">
              <Mail className="size-4 shrink-0" />
              {c.email}
            </a>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

const reportButtonClass =
  "h-12 w-full rounded-xl border-2 bg-background text-base text-destructive shadow-none hover:bg-destructive/5 hover:text-destructive dark:bg-background dark:hover:bg-destructive/10";

/** Outlined red button beneath the status card: the report form when signed in, otherwise a link to sign in. */
function ReportButton({ fundraiserId, signedIn }: { fundraiserId: number; signedIn: boolean }) {
  if (signedIn) return <ReportDialog fundraiserId={fundraiserId} />;
  return (
    <Button asChild variant="outline" className={reportButtonClass}>
      <Link to="/sign-in">
        <Flag /> 檢舉
      </Link>
    </Button>
  );
}

function ReportDialog({ fundraiserId }: { fundraiserId: number }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const report = useMutation({
    mutationFn: () => post(`/fundraisers/${fundraiserId}/reports`, { title, content }),
    onSuccess: () => {
      toast.success("已送出檢舉，管理員會盡快審核");
      setOpen(false);
      setTitle("");
      setContent("");
    },
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className={reportButtonClass}>
          <Flag /> 檢舉
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>檢舉此募資活動</DialogTitle>
          <DialogDescription>若你認為此活動有不實或惡意的情形，請說明原因。</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="r-title">原因</Label>
            <Input id="r-title" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="r-content">詳細說明（選填）</Label>
            <Textarea id="r-content" value={content} maxLength={1000} onChange={(e) => setContent(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="destructive" disabled={!title.trim() || report.isPending} onClick={() => report.mutate()}>
            送出檢舉
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PostList({ fundraiserId }: { fundraiserId: number }) {
  const posts = useQuery({ queryKey: ["posts", fundraiserId], queryFn: () => api<Post[]>(`/fundraisers/${fundraiserId}/posts`) });
  if (posts.isPending) return <Loading />;
  if (posts.error) return <ErrorState error={posts.error} />;
  if (posts.data.length === 0) return <p className="text-sm text-muted-foreground">還沒有動態。</p>;
  return (
    <div className="space-y-3">
      {posts.data.map((p) => (
        <Link key={p.post_id} to={`/posts/${p.post_id}`} className="block rounded-lg border p-4 transition-colors hover:bg-accent/50">
          <div className="font-semibold">{p.title}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {p.creator_name} · {dateTime(p.created_at)} · {p.comment_count} 則留言
          </div>
          <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-sm">{p.content}</p>
        </Link>
      ))}
    </div>
  );
}

function FundraiserComments(props: { fundraiserId: number; meId: number | null; canComment: boolean; canModerate: boolean }) {
  const queryKey = ["comments", "fundraiser", props.fundraiserId];
  const comments = useQuery({ queryKey, queryFn: () => api<Comment[]>(`/fundraisers/${props.fundraiserId}/comments`) });
  if (comments.isPending) return <Loading />;
  if (comments.error) return <ErrorState error={comments.error} />;
  return (
    <CommentThread
      kind="fundraiser"
      createPath={`/fundraisers/${props.fundraiserId}/comments`}
      queryKey={queryKey}
      comments={comments.data}
      meId={props.meId}
      canComment={props.canComment}
      canModerate={props.canModerate}
    />
  );
}

function RecentDonations({ fundraiserId }: { fundraiserId: number }) {
  const donations = useQuery({
    queryKey: ["donations", fundraiserId],
    queryFn: () => api<{ donation_id: number; amount: number; created_at: string; display_name: string }[]>(`/fundraisers/${fundraiserId}/donations`),
    refetchInterval: LIVE_MS,
  });
  if (donations.isPending) return <Loading />;
  if (donations.error) return <ErrorState error={donations.error} />;
  if (donations.data.length === 0) return <p className="text-sm text-muted-foreground">還沒有人贊助，成為第一位支持者吧！</p>;
  return (
    <ul className="divide-y">
      {donations.data.map((d) => (
        <li key={d.donation_id} className="flex items-center justify-between py-2 text-sm">
          <span>{d.display_name}</span>
          <span className="flex gap-3">
            <span className="font-medium tabular-nums">{credits(d.amount)}</span>
            <span className="w-36 text-right text-muted-foreground">{dateTime(d.created_at)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
