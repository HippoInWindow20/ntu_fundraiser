import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Upload } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { Loading, PageTitle, SignInRequired } from "@/components/States";
import { UserAvatar } from "@/components/UserAvatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { del, patch, uploadImage } from "@/lib/api";
import { authClient, signOut } from "@/lib/auth-client";
import { useMe } from "@/lib/hooks";

export function Account() {
  const { me, isPending } = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [pw, setPw] = useState({ current: "", next: "" });
  // undefined: not changed here yet, so the saved avatar shows.
  const [pfpUrl, setPfpUrl] = useState<string | null>();
  const pfpInput = useRef<HTMLInputElement>(null);
  const uploadPfp = useMutation({
    mutationFn: (file: File) => uploadImage(file, 256),
    onSuccess: (url) => setPfpUrl(url),
  });

  const save = useMutation({
    mutationFn: (v: Record<string, string | null>) => patch("/me", v),
    onSuccess: () => {
      toast.success("已更新個人資料");
      qc.invalidateQueries({ queryKey: ["me"] });
    },
  });
  const changePassword = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.changePassword({ currentPassword: pw.current, newPassword: pw.next, revokeOtherSessions: true });
      if (error) throw new Error(error.message ?? "變更失敗");
    },
    onSuccess: () => {
      toast.success("密碼已變更");
      setPw({ current: "", next: "" });
    },
  });
  const remove = useMutation({
    mutationFn: () => del("/me"),
    onSuccess: async () => {
      await signOut().catch(() => {});
      qc.clear();
      toast("帳號已刪除");
      navigate("/");
    },
  });

  if (isPending) return <Loading />;
  if (!me) return <SignInRequired />;

  const pfp = pfpUrl === undefined ? me.pfp_url : pfpUrl;
  const submitProfile = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    save.mutate({ displayName: f.displayName!, fname: f.fname!, lname: f.lname!, telNo: f.telNo!, pfpUrl: pfp });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageTitle>帳號設定</PageTitle>
      <Card>
        <CardHeader>
          <CardTitle>個人資料</CardTitle>
          <CardDescription>
            學號 {me.student_id} · {me.email}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={submitProfile}>
            <div className="flex items-center gap-4">
              <UserAvatar name={me.display_name} src={pfp} className="size-16" />
              <div className="space-y-1.5">
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={uploadPfp.isPending} onClick={() => pfpInput.current?.click()}>
                    {uploadPfp.isPending ? <Loader2 className="animate-spin" /> : <Upload />}
                    上傳大頭貼
                  </Button>
                  {pfp && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setPfpUrl(null)}>
                      移除
                    </Button>
                  )}
                </div>
                {pfp !== me.pfp_url && <p className="text-xs text-muted-foreground">按「儲存」後生效</p>}
              </div>
              <input
                ref={pfpInput}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) uploadPfp.mutate(file);
                }}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <LabeledInput id="lname" label="姓" defaultValue={me.lname} />
              <LabeledInput id="fname" label="名" defaultValue={me.fname} />
            </div>
            <LabeledInput id="displayName" label="顯示名稱" defaultValue={me.display_name} maxLength={50} />
            <LabeledInput id="telNo" label="電話" defaultValue={me.tel_no} maxLength={20} />
            <Button type="submit" disabled={save.isPending || uploadPfp.isPending}>
              儲存
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>變更密碼</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <LabeledInput id="current" label="目前密碼" type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          <LabeledInput id="next" label="新密碼（至少 8 碼）" type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          <Button disabled={!pw.current || pw.next.length < 8 || changePassword.isPending} onClick={() => changePassword.mutate()}>
            變更密碼
          </Button>
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="text-destructive">刪除帳號</CardTitle>
          <CardDescription>刪除後無法登入，剩餘點數將失效；過去的贊助紀錄會以「已刪除的使用者」保留。</CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => prompt(`確定要刪除帳號嗎？請輸入學號 ${me.student_id} 確認`) === me.student_id && remove.mutate()}
          >
            刪除我的帳號
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function LabeledInput({ id, label, required = true, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} required={required} {...props} />
    </div>
  );
}
