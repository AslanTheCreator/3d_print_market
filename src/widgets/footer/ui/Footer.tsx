"use client";

import Link from "next/link";
import { Box, Typography, Container, Stack, ButtonBase } from "@mui/material";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import { useId, useState } from "react";
import { SITE_INFO, SITE_ROUTES } from "@/shared/config";

const footerColumns = [
  {
    title: "Покупателям",
    links: [
      { label: "Каталог", href: "/catalog/search" },
      { label: "Избранное", href: "/favorites" },
      { label: "Корзина", href: "/checkout" },
    ],
  },
  {
    title: "Продавцам",
    links: [
      { label: "Разместить товар", href: "/dashboard/products/new" },
      { label: "Мои товары", href: "/dashboard/products" },
      { label: "Продажи", href: "/dashboard/sales" },
    ],
  },
  {
    title: "Компания",
    links: [
      { label: "О нас", href: SITE_ROUTES.about },
      { label: "Контакты", href: SITE_ROUTES.contacts },
    ],
  },
  {
    title: "Документы",
    links: [
      { label: "Пользовательское соглашение", href: SITE_ROUTES.userAgreement },
      { label: "Конфиденциальность", href: SITE_ROUTES.privacy },
    ],
  },
] as const;

export const Footer = ({ mobileCompact = false }: { mobileCompact?: boolean }) => {
  const disclosureId = useId();
  const [expanded, setExpanded] = useState<string[]>([]);

  const toggle = (title: string) => {
    setExpanded((current) => current.includes(title)
      ? current.filter((item) => item !== title)
      : [...current, title]);
  };

  return (
    <Box
      component="footer"
      sx={{
        mt: mobileCompact ? { xs: 2, md: 7 } : { xs: 3, md: 7 },
        bgcolor: "rgba(122, 212, 238, 0.12)",
        borderTop: "1px solid rgba(84, 197, 229, 0.28)",
      }}
    >
      <Container>
        {mobileCompact && (
          <Stack
            component="nav"
            aria-label="Информация о сервисе"
            sx={{ display: { xs: "flex", md: "none" }, py: 1 }}
          >
            {[footerColumns[2].links[1], ...footerColumns[3].links].map((link) => (
              <Typography
                key={link.href}
                component={Link}
                href={link.href}
                variant="body2"
                sx={{ minHeight: 44, display: "flex", alignItems: "center", width: "fit-content" }}
              >
                {link.label}
              </Typography>
            ))}
          </Stack>
        )}
        <Box
          sx={{
            display: mobileCompact ? { xs: "none", md: "grid" } : "grid",
            gridTemplateColumns: {
              xs: "1fr",
              md: "repeat(4, minmax(0, 1fr))",
            },
            gap: { xs: 0, md: 6 },
            py: { xs: 1, md: 5 },
          }}
        >
          {footerColumns.map((column, index) => {
            const isExpanded = expanded.includes(column.title);
            const panelId = `${disclosureId}-${index}`;

            return (
              <Stack key={column.title} spacing={{ xs: 0, md: 1.25 }} sx={{ minWidth: 0, borderBottom: { xs: "1px solid rgba(33, 33, 33, 0.08)", md: "none" } }}>
                <Box sx={{ position: "relative", minHeight: { xs: 44, md: "auto" }, display: "flex", alignItems: "center" }}>
                  <Typography variant="subtitle1" fontWeight={700} sx={{ pr: { xs: 4, md: 0 } }}>
                    {column.title}
                  </Typography>
                  <ButtonBase
                    type="button"
                    aria-label={column.title}
                    aria-expanded={isExpanded}
                    aria-controls={panelId}
                    onClick={() => toggle(column.title)}
                    sx={{
                      display: { xs: "flex", md: "none" },
                      position: "absolute",
                      inset: 0,
                      minHeight: 44,
                      justifyContent: "flex-end",
                      textAlign: "left",
                      borderRadius: 1,
                      "&:focus-visible": { outline: "2px solid", outlineColor: "primary.dark", outlineOffset: -2 },
                    }}
                  >
                    <ExpandMoreRounded aria-hidden sx={{ transform: isExpanded ? "rotate(180deg)" : "none" }} />
                  </ButtonBase>
                </Box>
                <Stack id={panelId} spacing={{ xs: 0, md: 1 }} sx={{ display: { xs: isExpanded ? "flex" : "none", md: "flex" }, pb: { xs: isExpanded ? 1 : 0, md: 0 } }}>
                  {column.links.map((link) => {
                    const shouldDisablePrefetch =
                      link.href.startsWith("/dashboard");

                    return (
                      <Typography
                        key={link.href}
                        component={Link}
                        href={link.href}
                        prefetch={shouldDisablePrefetch ? false : undefined}
                        variant="body2"
                        color="text.secondary"
                        sx={{
                          width: "fit-content",
                          maxWidth: "100%",
                          overflowWrap: "anywhere",
                          display: { xs: "flex", md: "inline" },
                          alignItems: "center",
                          minHeight: { xs: 44, md: "auto" },
                          transition: "color 0.2s ease",
                          "&:hover": {
                            color: "accent.primary",
                          },
                        }}
                      >
                        {link.label}
                      </Typography>
                  );
                })}
              </Stack>
            </Stack>
            );
          })}
        </Box>

        <Stack
          direction={{ xs: "column", sm: "row" }}
          justifyContent="space-between"
          alignItems={{ xs: "flex-start", sm: "center" }}
          spacing={1}
          sx={{
            py: { xs: 1.5, md: 2.5 },
            borderTop: "1px solid rgba(33, 33, 33, 0.08)",
          }}
        >
          <Typography variant="body2" color="text.secondary" sx={{ fontSize: { xs: "0.75rem", md: "0.875rem" } }}>
            © 2026 {SITE_INFO.name}. Все права защищены.
          </Typography>
          <Typography
            component="a"
            href={`mailto:${SITE_INFO.email}`}
            variant="body2"
            color="text.secondary"
            sx={{
              display: { xs: mobileCompact ? "none" : "flex", md: "inline" },
              alignItems: "center",
              minHeight: { xs: 44, md: "auto" },
              maxWidth: "100%",
              overflowWrap: "anywhere",
              transition: "color 0.2s ease",
              "&:hover": {
                color: "accent.primary",
              },
            }}
          >
            {SITE_INFO.email}
          </Typography>
        </Stack>
      </Container>
    </Box>
  );
};
