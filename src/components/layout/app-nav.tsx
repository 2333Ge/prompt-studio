"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Braces, FolderTree, Home, Menu, Moon, Settings, Sparkles, Sun, Tags } from "lucide-react";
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
import { cn } from "@/lib/utils";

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
