import { AlertCircle, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";

export function Loading() {
  return (
    <div className="flex justify-center py-16 text-muted-foreground">
      <Loader2 className="animate-spin" />
    </div>
  );
}

export function ErrorState({ error }: { error: Error }) {
  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground">
      <AlertCircle className="text-destructive" />
      <p>{error.message}</p>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">{children}</div>;
}

export function SignInRequired() {
  return (
    <div className="flex flex-col items-center gap-3 py-16">
      <p className="text-muted-foreground">請先登入</p>
      <Button asChild>
        <Link to="/sign-in">登入</Link>
      </Button>
    </div>
  );
}

export function PageTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold tracking-tight">{children}</h1>
      {actions}
    </div>
  );
}
