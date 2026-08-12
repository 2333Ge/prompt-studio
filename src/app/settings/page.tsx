"use client";

import { useEffect, useRef, useState } from "react";
import {
  CloudDownload,
  CloudUpload,
  Download,
  KeyRound,
  Lock,
  Shield,
  ShieldOff,
  Unlock,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { importExportRepository } from "@/lib/repositories/dexie-repositories";
import { getEnvApiKey, resolveTextModel, TEXT_MODELS } from "@/lib/siliconflow/models";
import { usePrivacyStore, useSettingsStore } from "@/lib/stores";
import { fetchSyncStatus, pullSyncBundle, pushSyncBundle, type SyncStatus } from "@/lib/sync/client";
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
    setSiliconflowApiKey,
    setSiliconflowTextModel,
  } = useSettingsStore();
  const envApiKey = getEnvApiKey();
  const displayApiKey = siliconflowApiKey || envApiKey;
  const keyFromEnv = Boolean(envApiKey) && displayApiKey === envApiKey;
  const [importStrategy, setImportStrategy] = useState<ImportConflictStrategy>("skip");
  const [siteAccess, setSiteAccess] = useState<SiteAccessStatus | null>(null);
  const [sitePassword, setSitePassword] = useState("");
  const [siteAccessBusy, setSiteAccessBusy] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);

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

  const handlePushSync = async () => {
    setSyncBusy(true);
    try {
      const bundle = await importExportRepository.exportAll(privacyModeEnabled);
      const result = await pushSyncBundle(bundle);
      await refreshSyncStatus();
      toast.success(`已推送到云端（${result.promptCount} 条 Prompt）`);
    } catch (error) {
      if (error instanceof Error && error.message === "SITE_ACCESS_REQUIRED") {
        toast.error("请先解锁站点接口访问");
      } else {
        toast.error(error instanceof Error ? error.message : "推送失败");
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const handlePullSync = async () => {
    setSyncBusy(true);
    try {
      const { bundle } = await pullSyncBundle();
      const result = await importExportRepository.importBundle(bundle, importStrategy);
      await refreshSyncStatus();
      toast.success(`拉取完成：${result.imported} 条写入，${result.skipped} 条跳过`);
    } catch (error) {
      if (error instanceof Error && error.message === "SITE_ACCESS_REQUIRED") {
        toast.error("请先解锁站点接口访问");
      } else {
        toast.error(error instanceof Error ? error.message : "拉取失败");
      }
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground">导入导出、云同步、隐私模式与翻译配置</p>
      </div>

      {privacyModeEnabled ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Shield className="h-4 w-4" />
              隐私模式
            </CardTitle>
            <CardDescription>隐私模式已开启，可查看和管理标记为隐私的 Prompt。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
              <p>在 Prompts 页面可使用「隐私筛选」快速定位隐私内容。</p>
              <p className="mt-1">导出 JSON 时会包含隐私 Prompt；关闭隐私模式后导出将自动排除隐私内容。</p>
            </div>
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
            <CardDescription>
              {passwordHash
                ? "隐私模式当前已关闭"
                : "隐私模式尚未初始化"}
            </CardDescription>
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
            <CardDescription>
              页面可公开访问；上传与云同步等服务端接口需先解锁。密码由环境变量 SITE_ACCESS_PASSWORD 配置。
            </CardDescription>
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
                    placeholder="SITE_ACCESS_PASSWORD"
                  />
                </div>
                <Button disabled={siteAccessBusy} onClick={() => void handleUnlockSiteAccess()}>
                  <Unlock className="h-4 w-4" />
                  解锁
                </Button>
              </div>
            )}
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              解锁后写入本机 HttpOnly Cookie（约 30 天），不会把密码存到浏览器本地存储。
            </p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">跨设备同步</CardTitle>
          <CardDescription>
            将本地数据快照推送到 Neon，或从云端拉取合并到本机。需配置 DATABASE_URL；启用站点密码时需先解锁。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {siteAccess?.protectionEnabled && !siteAccess.unlocked ? (
            <p className="text-sm text-muted-foreground">请先在上方解锁站点接口访问后再同步。</p>
          ) : syncStatus === null ? (
            <p className="text-sm text-muted-foreground">正在读取同步状态…</p>
          ) : !syncStatus.configured ? (
            <p className="text-sm text-muted-foreground">
              未配置 DATABASE_URL。在 Vercel Marketplace 安装 Neon Free 后写入环境变量即可启用。
            </p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                云端快照：
                {syncStatus.updatedAt
                  ? `${new Date(syncStatus.updatedAt).toLocaleString()} · ${syncStatus.promptCount ?? 0} 条 Prompt`
                  : "尚无（请先推送）"}
              </p>
              <p className="text-xs text-muted-foreground">
                拉取时使用下方「冲突策略」。推送会覆盖云端快照；隐私模式下导出/推送会包含隐私 Prompt。
              </p>
              <div className="flex flex-wrap gap-2">
                <Button disabled={syncBusy} onClick={() => void handlePushSync()}>
                  <CloudUpload className="h-4 w-4" />
                  推送到云端
                </Button>
                <Button variant="outline" disabled={syncBusy} onClick={() => void handlePullSync()}>
                  <CloudDownload className="h-4 w-4" />
                  从云端拉取
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">导入 / 导出</CardTitle>
          <CardDescription>JSON 格式完整迁移 Prompt、版本、结果、分类和标签。</CardDescription>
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
          <CardDescription>
            翻译结果不会保存到 Prompt 或版本历史。目标语言在 Prompt 编辑页的「翻译」面板中配置。
          </CardDescription>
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
            <p className="text-xs text-muted-foreground">
              {keyFromEnv
                ? "已从环境变量 NEXT_PUBLIC_SILICONFLOW_API_KEY 读取"
                : "Key 仅保存在本地浏览器，不会上传到服务器。"}
            </p>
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
