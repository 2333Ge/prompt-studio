import { toast } from "sonner";

export type CloudAuthHandler = () => void;

let authHandler: CloudAuthHandler | null = null;
let lastNotifyAt = 0;

export function setCloudAuthHandler(handler: CloudAuthHandler | null) {
  authHandler = handler;
}

export function notifyCloudAuthRequired() {
  const now = Date.now();
  if (now - lastNotifyAt < 4000) return;
  lastNotifyAt = now;

  if (authHandler) {
    authHandler();
    return;
  }
  toast.error("接口认证失效，请到设置重新解锁，或切换到本地模式");
}
