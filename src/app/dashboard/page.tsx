"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Cloud, Database, ImageIcon, Plus } from "lucide-react";
import { QuotaBar } from "@/components/dashboard/quota-bar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { fetchSiteAccessStatus, type SiteAccessStatus } from "@/lib/auth";
import { fetchOpsStatus, type OpsStatus } from "@/lib/ops/client";
import { COLLECTION_LABELS, NEON_FREE_STORAGE_BYTES, R2_FREE_STORAGE_BYTES } from "@/lib/ops/quotas";
import { getDataSourceMode, promptRepository } from "@/lib/repositories";
import { getEnvApiKey } from "@/lib/siliconflow/models";
import { usePrivacyStore, useSettingsStore } from "@/lib/stores";
import { formatBytes, formatDate } from "@/lib/utils";

export default function DashboardPage() {
  const router = useRouter();
  const cloudDataEnabled = useSettingsStore((state) => state.cloudDataEnabled);
  const siliconflowApiKey = useSettingsStore((state) => state.siliconflowApiKey);
  const privacyModeEnabled = usePrivacyStore((state) => state.privacyModeEnabled);
  const cloudActive = cloudDataEnabled || getDataSourceMode() === "cloud";
  const [creating, setCreating] = useState(false);
  const [ops, setOps] = useState<OpsStatus | null>(null);
  const [opsError, setOpsError] = useState<string | null>(null);
  const [opsLoading, setOpsLoading] = useState(false);
  const [siteAccess, setSiteAccess] = useState<SiteAccessStatus | null>(null);
  const apiKeyConfigured = Boolean(siliconflowApiKey || getEnvApiKey());

  useEffect(() => {
    if (!cloudActive) {
      router.replace("/prompts");
      return;
    }
    let cancelled = false;
    setOpsLoading(true);
    setOpsError(null);
    void Promise.all([fetchOpsStatus(), fetchSiteAccessStatus()])
      .then(([status, access]) => {
        if (cancelled) return;
        setOps(status);
        setSiteAccess(access);
      })
      .catch((error) => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : "读取占用失败";
        setOpsError(message);
        void fetchSiteAccessStatus().then((access) => {
          if (!cancelled) setSiteAccess(access);
        });
      })
      .finally(() => {
        if (!cancelled) setOpsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cloudActive, router]);

  if (!cloudActive) return null;

  const handleCreate = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const prompt = await promptRepository.create({ title: "未命名 Prompt" });
      router.push(`/prompts/${prompt.id}`);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Dashboard</h1>
          <p className="text-sm text-muted-foreground">免费额度自查</p>
        </div>
        <Button onClick={() => void handleCreate()} disabled={creating}>
          {creating ? <Spinner /> : <Plus className="h-4 w-4" />}
          {creating ? "创建中…" : "新建 Prompt"}
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <DatabaseCard status={ops?.database} loading={opsLoading} error={opsError} />
        <MediaCard status={ops?.media} loading={opsLoading} error={opsError} />
        <RuntimeCard
          cloudActive={cloudActive}
          siteAccess={siteAccess}
          apiKeyConfigured={apiKeyConfigured}
          privacyModeEnabled={privacyModeEnabled}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        本页为即时 SQL 逻辑体积。Neon 控制台 Storage 可能延迟约 1 小时，且可能含 History/WAL。CU 时长、公网流量、R2
        操作次数请到{" "}
        <a
          className="underline underline-offset-2 hover:text-foreground"
          href="https://console.neon.tech"
          target="_blank"
          rel="noreferrer"
        >
          Neon
        </a>{" "}
        /{" "}
        <a
          className="underline underline-offset-2 hover:text-foreground"
          href="https://dash.cloudflare.com"
          target="_blank"
          rel="noreferrer"
        >
          Cloudflare
        </a>{" "}
        控制台查看。
        {ops?.fetchedAt ? ` 数据于 ${formatDate(ops.fetchedAt)} 读取，缓存约 10 分钟。` : null}
      </p>
    </div>
  );
}

function DatabaseCard({
  status,
  loading,
  error,
}: {
  status: OpsStatus["database"] | undefined;
  loading: boolean;
  error: string | null;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Database className="h-4 w-4" />
          Neon 数据库
        </CardTitle>
        <CardDescription>对照 Free 0.5 GB / 项目（全部库逻辑体积）</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <UsageSkeleton />
        ) : error === "SITE_ACCESS_REQUIRED" ? (
          <LockedHint />
        ) : error && !status ? (
          <p className="text-sm text-muted-foreground">{error}</p>
        ) : !status || !status.configured ? (
          <p className="text-sm text-muted-foreground">未配置 DATABASE_URL</p>
        ) : "error" in status ? (
          <p className="text-sm text-muted-foreground">{status.error}</p>
        ) : (
          <>
            <QuotaBar
              usedBytes={status.allDbBytes}
              limitBytes={NEON_FREE_STORAGE_BYTES}
              unit="gb"
            />
            <p className="text-xs text-muted-foreground">
              当前库 {formatBytes(status.currentDbBytes)} · 业务表 {formatBytes(status.tableBytes)}
              {status.updatedAt ? ` · 上次写入 ${formatDate(status.updatedAt)}` : ""}
            </p>
            <p className="text-xs text-muted-foreground">下列 JSON 正文（不含索引/系统表）</p>
            <ul className="space-y-1.5 text-sm">
              {status.collections.map((item) => (
                <li key={item.name} className="flex items-center justify-between gap-2">
                  <span>
                    {COLLECTION_LABELS[item.name]}
                    <span className="ml-2 text-muted-foreground">{item.count}</span>
                  </span>
                  <span className="text-muted-foreground">{formatBytes(item.jsonBytes)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function MediaCard({
  status,
  loading,
  error,
}: {
  status: OpsStatus["media"] | undefined;
  loading: boolean;
  error: string | null;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ImageIcon className="h-4 w-4" />
          Cloudflare R2
        </CardTitle>
        <CardDescription>对照 Free 10 GB · prompt-studio/ 前缀</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <UsageSkeleton />
        ) : error === "SITE_ACCESS_REQUIRED" ? (
          <LockedHint />
        ) : error && !status ? (
          <p className="text-sm text-muted-foreground">{error}</p>
        ) : !status || !status.configured ? (
          <p className="text-sm text-muted-foreground">未配置 R2 图床</p>
        ) : "error" in status ? (
          <p className="text-sm text-muted-foreground">{status.error}</p>
        ) : (
          <>
            <QuotaBar usedBytes={status.totalBytes} limitBytes={R2_FREE_STORAGE_BYTES} />
            <p className="text-sm text-muted-foreground">{status.objectCount} 个对象</p>
            <p className="text-sm text-muted-foreground">
              近 7 天新增 {status.last7Days.objectCount} 个 · {formatBytes(status.last7Days.bytes)}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function RuntimeCard({
  cloudActive,
  siteAccess,
  apiKeyConfigured,
  privacyModeEnabled,
}: {
  cloudActive: boolean;
  siteAccess: SiteAccessStatus | null;
  apiKeyConfigured: boolean;
  privacyModeEnabled: boolean;
}) {
  const siteLabel = !siteAccess
    ? "读取中…"
    : !siteAccess.protectionEnabled
      ? "未启用"
      : siteAccess.unlocked
        ? "未锁定"
        : "已锁定";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Cloud className="h-4 w-4" />
          运行时
        </CardTitle>
        <CardDescription>本机状态，配置请到 Settings</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <StatusRow label="数据源" value={cloudActive ? "云端" : "本地"} />
        <StatusRow label="站点锁" value={siteLabel} />
        <StatusRow label="硅基流动 Key" value={apiKeyConfigured ? "已配置" : "未配置"} />
        <StatusRow label="隐私模式" value={privacyModeEnabled ? "开" : "关"} />
        <Button asChild variant="outline" size="sm">
          <Link href="/settings">打开 Settings</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

function StatusRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  );
}

function LockedHint() {
  return (
    <p className="text-sm text-muted-foreground">
      接口未解锁。
      <Link href="/settings" className="ml-1 underline underline-offset-2 hover:text-foreground">
        前往 Settings 解锁
      </Link>
    </p>
  );
}

function UsageSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-2 w-full" />
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
    </div>
  );
}
