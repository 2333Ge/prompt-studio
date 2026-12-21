"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { unlockSiteAccess } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { migrateFlatTagNames } from "@/lib/db/migrate-tags";
import { setDataSourceMode } from "@/lib/repositories/active";
import { seedIfEmpty } from "@/lib/seed";
import { useSettingsStore } from "@/lib/stores";
import {
  activateCloudMode,
  setCloudAuthHandler,
  switchToOfflineLocal,
} from "@/lib/sync/cloud-runtime";
import {
  hasLocalSyncCursor,
  loadSyncMetaIntoStore,
  startAutoSyncListeners,
  syncNow,
} from "@/lib/sync/engine";
import { toast } from "sonner";

async function waitForSettingsHydration() {
  const api = useSettingsStore.persist;
  if (api.hasHydrated()) return;
  await new Promise<void>((resolve) => {
    const unsub = api.onFinishHydration(() => {
      unsub();
      resolve();
    });
  });
}

export function DbProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [cloudBoot, setCloudBoot] = useState(false);
  const [password, setPassword] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [offlineBusy, setOfflineBusy] = useState(false);
  const switchingOffline = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let stopAutoSync: (() => void) | null = null;

    setCloudAuthHandler(() => {
      if (switchingOffline.current) return;
      toast.error("云同步认证失效", {
        description: "可到设置重新解锁，或切换到纯本地模式（本机数据已完整保留）",
        duration: 12000,
        action: {
          label: "切换到本地",
          onClick: () => {
            if (switchingOffline.current) return;
            switchingOffline.current = true;
            toast.message("正在切换到本地模式…");
            void switchToOfflineLocal()
              .catch((error) => {
                toast.error(error instanceof Error ? error.message : "切换失败");
              })
              .finally(() => {
                switchingOffline.current = false;
              });
          },
        },
      });
    });

    const boot = async () => {
      try {
        await waitForSettingsHydration();
        if (cancelled) return;

        // Local-first: open IndexedDB immediately (~5-10ms).
        await getDb().open();
        await migrateFlatTagNames();
        if (cancelled) return;

        const cloudEnabled = useSettingsStore.getState().cloudDataEnabled;
        setCloudBoot(cloudEnabled);
        if (cloudEnabled) {
          activateCloudMode();
          await loadSyncMetaIntoStore();
          stopAutoSync = startAutoSyncListeners();

          const hasCursor = await hasLocalSyncCursor();
          if (hasCursor) {
            // Returning user: unblock UI instantly, sync deltas in background!
            setBootError(null);
            setNeedsUnlock(false);
            setReady(true);
            void syncNow().catch(() => {
              // Status pill + toast handle auth/network issues without blocking UI.
            });
            return;
          }

          // First-time cloud setup on this browser: run one initial snapshot pull.
          await syncNow({ forceFull: true });
          if (cancelled) return;
          setBootError(null);
          setNeedsUnlock(false);
          setReady(true);
          return;
        }

        setDataSourceMode("local");
        await seedIfEmpty();
        if (cancelled) return;
        setReady(true);
      } catch (error) {
        console.error(error);
        if (cancelled) return;
        const message = error instanceof Error ? error.message : "初始化失败";
        if (message === "SITE_ACCESS_REQUIRED") {
          setNeedsUnlock(true);
          setBootError("首次启用云同步需要先解锁站点接口。");
        } else {
          setNeedsUnlock(false);
          setBootError(message);
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
      stopAutoSync?.();
      setCloudAuthHandler(null);
    };
  }, []);

  const handleUnlockAndRetry = async () => {
    if (!password.trim()) {
      toast.error("请输入站点访问密码");
      return;
    }
    setUnlockBusy(true);
    try {
      await unlockSiteAccess(password.trim());
      setPassword("");
      toast.success("接口已解锁，正在同步数据…");
      setBootError(null);
      setNeedsUnlock(false);
      setReady(false);
      activateCloudMode();
      await syncNow({ forceFull: true });
      setReady(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "解锁失败");
      setNeedsUnlock(true);
      setBootError("首次启用云同步需要先解锁站点接口。");
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleUseLocalOffline = async () => {
    setOfflineBusy(true);
    try {
      await switchToOfflineLocal();
      setBootError(null);
      setNeedsUnlock(false);
      setCloudBoot(false);
      setReady(true);
      toast.success("已切换到本地模式");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "切换失败");
    } finally {
      setOfflineBusy(false);
    }
  };

  if (bootError) {
    return (
      <div className="mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-sm text-muted-foreground">{bootError}</p>
        {needsUnlock ? (
          <div className="flex w-full flex-col gap-3 text-left">
            <div className="space-y-2">
              <Label htmlFor="boot-site-password">访问密码</Label>
              <Input
                id="boot-site-password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void handleUnlockAndRetry();
                }}
                placeholder="SITE_ACCESS_PASSWORD"
              />
            </div>
            <Button disabled={unlockBusy || offlineBusy} onClick={() => void handleUnlockAndRetry()}>
              {unlockBusy ? <Spinner /> : null}
              {unlockBusy ? "解锁中…" : "解锁并同步云端"}
            </Button>
            <Button
              variant="outline"
              disabled={unlockBusy || offlineBusy}
              onClick={() => void handleUseLocalOffline()}
            >
              {offlineBusy ? <Spinner /> : null}
              {offlineBusy ? "切换中…" : "使用本地数据继续"}
            </Button>
            <p className="text-xs text-muted-foreground">
              本地模式直接读写本机 IndexedDB；解锁后将在后台自动与 Neon 增量同步。
            </p>
          </div>
        ) : null}
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <Spinner className="h-6 w-6" />
        <p>{cloudBoot ? "正在首次同步云端数据…" : "正在打开本地数据库…"}</p>
      </div>
    );
  }

  return <>{children}</>;
}
