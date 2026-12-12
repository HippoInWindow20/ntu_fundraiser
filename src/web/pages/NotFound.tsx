import { Link } from "react-router";
import { Button } from "@/components/ui/button";

export function NotFound() {
  return (
    <div className="flex flex-col items-center gap-3 py-24">
      <p className="text-5xl font-bold text-muted-foreground">404</p>
      <p className="text-muted-foreground">找不到這個頁面</p>
      <Button asChild variant="outline">
        <Link to="/">回到首頁</Link>
      </Button>
    </div>
  );
}
