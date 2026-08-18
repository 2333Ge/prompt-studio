import { isSiteAccessRequiredResponse } from "@/lib/auth/client";
import { assertResponseOk, requestSameOrigin } from "@/lib/http/client";
import type { OpsStatus } from "@/lib/ops/types";
import { notifyCloudAuthRequired } from "@/lib/sync/cloud-auth";

export type { OpsStatus } from "@/lib/ops/types";

export async function fetchOpsStatus(): Promise<OpsStatus> {
  const { response, payload } = await requestSameOrigin("/api/ops/status");
  if (isSiteAccessRequiredResponse(response, payload)) {
    notifyCloudAuthRequired();
    throw new Error("SITE_ACCESS_REQUIRED");
  }
  assertResponseOk(response, payload, "读取占用失败");
  return payload as unknown as OpsStatus;
}
