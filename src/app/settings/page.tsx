"use client";

import { useEffect, useRef, useState } from "react";
import { Cloud, Download, Lock, Shield, ShieldOff, Unlock, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  fetchSiteAccessStatus,
  lockSiteAccess,
  unlockSiteAccess,
  type SiteAccessStatus,
} from "@/lib/auth";
import { getDataSourceMode, importExportRepository } from "@/lib/repositories";
import { getEnvApiKey, resolveTextModel, TEXT_MODELS } from "@/lib/siliconflow/models";
import { usePrivacyStore, useSettingsStore } from "@/lib/stores";
import {
  deactivateCloudModeToLocal,
  enableCloudSyncRuntime,
  switchToOfflineLocal,
} from "@/lib/sync/cloud-runtime";
import { fetchDataStatus, importDataBundle, type DataStatus } from "@/lib/sync/client";
import { syncNow, useSyncStore } from "@/lib/sync/engine";
import { bundleHasData, emptyExportBundle } from "@/lib/sync/bundle";
import type { ExportBundle, ImportConflictStrategy } from "@/types";
import { toast } from "sonner";

function statusHasData(status: DataStatus) {
  return (
    (status.promptCount ?? 0) > 0 ||
    (status.tagCount ?? 0) > 0 ||
    (status.categoryCount ?? 0) > 0 ||
    (status.schemaCount ?? 0) > 0
  );
}

export default function SettingsPage() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const privacyModeEnabled = usePrivacyStore((state) => state.privacyModeEnabled);
  const passwordHash = usePrivacyStore((state) => state.passwordHash);
  const disablePrivacyMode = usePrivacyStore((state) => state.disablePrivacyMode);
  const openPasswordDialog = usePrivacyStore((state) => state.openPasswordDialog);
  const {
    siliconflowApiKey,
    siliconflowTextModel,
    cloudDataEnabled,
    setSiliconflowApiKey,
    setSiliconflowTextModel,
    disableCloudData,
  } = useSettingsStore();
  const envApiKey = getEnvApiKey();
  const displayApiKey = siliconflowApiKey || envApiKey;
  const keyFromEnv = Boolean(envApiKey) && displayApiKey === envApiKey;
  const [importStrategy, setImportStrategy] = useState<ImportConflictStrategy>("skip");
  const [siteAccess, setSiteAccess] = useState<SiteAccessStatus | null>(null);
  const [sitePassword, setSitePassword] = useState("");
  const [siteAccessBusy, setSiteAccessBusy] = useState(false);
  const [syncStatus, setSyncStatus] = useState<DataStatus | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const liveSyncStatus = useSyncStore((state) => state.status);
  const pendingCount = useSyncStore((state) => state.pendingCount);
  const lastSyncedAt = useSyncStore((state) => state.lastSyncedAt);

  const refreshSiteAccess = async () => {
    setSiteAccess(await fetchSiteAccessStatus());
  };

  const refreshSyncStatus = async () => {
    try {
      setSyncStatus(await fetchDataStatus());
    } catch (error) {
      if (error instanceof Error && error.message === "SITE_ACCESS_REQUIRED") {
        setSyncStatus(null);
        return;
      }
      setSyncStatus({ configured: false, updatedAt: null });
    }
  };

  useEffect(() => {
    void refreshSiteAccess();
  }, []);

  useEffect(() => {
    if (siteAccess && (!siteAccess.protectionEnabled || siteAccess.unlocked)) {
      void refreshSyncStatus();
    } else {
      setSyncStatus(null);
    }
  }, [siteAccess]);

  const handleUnlockSiteAccess = async () => {
    if (!sitePassword.trim()) {
      toast.error("请输入站点访问密码");
      return;
    }
    setSiteAccessBusy(true);
    try {
      await unlockSiteAccess(sitePassword.trim());
      setSitePassword("");
      await refreshSiteAccess();
      toast.success("已切换到在线模式");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "解锁失败");
    } finally {
      setSiteAccessBusy(false);
    }
  };

  const handleLockSiteAccess = async () => {
    setSiteAccessBusy(true);
    try {
      await lockSiteAccess();
      await refreshSiteAccess();
      toast.success("已切换到离线模式");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "锁定失败");
    } finally {
      setSiteAccessBusy(false);
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const bundle = await importExportRepository.exportAll(privacyModeEnabled);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `prompt-studio-export-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success("导出完成");
    } finally {
      setExporting(false);
    }
  };

  const handleImport = async (file: File) => {
    if (importing) return;
    setImporting(true);
    try {
      const text = await file.text();
      const bundle = JSON.parse(text) as ExportBundle;
      const result = await importExportRepository.importBundle(bundle, importStrategy);
      toast.success(`导入完成：${result.imported} 条写入，${result.skipped} 条跳过`);
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleEnableCloud = async () => {
    if (siteAccess?.protectionEnabled && !siteAccess.unlocked) {
      toast.error("请先解锁站点接口，以确认是你本人");
      return;
    }
    if (!syncStatus?.configured) {
      toast.error("未配置 DATABASE_URL");
      return;
    }

    setCloudBusy(true);
    try {
      const status = await fetchDataStatus();
      if (statusHasData(status)) {
        await enableCloudSyncRuntime({ forceFull: true });
        toast.success("已启用本地优先云同步，已拉取远程数据");
        await refreshSyncStatus();
        return;
      }

      const local = await importExportRepository.exportAll(true);
      const uploaded = await importDataBundle(bundleHasData(local) ? local : emptyExportBundle());
      await enableCloudSyncRuntime({ uploadedCursor: uploaded.cursor });
      toast.success("已启用本地优先云同步，并上传本地数据");
      await refreshSyncStatus();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "启用失败");
    } finally {
      setCloudBusy(false);
    }
  };

  const handleSyncNow = async () => {
    if (syncingNow) return;
    setSyncingNow(true);
    try {
      await syncNow();
      await refreshSyncStatus();
      toast.success("同步完成");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "同步失败");
    } finally {
      setSyncingNow(false);
    }
  };

  const handleDisableCloud = async () => {
    setCloudBusy(true);
    try {
      if (getDataSourceMode() === "cloud" || cloudDataEnabled) {
        try {
          await deactivateCloudModeToLocal();
        } catch (error) {
          if (!(error instanceof Error) || error.message !== "SITE_ACCESS_REQUIRED") {
            throw error;
          }
          toast.message("无法从云端同步，改用本机已有数据…");
          await switchToOfflineLocal();
          return;
        }
      } else {
        disableCloudData();
      }
      toast.success("已关闭云同步，保留本地全部数据");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "关闭失败");
    } finally {
      setCloudBusy(false);
    }
  };

  const handleFallbackOffline = async () => {
    setCloudBusy(true);
    try {
      toast.message("正在切换到本地模式…");
      await switchToOfflineLocal();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "切换失败");
      setCloudBusy(false);
    }
  };

  const cloudActive = cloudDataEnabled || getDataSourceMode() === "cloud";
  const siteUnlocked =
    siteAccess !== null && (!siteAccess.protectionEnabled || siteAccess.unlocked);
  const showCloudCard = siteUnlocked;
  const showOfflineFallbackCard =
    Boolean(siteAccess?.protectionEnabled && !siteAccess.unlocked && cloudActive);

  const snapshotSummary = (status: DataStatus) => {
    if (!statusHasData(status) && !status.updatedAt) return "尚无数据";
    const parts = [
      `${status.promptCount ?? 0} Prompt`,
      `${status.tagCount ?? 0} 标签`,
      `${status.categoryCount ?? 0} 目录`,
      `${status.schemaCount ?? 0} 变量模板`,
    ];
    const time = status.updatedAt ? new Date(status.updatedAt).toLocaleString() : "—";
    return `${time} · ${parts.join(" · ")}`;
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground">导入导出、隐私与翻译</p>
      </div>

      {privacyModeEnabled ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Shield className="h-4 w-4" />
              隐私模式
            </CardTitle>
            <CardDescription>已开启</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={disablePrivacyMode}>
              <ShieldOff className="h-4 w-4" />
              关闭隐私模式
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Shield className="h-4 w-4" />
              隐私模式
            </CardTitle>
            <CardDescription>{passwordHash ? "已关闭" : "尚未设置密码"}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={openPasswordDialog}>
              <Shield className="h-4 w-4" />
              开启隐私模式
            </Button>
          </CardContent>
        </Card>
      )}

      {siteAccess?.protectionEnabled && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">站点接口访问</CardTitle>
            <CardDescription>解锁后可使用上传与云端等接口</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              当前状态：{siteAccess.unlocked ? "未锁定" : "已锁定"}
            </p>
            {siteAccess.unlocked ? (
              <Button variant="outline" disabled={siteAccessBusy} onClick={() => void handleLockSiteAccess()}>
                {siteAccessBusy ? <Spinner /> : <Lock className="h-4 w-4" />}
                {siteAccessBusy ? "锁定中…" : "锁定接口"}
              </Button>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-55 flex-1 space-y-2">
                  <Label htmlFor="site-access-password">访问密码</Label>
                  <Input
                    id="site-access-password"
                    type="password"
                    value={sitePassword}
                    onChange={(event) => setSitePassword(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void handleUnlockSiteAccess();
                    }}
                    placeholder="访问密码"
                  />
                </div>
                <Button disabled={siteAccessBusy} onClick={() => void handleUnlockSiteAccess()}>
                  {siteAccessBusy ? <Spinner /> : <Unlock className="h-4 w-4" />}
                  {siteAccessBusy ? "解锁中…" : "解锁"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {showOfflineFallbackCard && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Cloud className="h-4 w-4" />
              云端数据（接口未解锁）
            </CardTitle>
            <CardDescription>
              认证失效或已锁定时无法读写云端。可先解锁，或切换到本地 IndexedDB 继续使用。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              切换后不会从云端拉取最新数据；本机数据可能为空或不是最新。
            </p>
            <Button
              variant="outline"
              disabled={cloudBusy}
              onClick={() => void handleFallbackOffline()}
            >
              {cloudBusy ? <Spinner /> : null}
              {cloudBusy ? "切换中…" : "切换到本地模式"}
            </Button>
          </CardContent>
        </Card>
      )}

      {showCloudCard && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Cloud className="h-4 w-4" />
              云端增量同步
            </CardTitle>
            <CardDescription>
              本地优先：所有操作直接读写本机 IndexedDB（毫秒级响应），开启后在后台与 Neon 增量同步。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {syncStatus === null ? (
              <p className="text-sm text-muted-foreground">正在读取云端状态…</p>
            ) : !syncStatus.configured ? (
              <p className="text-sm text-muted-foreground">未配置 DATABASE_URL</p>
            ) : cloudActive ? (
              <>
                <p className="text-sm text-muted-foreground">
                  已启用（状态：{liveSyncStatus}
                  {pendingCount > 0 ? ` · 待推送 ${pendingCount} 条` : ""}
                  {lastSyncedAt ? ` · 上次同步 ${new Date(lastSyncedAt).toLocaleString()}` : ""}
                  ）。远程：{snapshotSummary(syncStatus)}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={syncingNow || cloudBusy}
                    onClick={() => void handleSyncNow()}
                  >
                    {syncingNow ? <Spinner /> : <Cloud className="h-4 w-4" />}
                    {syncingNow ? "同步中…" : "立即同步"}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={cloudBusy || syncingNow}
                    onClick={() => void handleDisableCloud()}
                  >
                    {cloudBusy ? <Spinner /> : null}
                    {cloudBusy ? "处理中…" : "关闭云同步"}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  远程：{snapshotSummary(syncStatus)}
                  {(statusHasData(syncStatus)
                    ? "。启用后首次拉取快照，之后仅增量同步。"
                    : "。启用后若远程为空，会把本地数据上传一次。")}
                </p>
                <Button disabled={cloudBusy} onClick={() => void handleEnableCloud()}>
                  {cloudBusy ? <Spinner /> : <Cloud className="h-4 w-4" />}
                  {cloudBusy ? "启用中…" : "启用云同步"}
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">导入 / 导出</CardTitle>
          <CardDescription>JSON 迁移全部数据</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>冲突策略</Label>
            <Select value={importStrategy} onValueChange={(value) => setImportStrategy(value as ImportConflictStrategy)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="skip">跳过重复项</SelectItem>
                <SelectItem value="overwrite">覆盖重复项</SelectItem>
                <SelectItem value="rename">重命名导入</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void handleExport()} disabled={exporting}>
              {exporting ? <Spinner /> : <Download className="h-4 w-4" />}
              {exporting ? "导出中…" : "导出 JSON"}
            </Button>
            <Button variant="outline" disabled={importing} onClick={() => fileInputRef.current?.click()}>
              {importing ? <Spinner /> : <Upload className="h-4 w-4" />}
              {importing ? "导入中…" : "导入 JSON"}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleImport(file);
              }}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">AI 翻译（硅基流动）</CardTitle>
          <CardDescription>翻译结果不写入历史；目标语言在编辑页配置</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>硅基流动 API Key</Label>
            <Input
              type="password"
              value={displayApiKey}
              onChange={(event) => setSiliconflowApiKey(event.target.value)}
              placeholder="sk-..."
              readOnly={keyFromEnv}
            />
            {keyFromEnv && (
              <p className="text-xs text-muted-foreground">已从环境变量读取</p>
            )}
          </div>
          <div className="space-y-2">
            <Label>翻译模型</Label>
            <Select value={resolveTextModel(siliconflowTextModel)} onValueChange={setSiliconflowTextModel}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TEXT_MODELS.map((model) => (
                  <SelectItem key={model.id} value={model.id}>
                    {model.label} — {model.hint}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
