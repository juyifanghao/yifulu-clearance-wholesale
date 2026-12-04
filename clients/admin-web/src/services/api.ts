import { isRecord } from "./apiBoundary";
import type { HealthStatus } from "../types";
import {
  apiCoreMethods,
  configuredBase,
  getAuthToken,
  getSessionEpoch,
  registerSessionResetListener,
  unwrap,
  type Page,
  type QueryOptions,
} from "./apiCore";
import { mapAfterSales } from "./apiMappers";
import { platformCommandMethods } from "./platformCommands";
import { platformOpsReadMethods } from "./platformOpsReads";
import { platformReadMethods } from "./platformReads";

export { getSessionEpoch, registerSessionResetListener };
export type { Page, QueryOptions };

export const api = {
  ...apiCoreMethods,
  async health(): Promise<HealthStatus> {
    const headers = new Headers({ Accept: "application/json" });
    const activeToken = getAuthToken();
    if (activeToken) headers.set("Authorization", `Bearer ${activeToken}`);
    const reqEpoch = getSessionEpoch();
    const response = await fetch(`${configuredBase}/api/health`, { headers });
    if (response.status === 503) {
      const body: unknown = await response.clone().json().catch(() => null);
      if (
        isRecord(body) &&
        isRecord(body.data) &&
        typeof body.data.status === "string"
      ) {
        return body.data as HealthStatus & Record<string, unknown>;
      }
    }
    return unwrap<HealthStatus>(response, reqEpoch);
  },
  ...platformReadMethods,
  ...platformOpsReadMethods,
  ...platformCommandMethods,
  mapAfterSalesRecord: mapAfterSales,
};
