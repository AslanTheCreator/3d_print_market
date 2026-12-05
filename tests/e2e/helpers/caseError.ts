import { AxiosError, AxiosHeaders } from "axios";

export function caseHttpError(status: number, code: string, message = code, refreshed = false) {
  const config = { headers: new AxiosHeaders(), rejectedAfterRefresh: refreshed ? true as const : undefined };
  return new AxiosError(message, undefined, config, undefined, {
    status, data: { code, message, status }, statusText: "", headers: {}, config,
  });
}
