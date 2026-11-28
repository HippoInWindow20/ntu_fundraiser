import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signIn, signUp } from "@/lib/auth-client";
import { STUDENT_ID_RE, ntuEmail } from "../../shared/validation";

function AuthCard({ title, description, children, footer }: { title: string; description: string; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="flex justify-center py-8">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent>{children}</CardContent>
        <CardFooter className="justify-center text-sm text-muted-foreground">{footer}</CardFooter>
      </Card>
    </div>
  );
}

function Field({ id, label, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} required {...props} />
    </div>
  );
}

export function SignIn() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    const { error } = await signIn.email({ email: String(form.get("email")), password: String(form.get("password")) });
    setPending(false);
    if (error) return toast.error(error.message ?? "登入失敗");
    qc.invalidateQueries();
    navigate("/");
  };
  return (
    <AuthCard
      title="登入 NTU FUN"
      description="使用臺大信箱（學號@ntu.edu.tw）與密碼登入"
      footer={
        <span>
          還沒有帳號？<Link to="/sign-up" className="text-foreground underline">註冊</Link>
        </span>
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field id="email" label="Email" type="email" autoComplete="email" />
        <Field id="password" label="密碼" type="password" autoComplete="current-password" />
        <Button type="submit" className="w-full" disabled={pending}>
          登入
        </Button>
      </form>
    </AuthCard>
  );
}

export function SignUp() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const studentId = f.studentId!.trim().toLowerCase();
    if (!STUDENT_ID_RE.test(studentId)) return toast.error("學號格式不正確，例如 b13705017");
    setPending(true);
    const { error } = await signUp.email({
      email: ntuEmail(studentId),
      callbackURL: "/wallet?verified=1",
      password: f.password!,
      name: f.displayName!,
      studentId,
      fname: f.fname!,
      lname: f.lname!,
      telNo: f.telNo!,
    });
    setPending(false);
    if (error) return toast.error(error.message ?? "註冊失敗");
    toast.success(`註冊成功！驗證信已寄到 ${ntuEmail(studentId)}，完成驗證後即可領取學期點數`);
    qc.invalidateQueries();
    navigate("/");
  };
  return (
    <AuthCard
      title="註冊帳號"
      description="以臺大學生身分加入，透過臺大信箱驗證身分"
      footer={
        <span>
          已經有帳號？<Link to="/sign-in" className="text-foreground underline">登入</Link>
        </span>
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid grid-cols-2 gap-3">
          <Field id="lname" label="姓" maxLength={100} autoComplete="family-name" />
          <Field id="fname" label="名" maxLength={100} autoComplete="given-name" />
        </div>
        <div className="space-y-1.5">
          <Field id="studentId" label="學號" placeholder="b13705017" maxLength={9} />
          <p className="text-xs text-muted-foreground">帳號 Email 為「學號@ntu.edu.tw」，我們會寄送驗證信到你的臺大信箱。</p>
        </div>
        <Field id="displayName" label="顯示名稱" maxLength={50} autoComplete="nickname" />
        <Field id="telNo" label="電話" type="tel" maxLength={20} autoComplete="tel" />
        <Field id="password" label="密碼（至少 8 碼）" type="password" minLength={8} autoComplete="new-password" />
        <Button type="submit" className="w-full" disabled={pending}>
          註冊
        </Button>
      </form>
    </AuthCard>
  );
}
