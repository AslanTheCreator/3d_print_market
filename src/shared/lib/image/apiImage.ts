import { authClient, getApiBaseUrl, publicClient } from "@/shared/api";

const imagePath = /\/images\/[1-9]\d*\/(?:thumbnail|medium|original)$/;
const allowedType = /^image\/(?:avif|gif|jpeg|png|webp|bmp|x-icon|vnd\.microsoft\.icon)$/i;

export function isApiImageSource(source: string | undefined): boolean {
  if (!source) return false;
  try {
    return imagePath.test(new URL(source, "https://image.invalid").pathname);
  } catch {
    return false;
  }
}

export function apiImageRequestPath(source: string, baseUrl: string): string | undefined {
  if (!isApiImageSource(source)) return undefined;
  const base = new URL(baseUrl);
  const target = new URL(source, base);
  const prefix = base.pathname.replace(/\/$/, "");
  if (target.origin !== base.origin || target.username || target.password || target.search || target.hash ||
    !target.pathname.startsWith(`${prefix}/images/`)) return undefined;
  const path = target.pathname.slice(prefix.length);
  return path.slice(1).split("/").length === 3 ? path : undefined;
}

export async function readApiImage(source: string, authenticated: boolean, signal: AbortSignal): Promise<Blob> {
  const path = apiImageRequestPath(source, await getApiBaseUrl());
  signal.throwIfAborted();
  if (!path) throw new Error("Недопустимый адрес изображения");
  const client = authenticated ? authClient : publicClient;
  const { data } = await client.get<Blob>(path, {
    signal,
    adapter: "fetch",
    responseType: "blob",
    withCredentials: false,
    fetchOptions: { redirect: "error", cache: "no-store" },
  });
  if (!(data instanceof Blob) || !allowedType.test(data.type) || !data.size) throw new Error("Сервер не вернул изображение");
  return data;
}
