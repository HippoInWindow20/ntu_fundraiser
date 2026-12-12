import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

export function UserAvatar({ name, src, className }: { name: string; src?: string | null; className?: string }) {
  return (
    <Avatar className={cn("size-8", className)}>
      {src && <AvatarImage src={src} alt={name} />}
      <AvatarFallback className="bg-accent text-xs">{name?.slice(0, 1) ?? "?"}</AvatarFallback>
    </Avatar>
  );
}
