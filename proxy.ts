import { NextResponse, type NextRequest } from "next/server";

const ACCESS_TOKEN_COOKIE = "access_token";
const REFRESH_TOKEN_COOKIE = "refresh_token";
const LOGIN_PATH = "/auth/login";

const hasAuthCookie = (request: NextRequest): boolean =>
  Boolean(
    request.cookies.get(ACCESS_TOKEN_COOKIE)?.value ||
      request.cookies.get(REFRESH_TOKEN_COOKIE)?.value,
  );

function isLegacyProductImage(source: string | null): boolean {
  if (!source) return false;
  try {
    const pathname = decodeURIComponent(new URL(source, "https://image.invalid").pathname);
    return pathname.split("/").includes("product-bucket");
  } catch {
    return false;
  }
}

export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/_next/image") {
    // Older deployments could cache product bytes before the server changed access.
    if (isLegacyProductImage(request.nextUrl.searchParams.get("url"))) {
      return new NextResponse("Legacy product images are unavailable through the optimizer", {
        status: 400,
        headers: { "Cache-Control": "no-store" },
      });
    }
    return NextResponse.next();
  }
  if (hasAuthCookie(request)) {
    return NextResponse.next();
  }

  const loginUrl = request.nextUrl.clone();
  const redirectPath = `${request.nextUrl.pathname}${request.nextUrl.search}`;

  loginUrl.pathname = LOGIN_PATH;
  loginUrl.search = "";
  loginUrl.searchParams.set("redirect", redirectPath);

  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/_next/image", "/dashboard", "/dashboard/:path*", "/admin", "/admin/:path*"],
};
