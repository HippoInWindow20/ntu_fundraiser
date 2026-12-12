import { ImageOff } from "lucide-react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { credits, isEnded, remaining } from "@/lib/format";
import type { FundraiserSummary } from "@/lib/types";

export function FundraiserCard({ f, linkSearch }: { f: FundraiserSummary; linkSearch?: string }) {
  const goal = f.next_goal ?? f.top_goal;
  const pct = goal ? Math.min(100, Math.round((100 * f.amount_raised) / goal)) : 100;
  const ended = isEnded(f);
  return (
    <Link to={`/fundraisers/${f.fundraiser_id}${linkSearch ?? ""}`} className="group">
      <Card className="h-full gap-0 overflow-hidden py-0 transition-shadow group-hover:shadow-md">
        {/* Images are absolutely positioned so the box stays 16:9 whatever the cover's own shape (a
            normal-flow image's intrinsic height would stretch it). The whole cover is shown, uncropped,
            over a blurred copy of itself that fills the bars a non-16:9 image would leave. */}
        <div className="relative aspect-[16/9] shrink-0 overflow-hidden bg-muted">
          {f.cover_url ? (
            <>
              <img src={f.cover_url} alt="" aria-hidden loading="lazy" className="absolute inset-0 size-full scale-110 object-cover opacity-60 blur-xl" />
              <img src={f.cover_url} alt="" loading="lazy" className="absolute inset-0 size-full object-contain" />
            </>
          ) : (
            <div className="flex size-full items-center justify-center text-muted-foreground">
              <ImageOff />
            </div>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-2 p-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="line-clamp-2 font-semibold leading-snug">{f.title}</h3>
            {ended && <Badge variant="secondary">已結束</Badge>}
          </div>
          <p className="text-xs text-muted-foreground">{f.created_by}</p>
          <div className="mt-auto space-y-1.5 pt-2">
            <Progress value={pct} className="h-2" />
            <div className="flex justify-between text-xs">
              <span className="font-medium tabular-nums">{credits(f.amount_raised)}</span>
              <span className="text-muted-foreground">
                {goal ? `${pct}% · ` : ""}
                {remaining(f.ends_at)}
              </span>
            </div>
          </div>
        </div>
      </Card>
    </Link>
  );
}
