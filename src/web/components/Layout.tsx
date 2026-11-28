import { useQueryClient } from "@tanstack/react-query";
import { Coins, HandHeart, LayoutDashboard, LogOut, Megaphone, Plus, Settings, Shield } from "lucide-react";
import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { UserAvatar } from "@/components/UserAvatar";
import { authClient, signOut } from "@/lib/auth-client";
import { toast } from "sonner";
import { credits } from "@/lib/format";
import { useMe } from "@/lib/hooks";
import { cn } from "@/lib/utils";

export function Layout() {
  const { me, isPending } = useMe();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const navClass = ({ isActive }: { isActive: boolean }) =>
    cn("text-sm font-medium transition-colors hover:text-foreground", isActive ? "text-foreground" : "text-muted-foreground");

  return (
    <div className="flex min-h-svh flex-col">
      <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link to="/" className="flex items-center gap-2 font-bold tracking-tight">
            <span className="rounded-md bg-primary px-1.5 py-0.5 text-primary-foreground">NTU</span>
            <span>FUN</span>
          </Link>
          <nav className="hidden items-center gap-4 sm:flex">
            <NavLink to="/" end className={navClass}>
              探索募資
            </NavLink>
            {me && (
              <NavLink to="/me/fundraisers" className={navClass}>
                我的募資
              </NavLink>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {me ? (
              <>
                <Button asChild size="sm" variant="outline" className="hidden sm:inline-flex">
                  <Link to="/fundraisers/new">
                    <Plus /> 發起募資
                  </Link>
                </Button>
                <Button asChild size="sm" variant="ghost">
                  <Link to="/wallet" title="點數錢包">
                    <Coins className="text-primary" />
                    <span className="tabular-nums">{credits(me.account_balance)}</span>
                  </Link>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <UserAvatar name={me.display_name} src={me.pfp_url} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuLabel>
                      <div className="truncate">{me.display_name}</div>
                      <div className="truncate text-xs font-normal text-muted-foreground">{me.student_id}</div>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => navigate("/fundraisers/new")}>
                      <Plus /> 發起募資
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => navigate("/me/fundraisers")}>
                      <Megaphone /> 我的募資
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => navigate("/me/donations")}>
                      <HandHeart /> 我的贊助
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => navigate("/wallet")}>
                      <Coins /> 點數錢包
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => navigate("/account")}>
                      <Settings /> 帳號設定
                    </DropdownMenuItem>
                    {me.role === "admin" && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => navigate("/admin")}>
                          <Shield /> 管理後台
                        </DropdownMenuItem>
                      </>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={async () => {
                        await signOut();
                        qc.clear();
                        navigate("/");
                      }}
                    >
                      <LogOut /> 登出
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : (
              !isPending && (
                <>
                  <Button asChild size="sm" variant="ghost">
                    <Link to="/sign-in">登入</Link>
                  </Button>
                  <Button asChild size="sm">
                    <Link to="/sign-up">註冊</Link>
                  </Button>
                </>
              )
            )}
          </div>
        </div>
      </header>
      {me && !me.email_verified && (
        <div className="border-b bg-accent">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm">
            <span>請到 {me.email} 收信完成驗證，驗證後才會收到學期點數。</span>
            <button
              className="font-medium underline underline-offset-2"
              onClick={async () => {
                const { error } = await authClient.sendVerificationEmail({ email: me.email, callbackURL: "/wallet?verified=1" });
                if (error) toast.error(error.message ?? "寄送失敗");
                else toast.success("已重新寄出驗證信");
              }}
            >
              重新寄送
            </button>
          </div>
        </div>
      )}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Outlet />
      </main>
      <footer className="border-t py-6 text-center text-xs text-muted-foreground">
        <LayoutDashboard className="mr-1 inline size-3" />
        NTU FUN · 115-1 資料庫管理 期末專案 Group 15
      </footer>
    </div>
  );
}
