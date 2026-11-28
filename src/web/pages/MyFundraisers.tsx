import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Link } from "react-router";
import { Empty, ErrorState, Loading, PageTitle, SignInRequired } from "@/components/States";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { credits, isEnded, remaining } from "@/lib/format";
import { useMe } from "@/lib/hooks";

interface Row {
  fundraiser_id: number;
  title: string;
  status: "A" | "C" | "D";
  amount_raised: number;
  ends_at: string | null;
  role: "admin" | "staff";
}

export function MyFundraisers() {
  const { me, isPending } = useMe();
  const q = useQuery({ queryKey: ["my-fundraisers"], queryFn: () => api<Row[]>("/me/fundraisers"), enabled: !!me });
  if (isPending) return <Loading />;
  if (!me) return <SignInRequired />;
  return (
    <div className="mx-auto max-w-4xl">
      <PageTitle
        actions={
          <Button asChild>
            <Link to="/fundraisers/new">
              <Plus /> 發起募資
            </Link>
          </Button>
        }
      >
        我的募資
      </PageTitle>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : q.data.length === 0 ? (
        <Empty>你還沒有發起或參與管理任何募資活動</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>募資活動</TableHead>
              <TableHead>角色</TableHead>
              <TableHead className="text-right">已募得</TableHead>
              <TableHead>狀態</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.map((f) => (
              <TableRow key={f.fundraiser_id}>
                <TableCell>
                  <Link to={`/fundraisers/${f.fundraiser_id}`} className="font-medium hover:underline">
                    {f.title}
                  </Link>
                </TableCell>
                <TableCell>
                  <Badge variant={f.role === "admin" ? "default" : "secondary"}>{f.role === "admin" ? "負責人" : "協作者"}</Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">{credits(f.amount_raised)}</TableCell>
                <TableCell className="text-muted-foreground">{isEnded(f) ? "已結束" : remaining(f.ends_at)}</TableCell>
                <TableCell className="text-right">
                  <Button asChild variant="outline" size="sm">
                    <Link to={`/fundraisers/${f.fundraiser_id}/manage`}>管理</Link>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
