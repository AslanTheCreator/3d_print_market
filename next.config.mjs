/** @type {import('next').NextConfig} */
const isDevelopment = process.env.NODE_ENV === "development";
// Явный local-production opt-in используется также для MinIO на DEV-стенде.
const allowPrivateImageIp = process.env.ALLOW_LOCAL_API_URL === "true";
const allowLocalImages = isDevelopment || allowPrivateImageIp;
const imageSources = [
  "'self'",
  "data:",
  "blob:",
  "https://mc.yandex.ru",
  "https://cdn.figurzilla.ru",
  "http://109.173.73.69:9000",
  ...(allowLocalImages ? ["http://localhost:9000", "http://127.0.0.1:9000"] : []),
];

const cspDirectives = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  [
    "script-src",
    "'self'",
    "'unsafe-inline'",
    ...(isDevelopment ? ["'unsafe-eval'"] : []),
    "https://mc.yandex.ru",
    "https://yastatic.net",
  ].join(" "),
  "style-src 'self' 'unsafe-inline'",
  `img-src ${imageSources.join(" ")}`,
  "font-src 'self' data:",
  "connect-src 'self' http: https: ws: wss:",
  "frame-src 'self' https://mc.yandex.ru https://yandex.ru https://*.yandex.ru",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
].join("; ");

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: cspDirectives,
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), fullscreen=(self)",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

const nextConfig = {
  output: "standalone",
  outputFileTracingIncludes: {
    // Turbopack traces the Sharp binding on Windows, but omits its DLLs.
    "/*": ["./node_modules/@img/sharp-win32-*/lib/*.dll"],
  },
  poweredByHeader: false,
  images: {
    qualities: [75, 100],
    minimumCacheTTL: 60,
    // Storage/CDN patterns must not follow redirects into the age-gated API.
    maximumRedirects: 0,
    dangerouslyAllowLocalIP: allowPrivateImageIp,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cdn.figurzilla.ru",
      },
      {
        protocol: "http",
        hostname: "109.173.73.69",
        port: "9000",
      },
      ...(allowLocalImages
        ? [
            {
              protocol: "http",
              hostname: "localhost",
              port: "9000",
            },
            {
              protocol: "http",
              hostname: "127.0.0.1",
              port: "9000",
            },
          ]
        : []),
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
