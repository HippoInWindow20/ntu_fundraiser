import { useMutation, useQuery } from "@tanstack/react-query";
import { Coins, CreditCard } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { Empty, ErrorState, Loading, PageTitle, SignInRequired } from "@/components/States";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, post } from "@/lib/api";
import { credits, dateTime } from "@/lib/format";
import { useMe } from "@/lib/hooks";
import { cn } from "@/lib/utils";

interface WalletData {
  balance: number;
  ledger: { kind: "topup" | "donation"; ref_id: number; amount: number; created_at: string; description: string }[];
  topups: { order_id: number; amount: number; created_at: string; status: "P" | "S" | "F"; type: "P" | "G" }[];
}

const TOPUP_STATUS = { P: "處理中", S: "成功", F: "失敗" } as const;

/** Submits the PayUNi UPP form in the browser, which navigates to PayUNi's payment page. */
function submitToPayuni(action: string, fields: Record<string, string>) {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = action;
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
}

export function Wallet() {
  const { me, isPending } = useMe();
  const [params, setParams] = useSearchParams();
  const [amount, setAmount] = useState(500);
  const wallet = useQuery({ queryKey: ["wallet"], queryFn: () => api<WalletData>("/me/wallet"), enabled: !!me, refetchInterval: 10_000 });

  // Back from PayUNi's ReturnURL redirect, or from the email verification link.
  useEffect(() => {
    if (params.get("verified")) {
      toast.success("信箱驗證完成！");
      setParams({}, { replace: true });
      return;
    }
    const result = params.get("result");
    if (!result) return;
    if (result === "S") toast.success("儲值成功！");
    else if (result === "F") toast.error("付款失敗，未扣款");
    else toast("付款處理中，完成後點數會自動入帳");
    setParams({}, { replace: true });
  }, [params, setParams]);

  const topup = useMutation({
    mutationFn: () => post<{ action: string; fields: Record<string, string> }>("/wallet/topups", { amount }),
    onSuccess: ({ action, fields }) => submitToPayuni(action, fields),
  });

  if (isPending) return <Loading />;
  if (!me) return <SignInRequired />;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageTitle>點數錢包</PageTitle>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardDescription>目前餘額</CardDescription>
            <CardTitle className="flex items-center gap-2 text-4xl tabular-nums">
              <Coins className="size-8 text-primary" />
              {credits(wallet.data?.balance ?? me.account_balance)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">每學期初學校會發放 1000 點。點數僅能用於贊助，無法兌換現金。</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">信用卡儲值</CardTitle>
            <CardDescription>1 元 = 1 點，透過統一金流 PAYUNi 付款。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {[100, 300, 500, 1000].map((a) => (
                <Button key={a} size="sm" variant={amount === a ? "default" : "outline"} onClick={() => setAmount(a)}>
                  {a}
                </Button>
              ))}
            </div>
            <div className="flex gap-2">
              <Input type="number" min={10} max={50000} value={amount} onChange={(e) => setAmount(Math.floor(Number(e.target.value)))} />
              <Button disabled={amount < 10 || amount > 50000 || topup.isPending} onClick={() => topup.mutate()}>
                <CreditCard /> 前往付款
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {wallet.isPending ? (
        <Loading />
      ) : wallet.error ? (
        <ErrorState error={wallet.error} />
      ) : (
        <Tabs defaultValue="ledger">
          <TabsList>
            <TabsTrigger value="ledger">點數紀錄</TabsTrigger>
            <TabsTrigger value="topups">儲值紀錄</TabsTrigger>
          </TabsList>
          <TabsContent value="ledger">
            {wallet.data.ledger.length === 0 ? (
              <Empty>還沒有點數紀錄</Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>時間</TableHead>
                    <TableHead>項目</TableHead>
                    <TableHead className="text-right">點數</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {wallet.data.ledger.map((l) => (
                    <TableRow key={`${l.kind}-${l.ref_id}`}>
                      <TableCell className="text-muted-foreground">{dateTime(l.created_at)}</TableCell>
                      <TableCell>{l.kind === "donation" ? `贊助：${l.description}` : l.description}</TableCell>
                      <TableCell className={cn("text-right font-medium tabular-nums", l.amount > 0 ? "text-emerald-600" : "")}>
                        {l.amount > 0 ? "+" : ""}
                        {l.amount}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </TabsContent>
          <TabsContent value="topups">
            {wallet.data.topups.length === 0 ? (
              <Empty>還沒有儲值紀錄</Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>訂單編號</TableHead>
                    <TableHead>時間</TableHead>
                    <TableHead>類型</TableHead>
                    <TableHead className="text-right">金額</TableHead>
                    <TableHead>狀態</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {wallet.data.topups.map((t) => (
                    <TableRow key={t.order_id}>
                      <TableCell className="font-mono text-xs">NTUFUN{t.order_id}</TableCell>
                      <TableCell className="text-muted-foreground">{dateTime(t.created_at)}</TableCell>
                      <TableCell>{t.type === "G" ? "學期發放" : "信用卡儲值"}</TableCell>
                      <TableCell className="text-right tabular-nums">{t.amount}</TableCell>
                      <TableCell>
                        <Badge variant={t.status === "S" ? "default" : t.status === "F" ? "destructive" : "secondary"}>
                          {TOPUP_STATUS[t.status]}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
