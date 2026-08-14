"use client";

import { useEffect, useState } from "react";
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
import { activateCloudMode, setCloudAuthHandler } from "@/lib/sync/cloud-runtime";
import { fetchDataStatus } from "@/lib/sync/client";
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

  useEffect(() => {
    let cancelled = false;

    setCloudAuthHandler(() => {
      toast.error("接口认证失效，请到设置重新解锁");
    });

    const boot = async () => {
      try {
        await waitForSettingsHydration();
        if (cancelled) return;

        const cloudEnabled = useSettingsStore.getState().cloudDataEnabled;
        setCloudBoot(cloudEnabled);
        if (cloudEnabled) {
          await fetchDataStatus();
          if (cancelled) return;
          activateCloudMode();
          setBootError(null);
          setNeedsUnlock(false);
          setReady(true);
          return;
        }

        setDataSourceMode("local");
        await getDb().open();
        await migrateFlatTagNames();
        await seedIfEmpty();
        if (cancelled) return;
        setReady(true);
      } catch (error) {
        console.error(error);
        if (cancelled) return;
        const message = error instanceof Error ? error.message : "初始化失败";
        if (message === "SITE_ACCESS_REQUIRED") {
          setNeedsUnlock(true);
          setBootError("云端数据需要先解锁站点接口。");
        } else {
          setNeedsUnlock(false);
          setBootError(message);
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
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
      toast.success("已解锁，正在进入云端模式…");
      setBootError(null);
      setNeedsUnlock(false);
      setReady(false);
      await fetchDataStatus();
      activateCloudMode();
      setReady(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "解锁失败");
      setNeedsUnlock(true);
      setBootError("云端数据需要先解锁站点接口。");
    } finally {
      setUnlockBusy(false);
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
            <Button disabled={unlockBusy} onClick={() => void handleUnlockAndRetry()}>
              {unlockBusy ? <Spinner /> : null}
              {unlockBusy ? "解锁中…" : "解锁并进入云端"}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <Spinner className="h-6 w-6" />
        <p>{cloudBoot ? "正在连接云端…" : "正在初始化本地数据库…"}</p>
      </div>
    );
  }

  return <>{children}</>;
}
