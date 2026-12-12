import { useMutation } from "@tanstack/react-query";
import { ImagePlus, Loader2, Plus, Star, Trash2, X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { uploadImage } from "@/lib/api";
import { MAX_TAGS, splitTags, TAG_MAX_LENGTH, TAG_SEPARATOR_RE } from "../../shared/validation";

export interface FundraiserInput {
  title: string;
  description: string;
  createdBy: string;
  endsAt: string | null; // ISO
  images: string[];
  milestones: { name: string; description: string; goalAmt: number }[];
  tiers: { name: string; description: string; minAmount: number }[];
  tags: string[];
}

const MAX_IMAGES = 20;

export const emptyFundraiser: FundraiserInput = {
  title: "",
  description: "",
  createdBy: "",
  endsAt: null,
  images: [],
  milestones: [{ name: "", description: "", goalAmt: 5000 }],
  tiers: [],
  tags: [],
};

/** <input type="datetime-local"> works in local time; the API takes ISO with offset. */
const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function FundraiserForm({
  initial,
  submitLabel,
  pending,
  onSubmit,
}: {
  initial: FundraiserInput;
  submitLabel: string;
  pending: boolean;
  onSubmit: (v: FundraiserInput) => void;
}) {
  const [v, setV] = useState(initial);
  const [tagDraft, setTagDraft] = useState("");
  const [tagError, setTagError] = useState(false);
  const set = <K extends keyof FundraiserInput>(k: K, val: FundraiserInput[K]) => setV((s) => ({ ...s, [k]: val }));
  const fileInput = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (files: File[]) => Promise.all(files.map((f) => uploadImage(f, 1600))),
    onSuccess: (urls) => setV((s) => ({ ...s, images: [...s.images, ...urls].slice(0, MAX_IMAGES) })),
  });

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        // A tag still being typed counts too, so "音樂" + submit doesn't lose it.
        const tags = splitTags([...v.tags, tagDraft].join(",")).slice(0, MAX_TAGS);
        if (!tags.length) {
          setTagError(true);
          document.getElementById("tags")?.focus();
          return;
        }
        setTagDraft("");
        set("tags", tags);
        onSubmit({
          ...v,
          tags,
          milestones: v.milestones.filter((m) => m.name.trim()),
          tiers: v.tiers.filter((t) => t.name.trim()),
        });
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle>基本資料</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field label="標題" id="title">
            <Input id="title" required maxLength={100} value={v.title} onChange={(e) => set("title", e.target.value)} />
          </Field>
          <Field label="發起團隊／個人" id="createdBy">
            <Input id="createdBy" required maxLength={100} value={v.createdBy} onChange={(e) => set("createdBy", e.target.value)} placeholder="例：臺大吉他社" />
          </Field>
          <Field label={`介紹（${v.description.length}/1000）`} id="description">
            <Textarea id="description" required rows={8} maxLength={1000} value={v.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <Field label={`標籤（至少 1 個，最多 ${MAX_TAGS} 個）`} id="tags">
            <TagInput
              tags={v.tags}
              draft={tagDraft}
              invalid={tagError}
              onDraftChange={(d) => {
                setTagDraft(d);
                setTagError(false);
              }}
              onChange={(tags) => {
                set("tags", tags);
                setTagError(false);
              }}
            />
            <p className={tagError ? "text-sm text-destructive" : "text-xs text-muted-foreground"}>
              {tagError ? "請至少新增一個標籤" : "輸入後按 Enter 或逗號新增，例：音樂、社團展演"}
            </p>
          </Field>
          <Field label="截止時間" id="endsAt">
            <Input
              id="endsAt"
              type="datetime-local"
              required
              value={toLocalInput(v.endsAt)}
              onChange={(e) => set("endsAt", e.target.value ? new Date(e.target.value).toISOString() : null)}
            />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>圖片</CardTitle>
          <CardDescription>第一張會作為封面（最多 {MAX_IMAGES} 張）。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {v.images.length > 0 && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {v.images.map((url, i) => (
                <div key={url} className="relative overflow-hidden rounded-md border">
                  <img src={url} alt="" className="aspect-[16/9] w-full object-cover" />
                  {i === 0 && <Badge className="absolute top-1.5 left-1.5">封面</Badge>}
                  <div className="absolute top-1.5 right-1.5 flex gap-1">
                    {i > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="icon"
                        className="size-7"
                        title="設為封面"
                        aria-label="設為封面"
                        onClick={() => set("images", [url, ...v.images.filter((_, j) => j !== i)])}
                      >
                        <Star />
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      className="size-7"
                      title="移除"
                      aria-label="移除圖片"
                      onClick={() => set("images", v.images.filter((_, j) => j !== i))}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {v.images.length < MAX_IMAGES && (
            <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => fileInput.current?.click()}>
              {upload.isPending ? <Loader2 className="animate-spin" /> : <ImagePlus />}
              {upload.isPending ? "上傳中…" : "新增圖片"}
            </Button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              const files = [...(e.target.files ?? [])].slice(0, MAX_IMAGES - v.images.length);
              e.target.value = ""; // so picking the same file again still fires onChange
              if (files.length) upload.mutate(files);
            }}
          />
        </CardContent>
      </Card>

      <ListEditor
        title="里程碑"
        description="募資總額的階段目標，達成後會自動標示。"
        items={v.milestones}
        amountKey="goalAmt"
        amountLabel="目標點數"
        blank={{ name: "", description: "", goalAmt: 1000 }}
        onChange={(items) => set("milestones", items)}
      />
      <ListEditor
        title="支持者等級"
        description="單一支持者累計贊助達門檻時可獲得的回饋。"
        items={v.tiers}
        amountKey="minAmount"
        amountLabel="累計門檻"
        blank={{ name: "", description: "", minAmount: 100 }}
        onChange={(items) => set("tiers", items)}
      />

      <div className="flex justify-end">
        <Button type="submit" size="lg" disabled={pending || upload.isPending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** Chips for the current tags plus an input; Enter or a comma turns the typed text into tags. */
function TagInput({
  tags,
  draft,
  invalid,
  onDraftChange,
  onChange,
}: {
  tags: string[];
  draft: string;
  invalid: boolean;
  onDraftChange: (draft: string) => void;
  onChange: (tags: string[]) => void;
}) {
  const commit = (text: string) => {
    const added = splitTags(text).map((t) => t.slice(0, TAG_MAX_LENGTH));
    if (added.length) onChange(splitTags([...tags, ...added].join(",")).slice(0, MAX_TAGS));
    onDraftChange("");
  };
  const full = tags.length >= MAX_TAGS;
  return (
    <div
      aria-invalid={invalid || undefined}
      className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input px-2 py-1.5 shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30"
    >
      {tags.map((t) => (
        <span key={t} className="inline-flex items-center gap-0.5 rounded-full bg-primary px-2.5 py-0.5 text-sm font-medium text-primary-foreground">
          #{t}
          <button
            type="button"
            aria-label={`移除標籤 ${t}`}
            className="-mr-1 rounded-full p-0.5 hover:bg-black/10"
            onClick={() => onChange(tags.filter((x) => x !== t))}
          >
            <X className="size-3.5" />
          </button>
        </span>
      ))}
      <input
        id="tags"
        value={draft}
        disabled={full}
        placeholder={full ? "已達標籤上限" : tags.length ? "" : "新增標籤"}
        className="min-w-24 flex-1 bg-transparent py-0.5 text-base outline-none placeholder:text-muted-foreground md:text-sm"
        onChange={(e) => (TAG_SEPARATOR_RE.test(e.target.value) ? commit(e.target.value) : onDraftChange(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            commit(draft);
          } else if (e.key === "Backspace" && !draft && tags.length) {
            onChange(tags.slice(0, -1));
          }
        }}
        onBlur={() => draft.trim() && commit(draft)}
      />
    </div>
  );
}

function Field({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function ListEditor<K extends "goalAmt" | "minAmount", T extends { name: string; description: string } & Record<K, number>>({
  title,
  description,
  items,
  amountKey,
  amountLabel,
  blank,
  onChange,
}: {
  title: string;
  description: string;
  items: T[];
  amountKey: K;
  amountLabel: string;
  blank: T;
  onChange: (items: T[]) => void;
}) {
  const update = (i: number, patch: Partial<T>) => onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {items.map((it, i) => (
          <div key={i} className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_140px_auto]">
            <Input placeholder="名稱" maxLength={100} value={it.name} onChange={(e) => update(i, { name: e.target.value } as Partial<T>)} />
            <Input
              type="number"
              min={1}
              aria-label={amountLabel}
              placeholder={amountLabel}
              value={it[amountKey]}
              onChange={(e) => update(i, { [amountKey]: Math.floor(Number(e.target.value)) } as Partial<T>)}
            />
            <Button type="button" variant="ghost" size="icon" onClick={() => onChange(items.filter((_, j) => j !== i))}>
              <Trash2 />
            </Button>
            <Textarea
              className="sm:col-span-3"
              rows={2}
              placeholder="說明"
              maxLength={500}
              value={it.description}
              onChange={(e) => update(i, { description: e.target.value } as Partial<T>)}
            />
          </div>
        ))}
        {items.length < 20 && (
          <Button type="button" variant="outline" size="sm" onClick={() => onChange([...items, { ...blank }])}>
            <Plus /> 新增{title}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
