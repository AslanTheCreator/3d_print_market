import { useId } from "react";
import {
  FormControl,
  FormLabel,
  Button,
  Box,
  Card,
  CardContent,
  Typography,
  IconButton,
  Stack,
  Chip,
  Radio,
  alpha,
  useTheme,
} from "@mui/material";
import {
  Delete,
  Edit,
  Home,
  RadioButtonChecked,
  RadioButtonUnchecked,
  Add,
} from "@mui/icons-material";
import { Address } from "../model/types";
import { AddressSelectorSkeleton } from "./AddressSelectorSkeleton";

interface AddressSelectorProps {
  addresses: Address[];
  compact?: boolean;
  isLoading: boolean;
  selectedAddressId?: number;
  onAddressSelect: (address: Address) => void;
  onAddNewAddress?: () => void;
  onEditAddress?: (address: Address) => void;
  onDeleteAddress?: (address: Address) => void;
  showRadio?: boolean;
  showEditButton?: boolean;
  showDeleteButton?: boolean;
  showAddButton?: boolean;
}

export const AddressSelector = ({
  addresses,
  compact = false,
  selectedAddressId,
  onAddressSelect,
  onAddNewAddress,
  onEditAddress,
  onDeleteAddress,
  isLoading,
  showRadio = true,
  showEditButton = false,
  showDeleteButton = false,
  showAddButton = false,
}: AddressSelectorProps) => {
  const theme = useTheme();
  const radioGroup = useId();
  const compactCheckout = compact && showRadio;

  if (isLoading) {
    return (
      <AddressSelectorSkeleton
        compact={compactCheckout}
        count={compactCheckout ? 1 : undefined}
        showRadio={showRadio}
        showEditButton={showEditButton}
        showDeleteButton={showDeleteButton}
        showAddButton={showAddButton}
      />
    );
  }

  if (!addresses || (addresses.length === 0 && showAddButton)) {
    return (
      <Box
        sx={{
          textAlign: "center",
          py: compactCheckout ? { xs: 1.5, sm: 3 } : 4,
          px: 2,
          border: `2px dashed ${theme.palette.divider}`,
          borderRadius: 2,
          bgcolor: alpha(theme.palette.primary.main, 0.02),
        }}
      >
        <Home
          sx={{
            fontSize: 48,
            display: compactCheckout ? { xs: "none", sm: "inline-block" } : undefined,
            color: theme.palette.text.disabled,
            mb: 2,
          }}
        />
        <Typography variant="body1" color="text.secondary" gutterBottom>
          У вас пока нет сохраненных адресов
        </Typography>
        <Button
          variant="contained"
          startIcon={<Add />}
          onClick={onAddNewAddress}
          sx={{
            mt: compactCheckout ? 1 : 2,
            minHeight: compactCheckout ? 44 : undefined,
            width: { xs: "100%", sm: "auto" },
          }}
        >
          Добавить адрес
        </Button>
      </Box>
    );
  }

  return (
    <FormControl component="fieldset" fullWidth>
      {showRadio && addresses.length > 0 && (
        <FormLabel
          component="legend"
          sx={{
            mb: compactCheckout ? 1 : 2,
            fontSize: "1rem",
            fontWeight: 600,
            color: "text.primary",
          }}
        >
          Выберите адрес доставки
        </FormLabel>
      )}

      <Stack spacing={compactCheckout ? 1 : 2}>
        {addresses.map((address) => {
          const isSelected = selectedAddressId === address.id;

          return (
            <Card
              key={address.id}
              sx={{
                position: "relative",
                cursor: showRadio ? "pointer" : "default",
                transition: "all 0.2s ease-in-out",
                border: `2px solid ${
                  isSelected
                    ? theme.palette.primary.main
                    : theme.palette.divider
                }`,
                boxShadow: isSelected
                  ? `0 0 0 1px ${
                      theme.palette.primary.main
                    }, 0 4px 12px ${alpha(theme.palette.primary.main, 0.15)}`
                  : "none",
                bgcolor: isSelected
                  ? alpha(theme.palette.primary.main, 0.02)
                  : "background.paper",
                "&:hover": {
                  borderColor: isSelected
                    ? theme.palette.primary.main
                    : theme.palette.primary.light,
                  boxShadow: `0 2px 8px ${alpha(
                    theme.palette.primary.main,
                    0.1,
                  )}`,
                  transform: "translateY(-2px)",
                },
              }}
              onClick={showRadio ? () => onAddressSelect(address) : undefined}
            >
              <CardContent
                sx={{
                  p: { xs: compactCheckout ? 1 : 2, sm: 2.5 },
                  "&:last-child": { pb: { xs: compactCheckout ? 1 : 2, sm: 2.5 } },
                }}
              >
                <Box
                  display="flex"
                  alignItems="flex-start"
                  justifyContent="space-between"
                  gap={2}
                  sx={{ flexDirection: { xs: compact ? "column" : "row", md: "row" } }}
                >
                  {/* Левая часть: иконка/радио + информация */}
                  <Box display="flex" alignItems="flex-start" gap={compactCheckout ? 1 : 2} flex={1} minWidth={0}>
                    {showRadio ? (
                      <Radio name={radioGroup} checked={isSelected} icon={<RadioButtonUnchecked />} checkedIcon={<RadioButtonChecked />}
                        onClick={event => event.stopPropagation()} onChange={() => onAddressSelect(address)}
                        inputProps={{ "aria-label": `Выбрать адрес: ${address.fullAddress}` }}
                        sx={{ minWidth: 44, minHeight: 44, "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main" } }} />
                    ) : (
                      <Box
                        sx={{
                          p: 1,
                          borderRadius: 2,
                          bgcolor: alpha(theme.palette.primary.main, 0.08),
                          color: "accent.primary",
                          display: { xs: "none", sm: compact ? "none" : "flex", md: "flex" },
                        }}
                      >
                        <Home />
                      </Box>
                    )}

                    <Box flex={1} minWidth={0} sx={{ overflowWrap: "anywhere" }}>
                      <Typography
                        variant="body1"
                        fontWeight={isSelected ? 600 : 500}
                        sx={{
                          mb: 0.5,
                          color: isSelected ? "accent.primary" : "text.primary",
                        }}
                      >
                        {address.street} {address.houseNumber}
                        {address.apartmentNumber &&
                          `, кв. ${address.apartmentNumber}`}
                      </Typography>

                      <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ mb: 1 }}
                      >
                        {address.city}, {address.country}
                      </Typography>

                      {compact && <Typography variant="body2" color="text.secondary" sx={{ display: { xs: "block", md: "none" } }}>Индекс: {address.index}</Typography>}
                      <Chip
                        label={`Индекс: ${address.index}`}
                        size="small"
                        sx={{
                          display: { xs: compact ? "none" : "inline-flex", md: "inline-flex" },
                          height: 24,
                          fontSize: "0.75rem",
                          bgcolor: alpha(theme.palette.secondary.main, 0.08),
                          color: "accent.secondary",
                          fontWeight: 500,
                        }}
                      />
                    </Box>
                  </Box>

                  {(showEditButton || showDeleteButton) && (
                    <Stack direction="row" spacing={0.5} sx={{ alignSelf: "flex-end" }}>
                      {showEditButton && onEditAddress && (
                        <IconButton
                          size="small"
                          aria-label={`Редактировать адрес: ${address.street} ${address.houseNumber}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onEditAddress(address);
                          }}
                          sx={{
                            color: "text.secondary",
                            transition: "all 0.2s",
                            "&:hover": {
                              color: "accent.primary",
                              bgcolor: alpha(theme.palette.primary.main, 0.08),
                            },
                          }}
                        >
                          <Edit />
                        </IconButton>
                      )}

                      {showDeleteButton && onDeleteAddress && (
                        <IconButton
                          size="small"
                          aria-label={`Удалить адрес: ${address.street} ${address.houseNumber}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onDeleteAddress(address);
                          }}
                          sx={{
                            color: "text.secondary",
                            transition: "all 0.2s",
                            "&:hover": {
                              color: "error.main",
                              bgcolor: alpha(theme.palette.error.main, 0.08),
                            },
                          }}
                        >
                          <Delete />
                        </IconButton>
                      )}
                    </Stack>
                  )}
                </Box>
              </CardContent>
            </Card>
          );
        })}
      </Stack>

      {showAddButton && onAddNewAddress && (
        <Button
          variant="outlined"
          startIcon={<Add />}
          onClick={onAddNewAddress}
          size="large"
          sx={{
            mt: compactCheckout ? 1 : 3,
            minHeight: compactCheckout ? 44 : undefined,
            alignSelf: "flex-start",
            minWidth: { xs: "100%", sm: 200 },
            fontWeight: 600,
          }}
        >
          Добавить новый адрес
        </Button>
      )}
    </FormControl>
  );
};
