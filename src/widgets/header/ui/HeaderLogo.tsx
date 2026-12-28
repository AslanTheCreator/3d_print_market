import Image from "next/image";
import Link from "next/link";
import { Stack, Box, Typography } from "@mui/material";
import Logo from "@/shared/assets/logo/logo-desktop.webp";
import { HeaderCategoryButton } from "./HeaderCategoryButton";
import { LOGO_SIZES } from "../model/constants";

export const HeaderLogo = () => {
  return (
    <Stack
      direction="row"
      alignItems="center"
      gap={{ xs: 0, md: 1.5 }}
      sx={{
        gridArea: "logo",
        position: "relative",
        minWidth: 60,
        alignSelf: "stretch",
        display: { xs: "none", md: "flex" },
      }}
    >
      <Link
        href="/"
        aria-label="Figurzilla"
        style={{ color: "inherit", textDecoration: "none" }}
      >
        <Stack direction="row" alignItems="center" gap={1}>
          <Box
            data-testid="header-brand"
            sx={{
              display: "flex",
              flexShrink: 0,
              position: "relative",
              isolation: "isolate",
              "&::before": {
                content: '""',
                position: "absolute",
                left: "25%",
                right: "3%",
                bottom: 1,
                height: 7,
                background: "radial-gradient(ellipse, rgba(20, 42, 52, 0.65) 0%, rgba(20, 42, 52, 0.26) 45%, transparent 76%)",
                pointerEvents: "none",
                zIndex: -1,
              },
              "& img": {
                display: "block",
                width: LOGO_SIZES.desktop.width,
                height: LOGO_SIZES.desktop.height,
                objectFit: "contain",
              },
            }}
          >
            <Image
              src={Logo}
              alt=""
              aria-hidden
              width={LOGO_SIZES.desktop.width}
              height={LOGO_SIZES.desktop.height}
              sizes={`${LOGO_SIZES.desktop.width}px`}
            />
          </Box>

          <Typography
            component="span"
            sx={{
              display: "inline",
              fontSize: { md: "1.45rem", lg: "1.75rem" },
              fontWeight: 800,
              letterSpacing: 0,
              lineHeight: 1,
              textTransform: "uppercase",
              whiteSpace: "nowrap",
            }}
          >
            <Box component="span" sx={{ color: "primary.main" }}>
              FIGUR
            </Box>
            <Box component="span" sx={{ color: "common.white" }}>
              ZILLA
            </Box>
          </Typography>
        </Stack>
      </Link>

      <Box
        sx={{
          position: "static",
          display: "flex",
        }}
      >
        <HeaderCategoryButton />
      </Box>
    </Stack>
  );
};
