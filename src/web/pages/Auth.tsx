import { useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { post } from "@/lib/api";
import { authClient, signIn } from "@/lib/auth-client";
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

const OTP_ERRORS: Record<string, string> = {
  INVALID_OTP: "驗證碼錯誤",
  OTP_EXPIRED: "驗證碼已過期，請重新寄送",
  TOO_MANY_ATTEMPTS: "錯誤次數過多，請重新寄送驗證碼",
};
const RESEND_COOLDOWN = 60;

const passkeySupported = () => typeof window !== "undefined" && "PublicKeyCredential" in window;

/** Mails a sign-in code; for an address with no account the server answers the same but sends nothing. */
async function sendCode(email: string) {
  const { error } = await authClient.emailOtp.sendVerificationOtp({ email, type: "sign-in" });
  if (error) toast.error(error.message ?? "寄送驗證碼失敗");
  return !error;
}

/** After signing in: refresh everything and go home. A code sign-in also suggests adding a passkey. */
function useAfterSignIn() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  return async (withCode: boolean) => {
    qc.invalidateQueries();
    navigate("/");
    if (!withCode || !passkeySupported()) return;
    const { data } = await authClient.passkey.listUserPasskeys();
    if (data?.length === 0) {
      toast("下次想免收信登入嗎？", {
        description: "新增通行金鑰後，可用指紋、臉部辨識或螢幕鎖登入。",
        action: { label: "新增通行金鑰", onClick: () => navigate("/account") },
        duration: 10_000,
      });
    }
  };
}

/** Second step of signing in or registering: the 6-digit code mailed to `email`. */
function OtpForm({ email }: { email: string }) {
  const afterSignIn = useAfterSignIn();
  const [otp, setOtp] = useState("");
  const [pending, setPending] = useState(false);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const verify = async (code: string) => {
    setPending(true);
    const { error } = await signIn.emailOtp({ email, otp: code });
    setPending(false);
    if (error) {
      setOtp("");
      return toast.error((error.code && OTP_ERRORS[error.code]) ?? error.message ?? "登入失敗");
    }
    await afterSignIn(true);
  };
  const resend = async () => {
    if (await sendCode(email)) {
      setCooldown(RESEND_COOLDOWN);
      toast.success("已重新寄送驗證碼");
    }
  };
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (otp.length === 6) verify(otp);
      }}
    >
      <p className="text-sm leading-relaxed">
        驗證碼已寄到 <span className="font-medium">{email}</span>，5 分鐘內有效。
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="otp">6 位數驗證碼</Label>
        <Input
          id="otp"
          name="otp"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          autoFocus
          required
          className="text-center font-mono text-lg tracking-[0.5em]"
          value={otp}
          disabled={pending}
          onChange={(e) => {
            const code = e.target.value.replace(/\D/g, "").slice(0, 6);
            setOtp(code);
            if (code.length === 6) verify(code);
          }}
        />
      </div>
      <Button type="submit" className="w-full" disabled={pending || otp.length !== 6}>
        登入
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        沒收到信？請檢查垃圾郵件，或{" "}
        <button type="button" className="underline underline-offset-2 disabled:no-underline disabled:opacity-60" disabled={cooldown > 0} onClick={resend}>
          {cooldown > 0 ? `${cooldown} 秒後可重新寄送` : "重新寄送"}
        </button>
      </p>
    </form>
  );
}

export function SignIn() {
  const afterSignIn = useAfterSignIn();
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  // Passkey autofill (conditional UI): the browser offers saved passkeys in the email field's
  // suggestions. Starting another passkey request (the button) aborts this one.
  useEffect(() => {
    if (!passkeySupported() || !PublicKeyCredential.isConditionalMediationAvailable) return;
    PublicKeyCredential.isConditionalMediationAvailable().then(async (available) => {
      if (!available) return;
      const { error } = await signIn.passkey({ autoFill: true });
      if (!error) await afterSignIn(false);
    });
  }, []);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // A bare student ID is accepted too.
    const input = String(new FormData(e.currentTarget).get("email")).trim().toLowerCase();
    const email = STUDENT_ID_RE.test(input) ? ntuEmail(input) : input;
    setPending(true);
    const sent = await sendCode(email);
    setPending(false);
    if (sent) setSentTo(email);
  };
  const withPasskey = async () => {
    const { error } = await signIn.passkey();
    if (error) {
      if ("code" in error && error.code === "AUTH_CANCELLED") return;
      return toast.error(error.message ?? "通行金鑰登入失敗");
    }
    await afterSignIn(false);
  };

  return (
    <AuthCard
      title="登入 NTU FUN"
      description={sentTo ? "輸入信箱收到的驗證碼" : "使用臺大信箱（學號@ntu.edu.tw）收取驗證碼，或使用通行金鑰登入"}
      footer={
        sentTo ? (
          <button type="button" className="text-foreground underline" onClick={() => setSentTo(null)}>
            改用其他信箱
          </button>
        ) : (
          <span>
            還沒有帳號？<Link to="/sign-up" className="text-foreground underline">註冊</Link>
          </span>
        )
      }
    >
      {sentTo ? (
        <OtpForm email={sentTo} />
      ) : (
        <div className="space-y-4">
          <form className="space-y-4" onSubmit={submit}>
            <Field id="email" label="臺大信箱或學號" placeholder="b13705017@ntu.edu.tw" autoComplete="username webauthn" />
            <Button type="submit" className="w-full" disabled={pending}>
              寄送驗證碼
            </Button>
          </form>
          {passkeySupported() && (
            <>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" />或<span className="h-px flex-1 bg-border" />
              </div>
              <Button type="button" variant="outline" className="w-full" onClick={withPasskey}>
                <KeyRound />
                使用通行金鑰登入
              </Button>
            </>
          )}
        </div>
      )}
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
      <AuthCard title="請到臺大信箱收信" description="最後一步：輸入驗證碼完成註冊" footer={<Link to="/sign-in" className="text-foreground underline">前往登入</Link>}>
        <OtpForm email={sentTo} />
        <p className="mt-4 text-xs text-muted-foreground">若這個學號先前已註冊，輸入驗證碼後會直接登入原本的帳號，個人資料不會變更。</p>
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
          <p className="text-xs text-muted-foreground">我們會寄送驗證碼到「學號@ntu.edu.tw」，以確認你是本人。</p>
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
