import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { Empty, ErrorState, Loading, PageTitle, SignInRequired } from "@/components/States";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { credits, dateTime } from "@/lib/format";
import { useMe } from "@/lib/hooks";

interface Data {
  donations: { donation_id: number; fundraiser_id: number; title: string; amount: number; created_at: string; status: "S" | "F" }[];
  byFundraiser: { fundraiser_id: number; title: string; total: number; tier_name: string | null }[];
}

export function MyDonations() {
  const { me, isPending } = useMe();
  const q = useQuery({ queryKey: ["my-donations"], queryFn: () => api<Data>("/me/donations"), enabled: !!me });
  if (isPending) return <Loading />;
  if (!me) return <SignInRequired />;
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageTitle>我的贊助</PageTitle>
      {q.data.byFundraiser.length === 0 ? (
        <Empty>
          還沒有贊助紀錄，<Link to="/" className="underline">去看看有哪些夢想</Link>
        </Empty>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {q.data.byFundraiser.map((f) => (
              <Link key={f.fundraiser_id} to={`/fundraisers/${f.fundraiser_id}`}>
                <Card className="h-full gap-2 transition-shadow hover:shadow-md">
                  <CardHeader>
                    <CardTitle className="line-clamp-2 text-base">{f.title}</CardTitle>
                  </CardHeader>
                  <CardContent className="flex items-center justify-between">
                    <span className="font-semibold tabular-nums text-primary">{credits(f.total)}</span>
                    {f.tier_name && <Badge>{f.tier_name}</Badge>}
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>時間</TableHead>
                <TableHead>募資活動</TableHead>
                <TableHead className="text-right">點數</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.donations.map((d) => (
                <TableRow key={d.donation_id}>
                  <TableCell className="text-muted-foreground">{dateTime(d.created_at)}</TableCell>
                  <TableCell>
                    <Link to={`/fundraisers/${d.fundraiser_id}`} className="hover:underline">
                      {d.title}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{d.amount}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </div>
  );
}
