import { Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export interface FundraiserInput {
  title: string;
  description: string;
  createdBy: string;
  endsAt: string | null; // ISO
  images: string[];
  milestones: { name: string; description: string; goalAmt: number }[];
  tiers: { name: string; description: string; minAmount: number }[];
}

export const emptyFundraiser: FundraiserInput = {
  title: "",
  description: "",
  createdBy: "",
  endsAt: null,
  images: [],
  milestones: [{ name: "", description: "", goalAmt: 5000 }],
  tiers: [],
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
  const set = <K extends keyof FundraiserInput>(k: K, val: FundraiserInput[K]) => setV((s) => ({ ...s, [k]: val }));

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          ...v,
          images: v.images.map((u) => u.trim()).filter(Boolean),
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
          <Field label="截止時間（選填）" id="endsAt">
            <Input
              id="endsAt"
              type="datetime-local"
              value={toLocalInput(v.endsAt)}
              onChange={(e) => set("endsAt", e.target.value ? new Date(e.target.value).toISOString() : null)}
            />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>圖片</CardTitle>
          <CardDescription>貼上圖片網址，第一張會作為封面（最多 20 張）。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {v.images.map((url, i) => (
            <div key={i} className="flex gap-2">
              <Input
                type="url"
                value={url}
                maxLength={200}
                placeholder="https://…"
                onChange={(e) => set("images", v.images.map((u, j) => (j === i ? e.target.value : u)))}
              />
              <Button type="button" variant="ghost" size="icon" onClick={() => set("images", v.images.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
          ))}
          {v.images.length < 20 && (
            <Button type="button" variant="outline" size="sm" onClick={() => set("images", [...v.images, ""])}>
              <Plus /> 新增圖片
            </Button>
          )}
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
        <Button type="submit" size="lg" disabled={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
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
