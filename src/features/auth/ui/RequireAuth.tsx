"use client";

import { ReactNode, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Box, Button, CircularProgress, Container, Typography } from "@mui/material";
import { useAuth } from "@/entities/session";

const LOGIN_PATH = "/auth/login";

interface RequireAuthProps {
  children: ReactNode;
}

const getLoginRedirectPath = (): string => {
  const redirectPath =
    typeof window === "undefined"
      ? "/dashboard"
      : `${window.location.pathname}${window.location.search}`;
  const params = new URLSearchParams({ redirect: redirectPath });

  return `${LOGIN_PATH}?${params.toString()}`;
};

export function RequireAuth({ children }: RequireAuthProps) {
  const router = useRouter();
  const { isAuthenticated, isInitialized, externalSessionChange } = useAuth();

  useEffect(() => {
    if (isInitialized && !isAuthenticated && !externalSessionChange) {
      router.replace(getLoginRedirectPath());
    }
  }, [isAuthenticated, isInitialized, externalSessionChange, router]);

  if (isInitialized && !isAuthenticated && externalSessionChange) {
    return <Container maxWidth="lg" sx={{ py: 4 }}>
      <Typography sx={{ mb: 2 }}>Войдите в аккаунт, чтобы продолжить.</Typography>
      <Button component={Link} href={getLoginRedirectPath()} variant="contained">Войти</Button>
    </Container>;
  }

  if (!isInitialized || !isAuthenticated) {
    return (
      <Container maxWidth="lg" sx={{ py: { xs: 2, sm: 4 } }}>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            minHeight: 400,
          }}
        >
          <CircularProgress size={40} />
        </Box>
      </Container>
    );
  }

  return children;
}
