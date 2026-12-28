import { expect, test } from "@playwright/test";
import axios, { AxiosError, AxiosHeaders, type AxiosAdapter, type AxiosInstance } from "axios";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { authApi, useAuthStore } from "@/entities/session";
import { tokenStorage } from "@/shared/lib";
import { parseRuntimeApiUrl } from "@/shared/config/env";
import * as errorHandler from "@/shared/lib/errorHandler";
import * as accessTokenOwner from "@/shared/lib/token/accessTokenOwner";
import { orderQueryKeys } from "@/entities/order/model/queryKeys";
import { QueryClient, type QueryKey } from "@tanstack/react-query";
import { createPrivateScope } from "@/shared/lib/query/privateScope";

const { ApiError, serializeApiError, transformToApiError, logApiError } = errorHandler;
const secrets = [
  "SYNTHETIC_BEARER_SECRET",
  "SYNTHETIC_REFRESH_SECRET",
  "SYNTHETIC_PASSWORD_SECRET",
  "SYNTHETIC_DETAILS_SECRET",
  "SYNTHETIC_MESSAGE_SECRET",
  "SYNTHETIC_COOKIE_SECRET",
];
const requestUrl =
  `https://user:${secrets[2]}@fixture.invalid/participant/password?oldPassword=${secrets[2]}#${secrets[1]}`;

const makeError = (status = 400) => {
  const config = {
    url: requestUrl,
    headers: new AxiosHeaders({
      Authorization: `Bearer ${secrets[0]}`,
      "X-Refresh-Token": secrets[1],
      Cookie: secrets[5],
    }),
    data: { password: secrets[2] },
    params: { oldPassword: secrets[2], refreshToken: secrets[1] },
  };
  const data = {
    code: "COUNT_INVALID",
    status,
    message: secrets[4],
    details: { nested: [{ password: secrets[2], secret: secrets[3] }] },
    timestamp: secrets[3],
  };
  return new AxiosError(
    secrets[4],
    "ERR_BAD_REQUEST",
    config,
    { secret: secrets[0] },
    { status, statusText: secrets[4], data, headers: {}, config },
  );
};

const methods = ["log", "error", "warn", "info", "group", "groupEnd"] as const;
const consoleMethods: ReadonlySet<string> = new Set(methods);
const captureConsole = () => {
  const calls: unknown[][] = [];
  const original = methods.map((method) => console[method]);
  for (const method of methods) console[method] = (...args: unknown[]) => { calls.push(args); };
  return {
    calls,
    restore: () => {
      methods.forEach((method, index) => { console[method] = original[index]; });
    },
  };
};

const expectSafe = (calls: unknown[][]) => {
  const output = JSON.stringify(calls);
  for (const secret of secrets) expect(output).not.toContain(secret);
  expect(output).not.toMatch(/Authorization|X-Refresh-Token|oldPassword|originalError/);
};

// Isolated instances execute the real interceptors/manager with mock transport and timers.
const loadModule = <T>(
  file: string,
  mocks: Record<string, unknown>,
  globals: Record<string, unknown> = {},
): T => {
  const module = { exports: {} };
  const output = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  vm.runInNewContext(output, {
    module,
    exports: module.exports,
    require: (name: string) => {
      if (!(name in mocks)) throw new Error(`Missing mock for ${name}`);
      return mocks[name];
    },
    console, process, URL, AbortController, setTimeout, clearTimeout,
    ...globals,
  }, { filename: file });
  return module.exports as T;
};

const consoleSinks = (directory: string): Array<{ file: string; expression: string }> =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return consoleSinks(file);
    if (!/\.tsx?$/.test(file)) return [];
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const sinks: Array<{ file: string; expression: string }> = [];
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          node.expression.expression.getText(source) === "console" &&
          consoleMethods.has(node.expression.name.text)) {
        sinks.push({ file, expression: node.getText(source) });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return sinks;
  });

for (const mode of ["development", "production"] as const) {
  test.describe(`safe diagnostics in ${mode}`, () => {
    let previousMode: string | undefined;
    test.beforeEach(() => {
      previousMode = process.env.NODE_ENV;
      Object.assign(process.env, { NODE_ENV: mode });
    });
    test.afterEach(() => {
      if (previousMode === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
      else Object.assign(process.env, { NODE_ENV: previousMode });
    });

    test("serializer excludes raw fields, echoed messages and query while retaining status/code", () => {
      const raw = makeError();
      const apiError = transformToApiError(raw);
      expect(apiError.originalError).toBe(raw);
      expect(apiError.message).toBe(secrets[4]);
      expect(apiError.details).toEqual(raw.response?.data.details);
      const diagnostic = serializeApiError(apiError);
      expect(diagnostic).toEqual({
        status: 400, code: "COUNT_INVALID", message: "Некорректные данные запроса",
        route: "/participant/password",
      });
      const captured = captureConsole();
      try {
        for (const error of [raw, apiError, new Error(secrets[4]), { details: secrets[3] }, null]) {
          console.error(serializeApiError(error));
        }
        logApiError(apiError, requestUrl);
        expect(captured.calls).toHaveLength(mode === "development" ? 6 : 5);
        expectSafe(captured.calls);
      } finally { captured.restore(); }

      expect(serializeApiError(new ApiError(secrets[4], secrets[3], 500))).toEqual({
        status: 500, code: "UNKNOWN", message: "Ошибка сервера",
      });
      expect(serializeApiError(new ApiError(secrets[4], "TIMEOUT", NaN))).toEqual({
        code: "TIMEOUT", message: "Ошибка выполнения запроса",
      });
      expect(serializeApiError(raw, `/auth/refresh?token=${secrets[1]}`).route).toBe("/auth/refresh");
      expect(serializeApiError(raw, `//user:${secrets[2]}@fixture.invalid/auth/login?password=${secrets[2]}`).route).toBe("/auth/login");
      expect(serializeApiError(raw, `http://[${secrets[2]}`).route).toBeUndefined();
    });

    test("every application console sink emits only safe arguments", () => {
      const sinks = [...consoleSinks("src"), ...consoleSinks("app")];
      expect(sinks.length).toBeGreaterThan(20);
      const captured = captureConsole();
      try {
        for (const sink of sinks) {
          const before = captured.calls.length;
          vm.runInNewContext(sink.expression, {
            console, serializeApiError,
            error: transformToApiError(makeError()), sendError: makeError(),
            context: requestUrl, message: "Fixture operation failed", timestamp: "12:00:00",
          }, { filename: sink.file });
          expect(captured.calls.length, sink.file).toBe(before + 1);
          expectSafe(captured.calls.slice(before));
          for (const arg of captured.calls[before]) {
            if (typeof arg === "object" && arg !== null) {
              expect(Object.keys(arg).sort(), sink.file).toEqual(["code", "message", "route", "status"]);
              expect(arg, sink.file).toMatchObject({ code: "COUNT_INVALID", status: 400 });
            }
          }
        }
      } finally { captured.restore(); }
    });

    test("HTTP response, API-config failure and refresh failure use safe diagnostics", async () => {
      const captured = captureConsole();
      try {
        const configError = makeError(500);
        const signal = new AbortController().signal;
        const mocks = {
          axios,
          "@/shared/lib/errorHandler": errorHandler,
          "@/shared/lib/token/accessTokenOwner": accessTokenOwner,
          "@/shared/lib": {
            tokenStorage: { canRefresh: () => true, getAccessToken: () => secrets[0] },
            tokenRefreshManager: { reset: () => {} },
          },
          "@/shared/config/env": { getServerApiBaseUrl: () => "https://fixture.invalid", parseRuntimeApiUrl },
          "./authSessionAdapter": {
            getAuthSessionAdapter: () => ({
              getSessionSignal: () => signal,
              refreshAccessToken: async () => { throw makeError(503); },
              onSessionExpired: () => {},
            }),
          },
        };
        const configClient = loadModule<{ preloadApiConfig: () => Promise<void> }>(
          "src/shared/api/axios/instances.ts", mocks,
          { window: {}, fetch: async () => { throw configError; } },
        );
        const configResult = await configClient.preloadApiConfig().then(
          () => undefined,
          (error: unknown) => error,
        );
        if (mode === "production") {
          expect(configResult).toBeInstanceOf(ApiError);
          expect(configResult).toMatchObject({ statusCode: 500, originalError: configError });
        } else expect(configResult).toBeUndefined();
        const { publicClient, authClient } = loadModule<{
          publicClient: AxiosInstance; authClient: AxiosInstance;
        }>("src/shared/api/axios/instances.ts", mocks, {
          window: {}, fetch: async () => ({
            ok: true,
            json: async () => ({ apiUrl: `https://user:${secrets[2]}@fixture.invalid` }),
          }),
        });
        const adapter: AxiosAdapter = async (config) => {
          const error = makeError(config.url?.includes("/private") ? 401 : config.url?.includes("/giveaways/") ? 404 : 400);
          error.config = config;
          throw error;
        };
        publicClient.defaults.adapter = adapter;
        authClient.defaults.adapter = adapter;
        await expect(publicClient.get(`/participant/password?oldPassword=${secrets[2]}`)).rejects.toMatchObject({ statusCode: 400 });
        await expect(authClient.get(`/private?token=${secrets[1]}`)).rejects.toMatchObject({ statusCode: 503 });
        await expect(publicClient.get("/giveaways/active")).rejects.toMatchObject({ statusCode: 404 });
        await expect(authClient.get("/giveaways/active")).rejects.toMatchObject({ statusCode: 404 });
        await expect(publicClient.get("/giveaways/products/1")).rejects.toMatchObject({ statusCode: 404 });
        expectSafe(captured.calls);
        const diagnostics = captured.calls.flat().filter((arg): arg is errorHandler.ApiErrorDiagnostic =>
          typeof arg === "object" && arg !== null && "status" in arg);
        expect(diagnostics.map((item) => item.status)).toEqual(mode === "development" ? [500, 400, 503, 503, 404] : []);
      } finally { captured.restore(); }
    });

    test("product and order mutation callbacks serialize failures", async () => {
      const captured = captureConsole();
      const client = new QueryClient();
      const scope = createPrivateScope(7, () => true);
      const otherScope = createPrivateScope(10, () => true);
      const orderId = 85;
      const cachedCases = [{ orderCase: { orderId, status: "OPEN" }, buyerId: 7, sellerId: 10 }];
      const caseKey = scope.key(orderQueryKeys.cases(orderId));
      const otherCaseKey = otherScope.key(orderQueryKeys.cases(orderId));
      client.setQueryData(caseKey, cachedCases);
      client.setQueryData(otherCaseKey, []);
      const queryMock = {
        useQueryClient: () => client,
      };
      const privateQueryMock = {
        usePrivateScope: () => scope,
        usePrivateMutation: (options: unknown) => options,
      };
      type MutationHooks = Record<string, () => {
        mutationKey?: QueryKey;
        onError?: (error: unknown, variables: unknown) => void | Promise<void>;
      }>;
      const variables: Record<string, unknown> = {
        useExtendProductExpiration: 42, useDeleteProduct: 42,
        useConfirmOrderBySeller: { orderId, comment: "" },
        useConfirmReceiptByCustomer: { orderId, comment: "" },
        useSendOrderBySeller: { orderId, deliveryUrl: "https://fixture.invalid/tracking", comment: "" },
        useCancelOrder: { orderId, closureReason: "OTHER", comment: "Причина" },
      };
      const unexpectedPreflight = () => { throw new Error("An onError callback must not execute a mutation preflight"); };
      try {
        const productHooks = loadModule<MutationHooks>("src/entities/product/model/useProductMutations.ts", {
          "@/shared/lib/query": privateQueryMock,
          "@/shared/lib/errorHandler": errorHandler,
          "@tanstack/react-query": queryMock,
          "@/shared/lib/image": { resetApiImages: async () => undefined },
          "../api/productApi": { productApi: {} },
          "./queryKeys": { productKeys: {} },
        });
        const orderHooks = loadModule<MutationHooks>("src/entities/order/model/useOrderMutations.ts", {
          "@/shared/lib/query": privateQueryMock,
          "@/shared/lib/errorHandler": errorHandler,
          "@tanstack/react-query": queryMock,
          "../api/orderApi": { orderApi: {} },
          "./queryKeys": { orderQueryKeys },
          "./cancellationReserve": { cancellationReserved: unexpectedPreflight },
          "./orderSnapshots": { readParticipantOrders: unexpectedPreflight },
          "../lib/orderPaymentBreakdown": { getOrderPaymentBreakdown: unexpectedPreflight },
          "./orderTermsQueries": {
            casesAllowDelivery: unexpectedPreflight,
            hasCurrentDeliveryVersion: unexpectedPreflight,
            readDeliveryCases: unexpectedPreflight,
          },
        });
        const loggedHooks: string[] = [];
        for (const [name, hook] of Object.entries({ ...productHooks, ...orderHooks })) {
          const { onError, mutationKey } = hook();
          if (!onError) continue;
          const before = captured.calls.length;
          expect(variables, name).toHaveProperty(name);
          await onError(makeError(), variables[name]);
          expect(captured.calls, name).toHaveLength(before + 1);
          if (mutationKey) expect(mutationKey.slice(0, 2)).toEqual(["private", 7]);
          loggedHooks.push(name);
        }
        expect(loggedHooks.sort()).toEqual([
          "useCancelOrder", "useConfirmOrderBySeller", "useConfirmReceiptByCustomer",
          "useDeleteProduct", "useExtendProductExpiration", "useSendOrderBySeller",
        ]);
        expectSafe(captured.calls);
        for (const args of captured.calls) expect(args[1]).toMatchObject({ status: 400, code: "COUNT_INVALID" });
        expect(client.getQueryData(caseKey)).toEqual(cachedCases);
        expect(client.getQueryData(otherCaseKey)).toEqual([]);
        expect(client.isMutating()).toBe(0);
      } finally { client.clear(); scope.dispose(); otherScope.dispose(); captured.restore(); }
    });

    test("BOOKED failures log only safe fields", async () => {
      const captured = captureConsole();
      const failure = makeError();
      const body = JSON.stringify([{ comment: secrets[3], address: secrets[4] }]);
      Object.assign(failure.config!, { data: body, url: "/order/BOOKED" });
      try {
        const { orderApi } = loadModule<typeof import("@/entities/order/api/orderApi")>(
          "src/entities/order/api/orderApi.ts", {
            "@/shared/api": { authClient: { post: async () => { throw failure; } } },
            "@/shared/lib/errorHandler": errorHandler,
            "./orderTextResponse": {},
          },
        );
        const result = await orderApi.createOrder(body, {
          actor: { id: 42, isCurrent: () => true }, signal: new AbortController().signal,
          quote: "fixture-quote", code: null, key: "fixture-key",
        }).then(() => undefined, (error: unknown) => error);
        expect(result).toBe(failure);
        expect(captured.calls).toHaveLength(1);
        expect(captured.calls[0][1]).toMatchObject({ status: 400, code: "COUNT_INVALID", route: "/order/BOOKED" });
        expectSafe(captured.calls);
      } finally { captured.restore(); }
    });

    test("auth initialization and refresh catches keep diagnostics safe", async () => {
      const initial = useAuthStore.getState();
      const getAccess = tokenStorage.getAccessToken;
      const refresh = authApi.refreshAccessToken;
      const captured = captureConsole();
      try {
        tokenStorage.getAccessToken = () => { throw makeError(500); };
        await useAuthStore.getState().initializeAuth();
        tokenStorage.getAccessToken = () => undefined;
        authApi.refreshAccessToken = async () => { throw makeError(401); };
        expect(await useAuthStore.getState().refreshToken()).toBe(false);
        expectSafe(captured.calls);
        expect(captured.calls.flat()).toEqual(expect.arrayContaining([
          expect.objectContaining({ status: 500, code: "COUNT_INVALID" }),
          expect.objectContaining({ status: 401, code: "COUNT_INVALID" }),
        ]));
      } finally {
        captured.restore();
        tokenStorage.getAccessToken = getAccess;
        authApi.refreshAccessToken = refresh;
        useAuthStore.setState(initial, true);
      }
    });

    test("proactive refresh failure logs safely through the real timer callback", async () => {
      const timers: Array<() => Promise<void>> = [];
      const captured = captureConsole();
      try {
        const { tokenRefreshManager } = loadModule<{
          tokenRefreshManager: typeof import("@/shared/lib").tokenRefreshManager;
        }>("src/shared/lib/token/tokenRefreshManager.ts", {
          "../errorHandler": errorHandler,
          "./tokenStorage": { tokenStorage: {
            getAccessToken: () => secrets[0], getRefreshToken: () => secrets[1],
            getTokenCreatedAt: () => Date.now(),
          } },
        }, {
          window: {},
          setTimeout: (callback: () => Promise<void>) => { timers.push(callback); return timers.length; },
          clearTimeout: () => {},
        });
        tokenRefreshManager.init({ refreshToken: async () => { throw makeError(503); }, logout: () => {} });
        expect(timers).toHaveLength(1);
        await timers[0]();
        expectSafe(captured.calls);
        expect(captured.calls.flat()).toEqual(mode === "development" ? expect.arrayContaining([
          expect.objectContaining({ status: 503, code: "COUNT_INVALID" }),
        ]) : []);
        tokenRefreshManager.destroy();
      } finally { captured.restore(); }
    });
  });
}
