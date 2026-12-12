import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme, type ThemeChoice } from "@/lib/theme";

const NEXT: Record<ThemeChoice, ThemeChoice> = { system: "light", light: "dark", dark: "system" };
const LABEL: Record<ThemeChoice, string> = { system: "跟隨系統", light: "淺色", dark: "深色" };
const ICON = { system: Monitor, light: Sun, dark: Moon } as const;

/** Header button cycling 跟隨系統 → 淺色 → 深色; the icon shows the current choice. */
export function ThemeToggle() {
  const { choice, setTheme } = useTheme();
  const Icon = ICON[choice];
  const label = `外觀：${LABEL[choice]}（點擊切換為${LABEL[NEXT[choice]]}）`;
  return (
    <Button variant="ghost" size="icon" className="size-8" title={label} aria-label={label} onClick={() => setTheme(NEXT[choice])}>
      <Icon />
    </Button>
  );
}
