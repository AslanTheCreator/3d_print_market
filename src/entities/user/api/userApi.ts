import {
  UserBaseModel,
  UserFindModel,
  UserProfileModel,
  UserUpdateModel,
} from "../model/types";
import { authClient, publicClient } from "@/shared/api";

const API_URL = `/participant`;
const API_URL_FIND = `/participants/find`;
const API_URL_PROFILE = `/auth/profile`;

export const userApi = {
  async getUser(signal?: AbortSignal): Promise<UserBaseModel> {
    const { data } = await authClient.get<UserBaseModel>(API_URL, { signal });
    return data;
  },
  async getUserByParams(id?: number): Promise<UserFindModel[]> {
    const { data } = await publicClient.post<UserFindModel[]>(API_URL_FIND, {
      id,
    });
    return data ?? [];
  },
  // Адресный публичный поиск для ADMIN: проверяем точную лексему ID и не сохраняем остальные поля DTO.
  async findPublicIdentity(id: number, signal?: AbortSignal): Promise<{ id: number; login: string; profileAvailable: boolean } | null> {
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const { data } = await publicClient.post<string>(API_URL_FIND, { id }, {
      signal, responseType: "text", transformResponse: raw => raw,
    });
    if (typeof data !== "string") return null;
    const rows: unknown = JSON.parse(data, (key, value: unknown, context?: { source?: string }) => {
      if (key === "id" && (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0 || context?.source !== String(value))) {
        return null;
      }
      return value;
    });
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== "object" || !Number.isSafeInteger(row.id) || row.id <= 0)) return null;
    const matches = rows.filter(row => row && typeof row === "object" && row.id === id);
    if (matches.length !== 1 || typeof matches[0].login !== "string" || !matches[0].login.trim()) return null;
    return { id, login: matches[0].login.trim(), profileAvailable: rows.length === 1 };
  },
  async getProfileUser(signal?: AbortSignal, exactActor = false): Promise<UserProfileModel> {
    const { data } = await authClient.get<UserProfileModel>(API_URL_PROFILE, { signal, ...(exactActor && {
      responseType: "text" as const,
      transformResponse(raw: string, _headers: unknown, status?: number) {
        if (status !== 200) { try { return JSON.parse(raw); } catch { return raw; } }
        return JSON.parse(raw, (key, value, context?: { source?: string }) => {
          if (key === "id" && (!Number.isSafeInteger(value) || value <= 0 || context?.source !== String(value))) throw new Error("Некорректный ID профиля");
          return value;
        });
      },
    }) });
    return data;
  },
  async updateUser(userData: UserUpdateModel): Promise<number> {
    const { data } = await authClient.put<number>(API_URL, userData, {
      headers: {
        "Content-Type": "application/json",
      },
    });
    return data;
  },
  async changePassword(
    oldPassword: string,
    newPassword: string,
  ): Promise<void> {
    await authClient.put(`${API_URL}/password`, null, {
      params: { oldPassword, newPassword },
    });
  },
};
