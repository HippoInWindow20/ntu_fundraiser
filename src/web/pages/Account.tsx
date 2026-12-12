import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Loader2, Pencil, Trash2, Upload } from "lucide-react";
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
import { date } from "@/lib/format";
import { useMe } from "@/lib/hooks";

export function Account() {
  const { me, isPending } = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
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

      <Passkeys />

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

/** The signed-in user's passkeys: add, rename, remove. */
function Passkeys() {
  const qc = useQueryClient();
  const supported = "PublicKeyCredential" in window;
  const { data: passkeys, isPending } = useQuery({
    queryKey: ["passkeys"],
    queryFn: async () => {
      const { data, error } = await authClient.passkey.listUserPasskeys();
      if (error) throw new Error(error.message ?? "讀取通行金鑰失敗");
      return data;
    },
  });
  const changed = (message: string) => {
    toast.success(message);
    qc.invalidateQueries({ queryKey: ["passkeys"] });
  };
  const add = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.passkey.addPasskey({ name: deviceName() });
      // Closing the browser's dialog is not an error worth a toast.
      if (error && !("code" in error && error.code === "REGISTRATION_CANCELLED")) throw new Error(error.message ?? "新增失敗");
      return !error;
    },
    onSuccess: (added) => added && changed("已新增通行金鑰"),
  });
  const rename = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const { error } = await authClient.passkey.updatePasskey({ id, name });
      if (error) throw new Error(error.message ?? "重新命名失敗");
    },
    onSuccess: () => changed("已重新命名"),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await authClient.passkey.deletePasskey({ id });
      if (error) throw new Error(error.message ?? "刪除失敗");
    },
    onSuccess: () => changed("已刪除通行金鑰"),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>通行金鑰</CardTitle>
        <CardDescription>用指紋、臉部辨識或裝置螢幕鎖登入，不必每次收信輸入驗證碼。</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isPending ? (
          <Loader2 className="animate-spin text-muted-foreground" />
        ) : passkeys?.length ? (
          <ul className="divide-y rounded-md border">
            {passkeys.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                <KeyRound className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{p.name || "通行金鑰"}</p>
                  <p className="text-xs text-muted-foreground">新增於 {date(p.createdAt)}</p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="重新命名"
                  disabled={rename.isPending}
                  onClick={() => {
                    const name = prompt("通行金鑰名稱", p.name ?? "")?.trim();
                    if (name) rename.mutate({ id: p.id, name });
                  }}
                >
                  <Pencil />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="刪除"
                  disabled={remove.isPending}
                  onClick={() => confirm(`確定要刪除「${p.name || "通行金鑰"}」嗎？刪除後也請到裝置的密碼管理中移除。`) && remove.mutate(p.id)}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">尚未新增通行金鑰。</p>
        )}
        {supported ? (
          <Button variant="outline" disabled={add.isPending} onClick={() => add.mutate()}>
            {add.isPending ? <Loader2 className="animate-spin" /> : <KeyRound />}
            新增通行金鑰
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">這個瀏覽器不支援通行金鑰。</p>
        )}
      </CardContent>
    </Card>
  );
}

/** A default passkey name from the browser, e.g. "macOS · Chrome". */
function deviceName() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [os, browser].filter(Boolean).join(" · ") || "通行金鑰";
}

function LabeledInput({ id, label, required = true, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} required={required} {...props} />
    </div>
  );
}
