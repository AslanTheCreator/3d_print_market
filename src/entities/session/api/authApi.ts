import { AxiosError, AxiosRequestConfig } from "axios";
import { publicClient } from "@/shared/api";
import { tokenStorage } from "@/shared/lib";
import { ApiError, ErrorCodes, transformToApiError } from "@/shared/lib/errorHandler";
import { getSessionSignal } from "../model/sessionGeneration";
import { captureBrowserSession, isBrowserSessionCurrent, matchesBrowserSession, withBrowserSessionLock } from "../model/browserSession";
import {
  AuthFormModel,
  RegisterFormModel,
  RegisterResponse,
  TokensResponse,
  VerificationCodeResponse,
  VerificationRequiredError,
} from "../model/types";

const API_URL_REGISTER = `/participant`;
const API_URL_AUTH = `/auth`;

interface AuthRequestConfig extends AxiosRequestConfig {
  _skipErrorTransform?: boolean;
}

const skipErrorTransformConfig: AuthRequestConfig = {
  _skipErrorTransform: true,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const authApi = {
  async registerUser({
    mail,
    password,
    age,
  }: RegisterFormModel): Promise<RegisterResponse> {
    try {
      const { status, data } = await publicClient.post<number>(
        API_URL_REGISTER,
        { mail, password, age },
        {
          ...skipErrorTransformConfig,
          headers: { "Content-Type": "application/json" },
        },
      );

      return status === 200
        ? { userId: data, isSuccess: true }
        : { userId: 0, isSuccess: false };
    } catch (error) {
      if (error instanceof AxiosError) {
        const body: unknown = error.response?.data;
        if (isRecord(body) && body.code === ErrorCodes.PARTICIPANT_ALREADY_EXISTS) {
          throw new ApiError("Этот email уже используется", ErrorCodes.PARTICIPANT_ALREADY_EXISTS, error.response?.status);
        }
      }
      throw transformToApiError(error);
    }
  },

  async loginUser({ mail, password }: AuthFormModel, authenticated?: () => void): Promise<boolean> {
    const generation = getSessionSignal();
    const browserSession = captureBrowserSession();
    if (!isBrowserSessionCurrent(browserSession)) return false;
    try {
      const { data } = await publicClient.post<TokensResponse>(
        `${API_URL_AUTH}/login`,
        {
          mail,
          password,
        },
        skipErrorTransformConfig,
      );

      return await withBrowserSessionLock(() => {
        if (generation.aborted || !matchesBrowserSession(browserSession)) return false;
        tokenStorage.saveTokens({
          accessToken: data.access_token,
          refreshToken: data.refresh_token,
        });
        authenticated?.();
        return true;
      });
    } catch (error) {
      if (generation.aborted || !matchesBrowserSession(browserSession)) return false;
      if (error instanceof AxiosError && error.response?.status === 403) {
        const errorData: unknown = error.response.data;

        if (
          isRecord(errorData) &&
          errorData.code === "WAITING_VERIFY" &&
          errorData.next === "VERIFY_EMAIL"
        ) {
          throw new VerificationRequiredError(
            typeof errorData.message === "string" && errorData.message
              ? errorData.message : "Необходимо подтвердить почту",
            mail,
          );
        }
      }

      throw transformToApiError(error);
    }
  },

  async sendVerificationCode(email: string): Promise<VerificationCodeResponse> {
    try {
      const { data: userId } = await publicClient.post<number>(
        `${API_URL_AUTH}/verification/resend`,
        undefined,
        {
          ...skipErrorTransformConfig,
          params: { email },
        },
      );

      return {
        success: true,
        userId,
      };
    } catch (error) {
      if (error instanceof AxiosError && error.response?.status === 429) {
        const errorData: unknown = error.response.data;

        if (isRecord(errorData) && errorData.code === ErrorCodes.VERIFICATION_DAILY_LIMIT) {
          throw new ApiError("Достигнут дневной лимит отправки кода", ErrorCodes.VERIFICATION_DAILY_LIMIT, 429);
        }

        if (
          isRecord(errorData) &&
          errorData.code === "VERIFICATION_COOLDOWN" &&
          typeof errorData.retryAfterSec === "number" &&
          Number.isFinite(errorData.retryAfterSec) &&
          errorData.retryAfterSec >= 0
        ) {
          return {
            success: false,
            retryAfterSec: errorData.retryAfterSec,
          };
        }
      }

      throw transformToApiError(error);
    }
  },

  async verifyCode(userId: number, code: string, authenticated?: () => void): Promise<boolean> {
    const generation = getSessionSignal();
    const browserSession = captureBrowserSession();
    if (!isBrowserSessionCurrent(browserSession)) return false;
    const { data } = await publicClient.post<TokensResponse>(
      `${API_URL_AUTH}/verify-code`,
      {
        userId,
        code,
      },
    );

    return await withBrowserSessionLock(() => {
      if (generation.aborted || !matchesBrowserSession(browserSession)) return false;
      tokenStorage.saveTokens({
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
      });
      authenticated?.();
      return true;
    });
  },

  async refreshAccessToken(refreshToken: string | undefined): Promise<string> {
    if (!refreshToken) {
      throw new Error("Refresh token отсутствует");
    }

    const { data: accessToken } = await publicClient.post<string>(
      `${API_URL_AUTH}/refresh`,
      undefined,
      {
        headers: {
          "X-Refresh-Token": refreshToken,
        },
      },
    );

    return accessToken;
  },

  async passwordReset(email: string): Promise<boolean> {
    await publicClient.post(`${API_URL_AUTH}/password/reset`, undefined, {
      params: { email },
    });

    return true;
  },

  logout(): void {
    tokenStorage.clearTokens();
  },
};
