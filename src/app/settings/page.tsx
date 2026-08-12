"use client";

import { useEffect, useRef, useState } from "react";
import { Cloud, Download, Lock, Shield, ShieldOff, Unlock, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { activateCloudMode, deactivateCloudModeToLocal } from "@/lib/sync/cloud-runtime";
import { fetchSyncStatus, pullSyncBundle, type SyncStatus } from "@/lib/sync/client";
import {
  bundleHasData,
  emptyExportBundle,
  resolveBootstrapBundle,
  type CloudBootstrapChoice,
} from "@/lib/sync/merge-bundle";
import type { ExportBundle, ImportConflictStrategy } from "@/types";
import { toast } from "sonner";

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
    enableCloudData,
    disableCloudData,
  } = useSettingsStore();
  const envApiKey = getEnvApiKey();
  const displayApiKey = siliconflowApiKey || envApiKey;
  const keyFromEnv = Boolean(envApiKey) && displayApiKey === envApiKey;
  const [importStrategy, setImportStrategy] = useState<ImportConflictStrategy>("skip");
  const [siteAccess, setSiteAccess] = useState<SiteAccessStatus | null>(null);
  const [sitePassword, setSitePassword] = useState("");
  const [siteAccessBusy, setSiteAccessBusy] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [pendingLocal, setPendingLocal] = useState<ExportBundle | null>(null);
  const [pendingRemote, setPendingRemote] = useState<ExportBundle | null>(null);

  const refreshSiteAccess = async () => {
    setSiteAccess(await fetchSiteAccessStatus());
  };

  const refreshSyncStatus = async () => {
    try {
      setSyncStatus(await fetchSyncStatus());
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
      toast.success("接口已解锁");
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
      toast.success("接口已锁定");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "锁定失败");
    } finally {
      setSiteAccessBusy(false);
    }
  };

  const handleExport = async () => {
    const bundle = await importExportRepository.exportAll(privacyModeEnabled);
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `prompt-studio-export-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success("导出完成");
  };

  const handleImport = async (file: File) => {
    const text = await file.text();
    const bundle = JSON.parse(text) as ExportBundle;
    const result = await importExportRepository.importBundle(bundle, importStrategy);
    toast.success(`导入完成：${result.imported} 条写入，${result.skipped} 条跳过`);
  };

  const finishEnableCloud = async (bundle: ExportBundle) => {
    await activateCloudMode(bundle);
    enableCloudData();
    toast.success("已启用云端数据");
    window.location.reload();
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
      const local = await importExportRepository.exportAll(true);

      let remote: ExportBundle | null = null;
      try {
        remote = (await pullSyncBundle()).bundle;
      } catch (error) {
        if (error instanceof Error && error.message === "SITE_ACCESS_REQUIRED") {
          toast.error("请先解锁站点接口访问");
          return;
        }
        if (!(error instanceof Error && error.message.includes("还没有快照"))) {
          throw error;
        }
      }

      const localHas = bundleHasData(local);
      const remoteHas = remote ? bundleHasData(remote) : false;

      if (localHas && remoteHas) {
        setPendingLocal(local);
        setPendingRemote(remote);
        setConflictOpen(true);
        return;
      }

      const choice: CloudBootstrapChoice = remoteHas ? "ignore_local" : "sync_local";
      const bundle = resolveBootstrapBundle(local, remote, choice);
      await finishEnableCloud(bundleHasData(bundle) ? bundle : emptyExportBundle());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "启用失败");
    } finally {
      setCloudBusy(false);
    }
  };

  const handleConflictChoice = async (choice: CloudBootstrapChoice) => {
    if (!pendingLocal) return;
    setCloudBusy(true);
    try {
      const bundle = resolveBootstrapBundle(pendingLocal, pendingRemote, choice);
      setConflictOpen(false);
      await finishEnableCloud(bundle);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "启用失败");
      setCloudBusy(false);
    }
  };

  const handleDisableCloud = async () => {
    setCloudBusy(true);
    try {
      if (getDataSourceMode() === "cloud") {
        await deactivateCloudModeToLocal();
      }
      disableCloudData();
      toast.success("已关闭云端数据，改用本地数据库");
      window.location.reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "关闭失败");
      setCloudBusy(false);
    }
  };

  const cloudActive = cloudDataEnabled || getDataSourceMode() === "cloud";
  const showCloudCard =
    siteAccess !== null && (!siteAccess.protectionEnabled || siteAccess.unlocked);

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
              当前状态：{siteAccess.unlocked ? "已解锁" : "未解锁"}
            </p>
            {siteAccess.unlocked ? (
              <Button variant="outline" disabled={siteAccessBusy} onClick={() => void handleLockSiteAccess()}>
                <Lock className="h-4 w-4" />
                锁定接口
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
                  <Unlock className="h-4 w-4" />
                  解锁
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {showCloudCard && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Cloud className="h-4 w-4" />
              使用云端数据
            </CardTitle>
            <CardDescription>开启后读写云端；关闭则回退本地</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {syncStatus === null ? (
              <p className="text-sm text-muted-foreground">正在读取云端状态…</p>
            ) : !syncStatus.configured ? (
              <p className="text-sm text-muted-foreground">未配置 DATABASE_URL</p>
            ) : cloudActive ? (
              <>
                <p className="text-sm text-muted-foreground">
                  已启用。云端快照：
                  {syncStatus.updatedAt
                    ? `${new Date(syncStatus.updatedAt).toLocaleString()} · ${syncStatus.promptCount ?? 0} 条 Prompt`
                    : "尚无数据"}
                </p>
                <Button
                  variant="outline"
                  disabled={cloudBusy}
                  onClick={() => void handleDisableCloud()}
                >
                  关闭云端数据
                </Button>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  云端快照：
                  {syncStatus.updatedAt
                    ? `${new Date(syncStatus.updatedAt).toLocaleString()} · ${syncStatus.promptCount ?? 0} 条 Prompt`
                    : "尚无"}
                </p>
                <Button disabled={cloudBusy} onClick={() => void handleEnableCloud()}>
                  <Cloud className="h-4 w-4" />
                  启用云端数据
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={conflictOpen} onOpenChange={setConflictOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>本地有未同步数据</DialogTitle>
            <DialogDescription>
              本地 {pendingLocal?.prompts.length ?? 0} 条；云端 {pendingRemote?.prompts.length ?? 0}{" "}
              条。云端保留，选择如何处理本地。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-col">
            <Button
              disabled={cloudBusy}
              variant="outline"
              onClick={() => void handleConflictChoice("ignore_local")}
            >
              忽略本地
            </Button>
            <Button disabled={cloudBusy} onClick={() => void handleConflictChoice("sync_local")}>
              把本地推上云端
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
            <Button onClick={() => void handleExport()}>
              <Download className="h-4 w-4" />
              导出 JSON
            </Button>
            <Button variant="outline" onClick={() => fileInputRef.current?.click()}>
              <Upload className="h-4 w-4" />
              导入 JSON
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
