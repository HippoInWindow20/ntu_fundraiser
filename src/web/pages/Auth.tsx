import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { post } from "@/lib/api";
import { authClient, signIn } from "@/lib/auth-client";
import { STUDENT_ID_RE } from "../../shared/validation";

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
    if (error) {
      return toast.error(error.code === "EMAIL_NOT_VERIFIED" ? "帳號尚未完成設定，請使用信箱中的連結設定密碼" : (error.message ?? "登入失敗"));
    }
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
        <p className="text-center text-sm">
          <Link to="/forgot-password" className="text-muted-foreground underline underline-offset-2">
            忘記密碼／沒收到設定密碼信？
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}

export function SignUp() {
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const studentId = f.studentId!.trim().toLowerCase();
    if (!STUDENT_ID_RE.test(studentId)) return toast.error("學號格式不正確，例如 b13705017");
    setPending(true);
    try {
      const { email } = await post<{ email: string }>("/register", {
        studentId,
        fname: f.fname,
        lname: f.lname,
        displayName: f.displayName,
        telNo: f.telNo,
        acceptTerms: f.acceptTerms === "on",
      });
      setSentTo(email);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPending(false);
    }
  };
  if (sentTo) {
    return (
      <AuthCard title="請到臺大信箱收信" description="最後一步：設定密碼" footer={<Link to="/sign-in" className="text-foreground underline">前往登入</Link>}>
        <p className="text-sm leading-relaxed">
          我們已寄出設定密碼的連結到 <span className="font-medium">{sentTo}</span>。點擊連結並設定密碼後即完成註冊，之後就能登入並領取學期點數。連結一小時內有效。
        </p>
      </AuthCard>
    );
  }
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
          <p className="text-xs text-muted-foreground">我們會寄送設定密碼的連結到「學號@ntu.edu.tw」，以確認你是本人。</p>
        </div>
        <Field id="displayName" label="顯示名稱" maxLength={50} autoComplete="nickname" />
        <Field id="telNo" label="電話" type="tel" maxLength={20} autoComplete="tel" />
        <label className="flex items-start gap-2 text-sm leading-snug">
          {/* required: the browser won't submit until it is checked (the server checks too) */}
          <input type="checkbox" name="acceptTerms" required className="mt-0.5 size-4 shrink-0 accent-primary" />
          <span>
            我已閱讀並同意{" "}
            <Link to="/terms" target="_blank" rel="noopener" className="font-medium text-foreground underline underline-offset-4">
              服務條款
            </Link>
          </span>
        </label>
        <Button type="submit" className="w-full" disabled={pending}>
          註冊
        </Button>
      </form>
    </AuthCard>
  );
}

/** Asks for a set-password link (forgot password, or the registration mail expired). */
export function ForgotPassword() {
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email")).trim();
    setPending(true);
    const { error } = await authClient.requestPasswordReset({ email, redirectTo: "/set-password" });
    setPending(false);
    if (error) return toast.error(error.message ?? "寄送失敗");
    setSent(true);
  };
  return (
    <AuthCard title="忘記密碼" description="輸入臺大信箱，我們會寄送設定密碼的連結" footer={<Link to="/sign-in" className="text-foreground underline">回到登入</Link>}>
      {sent ? (
        <p className="text-sm">若此信箱已註冊，設定密碼的連結已寄出，請到信箱查看（一小時內有效）。</p>
      ) : (
        <form className="space-y-4" onSubmit={submit}>
          <Field id="email" label="Email" type="email" placeholder="b13705017@ntu.edu.tw" autoComplete="email" />
          <Button type="submit" className="w-full" disabled={pending}>
            寄送連結
          </Button>
        </form>
      )}
    </AuthCard>
  );
}

/** Landing page of the mailed link (?token=…): sets the password, which also verifies the account. */
export function SetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token");
  const [pending, setPending] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get("password"));
    if (password !== String(f.get("confirm"))) return toast.error("兩次輸入的密碼不一致");
    setPending(true);
    const { error } = await authClient.resetPassword({ newPassword: password, token: token! });
    setPending(false);
    if (error) return toast.error(error.message ?? "設定失敗，連結可能已過期");
    toast.success("密碼已設定，請登入");
    navigate("/sign-in");
  };
  if (!token || params.get("error")) {
    return (
      <AuthCard title="連結無效或已過期" description="請重新申請設定密碼的連結" footer={<Link to="/forgot-password" className="text-foreground underline">重新寄送</Link>}>
        <p className="text-sm text-muted-foreground">設定密碼的連結只能使用一次，且一小時內有效。</p>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="設定密碼" description="設定後即可用臺大信箱登入" footer={<Link to="/sign-in" className="text-foreground underline">回到登入</Link>}>
      <form className="space-y-4" onSubmit={submit}>
        <Field id="password" label="新密碼（至少 8 碼）" type="password" minLength={8} autoComplete="new-password" />
        <Field id="confirm" label="再輸入一次" type="password" minLength={8} autoComplete="new-password" />
        <Button type="submit" className="w-full" disabled={pending}>
          設定密碼
        </Button>
      </form>
    </AuthCard>
  );
}
