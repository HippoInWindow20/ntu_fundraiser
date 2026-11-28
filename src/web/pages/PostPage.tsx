import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router";
import { CommentThread } from "@/components/CommentThread";
import { ErrorState, Loading } from "@/components/States";
import { Separator } from "@/components/ui/separator";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { useMe } from "@/lib/hooks";
import type { Comment, FundraiserDetail, Post } from "@/lib/types";

export function PostPage() {
  const { id } = useParams();
  const { me } = useMe();
  const queryKey = ["post", id];
  const post = useQuery({ queryKey, queryFn: () => api<Post & { comments: Comment[] }>(`/posts/${id}`) });
  // Commenting rights come from the fundraiser (supporter or staff).
  const fundraiser = useQuery({
    queryKey: ["fundraiser", String(post.data?.fundraiser_id)],
    queryFn: () => api<FundraiserDetail>(`/fundraisers/${post.data!.fundraiser_id}?poll=1`),
    enabled: !!post.data,
  });

  if (post.isPending) return <Loading />;
  if (post.error) return <ErrorState error={post.error} />;
  const p = post.data;
  const f = fundraiser.data;
  const isStaff = !!f?.me?.role || me?.role === "admin";

  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <Link to={`/fundraisers/${p.fundraiser_id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {p.fundraiser_title}
      </Link>
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{p.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {p.creator_name} · {dateTime(p.created_at)}
          {p.last_modified_at !== p.created_at && `（編輯於 ${dateTime(p.last_modified_at)}）`}
        </p>
      </header>
      <p className="whitespace-pre-wrap leading-relaxed">{p.content}</p>
      <Separator />
      <h2 className="font-semibold">留言</h2>
      <CommentThread
        kind="post"
        createPath={`/posts/${p.post_id}/comments`}
        queryKey={queryKey}
        comments={p.comments}
        meId={me?.id ?? null}
        canComment={!!me && ((f?.me?.totalDonated ?? 0) > 0 || isStaff)}
        canModerate={isStaff}
      />
    </article>
  );
}
