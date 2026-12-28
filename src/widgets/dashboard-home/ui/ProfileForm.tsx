"use client";

import { useImageSource } from "@/shared/lib/image";
import { useForm, Controller } from "react-hook-form";
import {
  Box,
  TextField,
  Button,
  CircularProgress,
  Typography,
  Stack,
  Alert,
} from "@mui/material";
import { AvatarUpload } from "@/shared/ui/avatar-upload";
import { PageHeader } from "@/shared/ui/page-header";
import { useImageUpload, useImageCleanup } from "@/features/image-upload";
import { useUpdateUser, UserBaseModel } from "@/entities/user";
import { ImageMetadataFeedback, useImageMetadataQuery } from "@/entities/image";
import { getImageUrl, useUnsavedChanges } from "@/shared/lib";
import { useNotification } from "@/shared/ui/notification";
import { useState, useRef } from "react";
import { usePrivateScope } from "@/shared/lib/query";

interface ProfileFormValues {
  fullName: string;
  phoneNumber: string;
  login: string;
}

interface ProfileFormProps {
  initialData?: UserBaseModel;
  onBack: () => void;
  onSuccess?: () => void;
}

export const ProfileForm: React.FC<ProfileFormProps> = ({
  initialData,
  onBack,
  onSuccess,
}) => {
  const { mutateAsync, isPending } = useUpdateUser();
  const { showNotification } = useNotification();
  const [isSaved, setIsSaved] = useState(false);
  const savedRef = useRef(false);
  const savingRef = useRef(false);
  const scope = usePrivateScope();
  const imageCleanup = useImageCleanup("PARTICIPANT");

  const {
    imagePreview,
    imageError,
    imageState,
    getImageState,
    isUploading,
    handleImageChange,
    removeImage,
  } = useImageUpload("PARTICIPANT");

  const avatarQuery = useImageMetadataQuery(initialData?.imageId);
  const existingImage = avatarQuery.data?.find(image => image.id === initialData?.imageId);
  const { src: existingImagePreview } = useImageSource(getImageUrl(existingImage, "medium"));

  const {
    control,
    handleSubmit,
    formState: { errors, isDirty },
  } = useForm<ProfileFormValues>({
    defaultValues: {
      fullName: initialData?.fullName ?? "",
      phoneNumber: initialData?.phoneNumber ?? "",
      login: initialData?.login ?? "",
    },
  });

  const handleImageChangeWrapper = (file: File) => {
    if (savedRef.current || savingRef.current) return;
    void handleImageChange(file);
  };

  const handleResetImage = () => {
    if (savedRef.current || savingRef.current) return;
    removeImage();
  };

  const isFormChanged = isDirty || imageState.selection.kind !== "unchanged";
  const isLoading = isPending || isUploading;
  const { confirmLeave, markSaved } = useUnsavedChanges(!isSaved && isFormChanged, isLoading || imageCleanup.isCleaning);
  const handleBack = () => { if (confirmLeave()) onBack(); };
  const displayImagePreview = imageState.selection.kind === "unchanged"
    ? existingImagePreview ?? null
    : imagePreview;

  const onSubmit = async (data: ProfileFormValues) => {
    const avatar = getImageState();
    if (savedRef.current || savingRef.current || avatar.status === "uploading" || !scope.isCurrent()) return;
    savingRef.current = true;
    let imageIdToDelete: number | undefined;
    try {
      imageIdToDelete =
        avatar.selection.kind === "explicitlyRemoved"
          ? (initialData?.imageId ?? existingImage?.id)
          : undefined;

      await mutateAsync({
        userData: {
          ...data,
          imageId: avatar.selection.kind === "uploaded" ? avatar.selection.id : null,
          deadlineSending: 0,
          deadlinePayment: 0,
        },
      });
    } catch (error) {
      if (!scope.isCurrent()) return;
      const msg =
        error instanceof Error
          ? error.message
          : "Не удалось сохранить изменения";
      showNotification(msg, "error");
      return;
    } finally {
      savingRef.current = false;
    }
    if (!scope.isCurrent()) return;
    savedRef.current = true;
    markSaved();
    setIsSaved(true);
    if (await imageCleanup.cleanup(imageIdToDelete === undefined ? [] : [imageIdToDelete])) {
      showNotification("Профиль успешно обновлён", "success");
      onSuccess?.();
    }
  };

  const retryImageCleanup = async () => {
    if (await imageCleanup.retry()) {
      showNotification("Профиль успешно обновлён", "success");
      onSuccess?.();
    }
  };

  const statusText = isSaved
    ? "Изменения сохранены."
    : isUploading
    ? "Сначала дождитесь загрузки фото."
    : isFormChanged
      ? "Изменения готовы к сохранению."
      : "Изменений пока нет.";

  return (
    <Box
      sx={{
        width: "100%",
        py: { xs: 1, sm: 3 },
        minWidth: 0,
      }}
    >
      <PageHeader
        title="Редактирование профиля"
        onBack={handleBack}
      />

      {isSaved && (
        <Alert severity={imageCleanup.hasError ? "warning" : "success"} sx={{ mb: 2 }}
          action={imageCleanup.hasError ? (
            <Button disabled={imageCleanup.isCleaning} onClick={() => void retryImageCleanup()} sx={{ minHeight: 44 }}>
              Повторить очистку
            </Button>
          ) : undefined}
        >
          {imageCleanup.hasError
            ? "Профиль сохранён, очистка изображений не завершена."
            : "Профиль сохранён. Выполняется очистка изображений."}
        </Alert>
      )}

      <Box component="form" onSubmit={(event) => handleSubmit(onSubmit)(event)} noValidate sx={{ maxWidth: 960 }}>
        <Box component="fieldset" disabled={isSaved || isPending} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) minmax(0, 2fr)" }, gap: { xs: 2, md: 3 }, alignItems: "start" }}>
            <Stack role="group" aria-label="Фото профиля" spacing={1} sx={{ minWidth: 0, "& .avatar-upload": { p: { xs: 1.25, sm: 2.5 } } }}>
              <AvatarUpload
                imagePreview={displayImagePreview}
                imageError={imageError}
                isUploading={isUploading}
                onImageChange={handleImageChangeWrapper}
                onDeleteImage={handleResetImage}
              />
              {imageState.selection.kind === "unchanged" && <ImageMetadataFeedback query={avatarQuery} />}
            </Stack>

            <Stack role="group" aria-label="Основные данные" spacing={{ xs: 1.5, sm: 2.5 }} sx={{ minWidth: 0 }}>
              <Controller
                name="login"
                control={control}
                rules={{
                  required: "Введите логин",
                  minLength: { value: 2, message: "Минимум 2 символа" },
                  maxLength: { value: 30, message: "Максимум 30 символов" },
                  pattern: {
                    value: /^[a-zA-Z0-9_.-]+$/,
                    message: "Только латинские буквы, цифры и символы _.-",
                  },
                }}
                render={({ field: { ref, ...field } }) => (
                  <TextField
                    {...field}
                    inputRef={ref}
                    fullWidth
                    label="Логин"
                    placeholder="misterBob"
                    error={!!errors.login}
                    helperText={errors.login?.message}
                    autoComplete="username"
                  />
                )}
              />

              <Controller
                name="fullName"
                control={control}
                rules={{
                  required: "Введите имя",
                  minLength: { value: 2, message: "Минимум 2 символа" },
                  maxLength: { value: 100, message: "Максимум 100 символов" },
                }}
                render={({ field: { ref, ...field } }) => (
                  <TextField
                    {...field}
                    inputRef={ref}
                    fullWidth
                    label="Имя и фамилия"
                    placeholder="Иван Иванов"
                    error={!!errors.fullName}
                    helperText={errors.fullName?.message}
                    autoComplete="name"
                  />
                )}
              />

              <Controller
                name="phoneNumber"
                control={control}
                rules={{
                  pattern: {
                    value:
                      /^(\+7|8)[\s\-]?\(?[0-9]{3}\)?[\s\-]?[0-9]{3}[\s\-]?[0-9]{2}[\s\-]?[0-9]{2}$/,
                    message: "Некорректный номер телефона",
                  },
                }}
                render={({ field: { ref, ...field } }) => (
                  <TextField
                    {...field}
                    inputRef={ref}
                    fullWidth
                    label="Телефон"
                    placeholder="+7 (999) 123-45-67"
                    error={!!errors.phoneNumber}
                    helperText={errors.phoneNumber?.message}
                    inputProps={{ inputMode: "tel" }}
                    autoComplete="tel"
                  />
                )}
              />
            </Stack>
          </Box>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1}
            alignItems={{ xs: "stretch", sm: "center" }}
            justifyContent="space-between"
            sx={{ mt: { xs: 2, sm: 3 } }}
          >
            <Typography variant="body2" color="text.secondary">
              {statusText}
            </Typography>

            <Button
              type="submit"
              variant="contained"
              size="large"
              disabled={isSaved || isLoading || !isFormChanged}
              sx={{
                width: { xs: "100%", sm: "auto" },
                minWidth: { sm: 220 },
                py: 1.25,
                fontWeight: 700,
              }}
            >
              {isLoading ? (
                <>
                  <CircularProgress
                    size={22}
                    sx={{ mr: 1 }}
                    color="inherit"
                  />
                  {isUploading ? "Загружаем фото..." : "Сохраняем..."}
                </>
              ) : (
                "Сохранить изменения"
              )}
            </Button>
          </Stack>
        </Box>
      </Box>
    </Box>
  );
};
