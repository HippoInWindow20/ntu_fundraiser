import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CornerDownRight, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/UserAvatar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { del, patch, post } from "@/lib/api";
import { dateTime } from "@/lib/format";
import type { Comment } from "@/lib/types";

interface Props {
  kind: "fundraiser" | "post";
  /** POST target for new comments, e.g. /fundraisers/3/comments */
  createPath: string;
  queryKey: unknown[];
  comments: Comment[];
  meId: number | null;
  canComment: boolean;
  canModerate: boolean;
}

/** Comments with one level of replies; deleted ones stay as placeholders so threads keep their shape. */
export function CommentThread({ kind, createPath, queryKey, comments, meId, canComment, canModerate }: Props) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey });
  const roots = comments.filter((c) => c.reply_to === null);
  const replies = (id: number) => comments.filter((c) => c.reply_to === id);

  return (
    <div className="space-y-4">
      {canComment ? (
        <CommentForm onSubmit={(content) => post(createPath, { content }).then(refresh)} placeholder="留下你的支持與想法…" />
      ) : (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">支持此募資活動後即可留言。</p>
      )}
      {roots.length === 0 && <p className="text-sm text-muted-foreground">還沒有留言。</p>}
      {roots.map((c) => (
        <div key={c.comment_id} className="space-y-3">
          <CommentItem
            c={c}
            kind={kind}
            mine={c.user_id === meId}
            canModerate={canModerate}
            onChanged={refresh}
            onReply={canComment ? (content) => post(createPath, { content, replyTo: c.comment_id }).then(refresh) : undefined}
          />
          {replies(c.comment_id).map((r) => (
            <div key={r.comment_id} className="flex gap-2 pl-6">
              <CornerDownRight className="mt-2 size-4 shrink-0 text-muted-foreground" />
              <CommentItem c={r} kind={kind} mine={r.user_id === meId} canModerate={canModerate} onChanged={refresh} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function CommentItem({
  c,
  kind,
  mine,
  canModerate,
  onChanged,
  onReply,
}: {
  c: Comment;
  kind: Props["kind"];
  mine: boolean;
  canModerate: boolean;
  onChanged: () => void;
  onReply?: (content: string) => Promise<unknown>;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "reply">("view");
  const remove = useMutation({
    mutationFn: () => del(`/comments/${kind}/${c.comment_id}`),
    onSuccess: () => {
      toast.success("留言已刪除");
      onChanged();
    },
  });
  if (c.status === "D") {
    return <p className="flex-1 text-sm italic text-muted-foreground">此留言已被刪除</p>;
  }
  return (
    <div className="flex flex-1 gap-3">
      <UserAvatar name={c.display_name} src={c.pfp_url} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-medium">{c.display_name}</span>
          <span className="text-xs text-muted-foreground">{dateTime(c.created_at)}</span>
          {c.last_modified_at !== c.created_at && <span className="text-xs text-muted-foreground">（已編輯）</span>}
        </div>
        {mode === "edit" ? (
          <CommentForm
            initial={c.content ?? ""}
            submitLabel="儲存"
            onCancel={() => setMode("view")}
            onSubmit={(content) =>
              patch(`/comments/${kind}/${c.comment_id}`, { content }).then(() => {
                setMode("view");
                onChanged();
              })
            }
          />
        ) : (
          <p className="whitespace-pre-wrap text-sm">{c.content}</p>
        )}
        {mode === "view" && (
          <div className="mt-1 flex gap-1">
            {onReply && (
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setMode("reply")}>
                回覆
              </Button>
            )}
            {mine && (
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setMode("edit")}>
                <Pencil className="size-3" /> 編輯
              </Button>
            )}
            {(mine || canModerate) && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-destructive"
                disabled={remove.isPending}
                onClick={() => confirm("確定刪除這則留言？") && remove.mutate()}
              >
                <Trash2 className="size-3" /> 刪除
              </Button>
            )}
          </div>
        )}
        {mode === "reply" && onReply && (
          <div className="mt-2">
            <CommentForm
              placeholder={`回覆 ${c.display_name}`}
              onCancel={() => setMode("view")}
              onSubmit={(content) => onReply(content).then(() => setMode("view"))}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function CommentForm({
  initial = "",
  placeholder,
  submitLabel = "送出",
  onSubmit,
  onCancel,
}: {
  initial?: string;
  placeholder?: string;
  submitLabel?: string;
  onSubmit: (content: string) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const [text, setText] = useState(initial);
  const send = useMutation({
    mutationFn: () => onSubmit(text.trim()),
    onSuccess: () => setText(""),
  });
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) send.mutate();
      }}
    >
      <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} maxLength={1000} rows={3} />
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            取消
          </Button>
        )}
        <Button type="submit" size="sm" disabled={!text.trim() || send.isPending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
