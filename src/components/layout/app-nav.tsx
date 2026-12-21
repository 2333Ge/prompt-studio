"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Braces,
  Cloud,
  CloudOff,
  FolderTree,
  Home,
  Lock,
  Menu,
  Moon,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
  Tags,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePrivacyStore, useSettingsStore } from "@/lib/stores";
import { getDataSourceMode } from "@/lib/repositories";
import { syncNow, useSyncStore } from "@/lib/sync/engine";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const navItems = [
  { href: "/prompts", label: "Prompts", icon: Sparkles },
  { href: "/dashboard", label: "Dashboard", icon: Home, cloudOnly: true },
  { href: "/categories", label: "Categories", icon: FolderTree },
  { href: "/tags", label: "Tags", icon: Tags },
  { href: "/variables", label: "Variables", icon: Braces },
  { href: "/settings", label: "Settings", icon: Settings },
];

function isNavActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function SyncStatusButton() {
  const router = useRouter();
  const status = useSyncStore((state) => state.status);
  const pendingCount = useSyncStore((state) => state.pendingCount);
  const lastError = useSyncStore((state) => state.lastError);

  const handleClick = () => {
    if (status === "auth_required") {
      router.push("/settings");
      return;
    }
    void syncNow().catch((error) => {
      if (error instanceof Error && error.message !== "SITE_ACCESS_REQUIRED") {
        toast.error(error.message);
      }
    });
  };

  let label = "已同步";
  let icon = <Cloud className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />;
  if (status === "syncing") {
    label = "同步中…";
    icon = <RefreshCw className="h-4 w-4 animate-spin text-muted-foreground" />;
  } else if (status === "offline") {
    label = pendingCount > 0 ? `离线（待同步 ${pendingCount}）` : "离线";
    icon = <CloudOff className="h-4 w-4 text-muted-foreground" />;
  } else if (status === "auth_required") {
    label = "点击前往解锁同步";
    icon = <Lock className="h-4 w-4 text-amber-500" />;
  } else if (status === "error") {
    label = lastError ? `同步失败：${lastError}` : "同步失败，点击重试";
    icon = <CloudOff className="h-4 w-4 text-destructive" />;
  } else if (pendingCount > 0) {
    label = `待同步 ${pendingCount} 条`;
    icon = <RefreshCw className="h-4 w-4 text-amber-500" />;
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-8 gap-1.5 px-2 text-xs text-muted-foreground"
      onClick={handleClick}
      title={label}
      aria-label={label}
    >
      {icon}
      {pendingCount > 0 && status !== "syncing" ? (
        <span className="tabular-nums">{pendingCount}</span>
      ) : null}
    </Button>
  );
}

export function AppNav() {
  const pathname = usePathname();
  const { theme, setTheme } = useTheme();
  const { privacyModeEnabled, registerSecretTap, disablePrivacyMode } = usePrivacyStore();
  const cloudDataEnabled = useSettingsStore((state) => state.cloudDataEnabled);
  const cloudActive = cloudDataEnabled || getDataSourceMode() === "cloud";
  const visibleNavItems = navItems.filter((item) => !item.cloudOnly || cloudActive);

  return (
    <header className="flex h-14 items-center justify-between border-b px-4">
      <div className="flex items-center gap-2 md:gap-6">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="md:hidden" aria-label="打开导航">
              <Menu className="h-5 w-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(pathname, item.href);
              return (
                <DropdownMenuItem key={item.href} asChild>
                  <Link
                    href={item.href}
                    className={cn(active && "bg-accent text-accent-foreground")}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        <button
          type="button"
          className="flex items-center gap-2 font-semibold"
          onClick={registerSecretTap}
          aria-label="Prompt Studio"
        >
          <Sparkles className="h-5 w-5" />
          Prompt Studio
        </button>
        <nav className="hidden items-center gap-1 md:flex">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = isNavActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent",
                  active && "bg-accent text-accent-foreground",
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
      <div className="flex items-center gap-2">
        {cloudActive ? <SyncStatusButton /> : null}
        {privacyModeEnabled && (
          <button
            type="button"
            onClick={disablePrivacyMode}
            className="rounded-full bg-primary px-2 py-1 text-xs text-primary-foreground transition-opacity hover:opacity-80"
          >
            隐私模式
          </button>
        )}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          aria-label="Toggle theme"
        >
          <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
          <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
        </Button>
      </div>
    </header>
  );
}
