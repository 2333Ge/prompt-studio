import { toast } from "sonner";

export type CloudAuthHandler = () => void;

let authHandler: CloudAuthHandler | null = null;

export function setCloudAuthHandler(handler: CloudAuthHandler | null) {
  authHandler = handler;
}

export function notifyCloudAuthRequired() {
  if (authHandler) {
    authHandler();
    return;
  }
  toast.error("接口认证失效，请到设置重新解锁");
}
