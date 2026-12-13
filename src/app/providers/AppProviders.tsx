"use client";

import { type ReactNode, useLayoutEffect } from "react";
import { AppRouterCacheProvider } from "@mui/material-nextjs/v16-appRouter";
import { ThemeProvider } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import theme from "@/app/config/theme";
import { QueryProvider } from "./QueryProvider";
import { AuthProvider } from "./AuthProvider";
import { PrivateDataBoundary } from "./PrivateDataBoundary";
import { useUnsavedChangesNavigation } from "@/shared/lib";
import { observeProductDetailHistory } from "@/widgets/product-details";

interface AppProvidersProps {
  children: ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  useUnsavedChangesNavigation();
  useLayoutEffect(observeProductDetailHistory, []);
  return (
    <AppRouterCacheProvider options={{ enableCssLayer: true }}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <AuthProvider>
          <QueryProvider><PrivateDataBoundary>{children}</PrivateDataBoundary></QueryProvider>
        </AuthProvider>
      </ThemeProvider>
    </AppRouterCacheProvider>
  );
}
