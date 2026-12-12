import { useQueryClient } from "@tanstack/react-query";
import { Coins, HandHeart, LayoutDashboard, LogOut, Megaphone, Plus, Settings, Shield } from "lucide-react";
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UserAvatar } from "@/components/UserAvatar";
import { signOut } from "@/lib/auth-client";
import { credits } from "@/lib/format";
import { useMe } from "@/lib/hooks";
import logo from "@/assets/logo.png";
import { cn } from "@/lib/utils";
import { ADMIN_SECTIONS, adminSection } from "@/pages/admin/sections";

export function Layout() {
  const { me, isPending } = useMe();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  // In the admin back office the header nav lists its sections instead of the site pages.
  const inAdmin = pathname === "/admin" && me?.role === "admin";
  const adminTab = adminSection(params.get("tab"));
  // The create button floats over every page except the ones that are already forms, and the admin back office.
  const showCreateFab = !!me && pathname !== "/fundraisers/new" && !pathname.endsWith("/manage") && pathname !== "/admin";

  const navClass = ({ isActive }: { isActive: boolean }) =>
    cn("text-sm font-medium transition-colors hover:text-foreground", isActive ? "text-foreground" : "text-muted-foreground");

  return (
    <div className="flex min-h-svh flex-col">
      <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link to="/" className="flex shrink-0 items-center">
            <img src={logo} alt="NTU FUN" width={750} height={250} className="h-10 w-auto" />
          </Link>
          <nav className="hidden items-center gap-4 sm:flex">
            {inAdmin ? (
              ADMIN_SECTIONS.map((s) => (
                <Link
                  key={s.value}
                  to={`/admin?tab=${s.value}`}
                  aria-current={s.value === adminTab ? "page" : undefined}
                  className={navClass({ isActive: s.value === adminTab })}
                >
                  {s.label}
                </Link>
              ))
            ) : (
              <>
                <NavLink to="/" end className={navClass}>
                  探索募資
                </NavLink>
                {me && (
                  <NavLink to="/me/fundraisers" className={navClass}>
                    我的募資
                  </NavLink>
                )}
              </>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            {me ? (
              <>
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
      <main className={cn("mx-auto w-full max-w-6xl flex-1 px-4 py-6", showCreateFab && "pb-28")}>
        <Outlet />
      </main>
      {showCreateFab && (
        <Link
          to="/fundraisers/new"
          className="fixed right-5 bottom-5 z-40 inline-flex h-14 items-center gap-2 rounded-full bg-primary px-6 text-base font-bold text-primary-foreground shadow-lg shadow-primary/30 transition hover:-translate-y-0.5 hover:bg-primary/90 hover:shadow-xl focus-visible:ring-4 focus-visible:ring-ring/50 focus-visible:outline-none sm:right-8 sm:bottom-8"
        >
          <Plus className="size-6" strokeWidth={2.5} />
          發起募資
        </Link>
      )}
      <footer className="space-y-2 border-t py-6 text-center text-xs text-muted-foreground">
        <nav>
          <Link to="/terms" className="underline-offset-4 hover:text-foreground hover:underline">
            服務條款
          </Link>
        </nav>
        <p>© NTU FUN Team All Rights Reserved 2026.</p>
      </footer>
    </div>
  );
}
