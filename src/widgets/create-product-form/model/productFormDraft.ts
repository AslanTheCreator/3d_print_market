"use client";

import type { InitialImageUploadState } from "@/features/image-upload";
import { imageApi } from "@/entities/image";
import { getImageUrl } from "@/shared/lib";
import type { ImageMetadata, ImageResponse } from "@/entities/image";
import {
  defaultProductFormValues,
  isEditableAvailability,
  type ProductFormData,
} from "@/entities/product";

const PRODUCT_FORM_DRAFT_KEY = "create-product-form-draft";
const PRODUCT_FORM_CURRENCIES = ["RUB", "USD", "EUR", "GBP", "JPY", "CNY"];
let memoryProductFormDraft: ProductFormDraft | null = null;
let hasUnsavedMemoryDraft = false;
let memoryOwner: number | null = null;
let draftRevision = 0;

export const getProductFormDraftRevision = () => draftRevision;

export type ProductFormDraftStatus = "empty" | "saved" | "memory" | "error";

interface ProductFormDraft {
  imageIds: number[];
  images: InitialImageUploadState[];
  values: ProductFormData;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isCurrency = (value: unknown): value is ProductFormData["currency"] =>
  typeof value === "string" && PRODUCT_FORM_CURRENCIES.includes(value);

const isAvailability = (
  value: unknown,
): value is ProductFormData["availability"] =>
  isEditableAvailability(value);

const readString = (
  source: Record<string, unknown>,
  key: keyof ProductFormData,
): string => {
  const value = source[key];
  return typeof value === "string"
    ? value
    : (defaultProductFormValues[key] as string);
};

const readCategoryIds = (value: unknown): number[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is number => Number.isFinite(item));
};

const readImageIds = (value: unknown): number[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(
    (item): item is number => Number.isInteger(item) && item > 0,
  );
};

export const isProductFormDraftEmpty = (draft: ProductFormDraft): boolean =>
  draft.imageIds.length === 0 &&
  draft.values.categoryIds.length === 0 &&
  draft.values.name === defaultProductFormValues.name &&
  draft.values.price === defaultProductFormValues.price &&
  draft.values.currency === defaultProductFormValues.currency &&
  draft.values.description === defaultProductFormValues.description &&
  draft.values.availability === defaultProductFormValues.availability &&
  draft.values.prepaymentAmount === defaultProductFormValues.prepaymentAmount &&
  draft.values.count === defaultProductFormValues.count &&
  draft.values.originality === defaultProductFormValues.originality &&
  draft.values.externalUrl === defaultProductFormValues.externalUrl;

const parseProductFormDraft = (value: unknown): ProductFormDraft | null => {
  if (!isRecord(value) || !isRecord(value.values)) {
    return null;
  }

  const { values } = value;

  return {
    imageIds: readImageIds(value.imageIds),
    images: [],
    values: {
      categoryIds: readCategoryIds(values.categoryIds),
      name: readString(values, "name"),
      price: readString(values, "price"),
      currency: isCurrency(values.currency)
        ? values.currency
        : defaultProductFormValues.currency,
      description: readString(values, "description"),
      availability: isAvailability(values.availability)
        ? values.availability
        : values.availability === undefined && values.isPreorder === true
          ? "PREORDER"
          : defaultProductFormValues.availability,
      prepaymentAmount: readString(values, "prepaymentAmount"),
      count: readString(values, "count"),
      originality: readString(values, "originality"),
      externalUrl: readString(values, "externalUrl"),
    },
  };
};

const mergeMemoryImages = (draft: ProductFormDraft): ProductFormDraft => {
  const imageIds = new Set(draft.imageIds);
  const images =
    memoryProductFormDraft?.images.filter((image) => imageIds.has(image.id)) ??
    [];

  return {
    ...draft,
    images,
  };
};

const serializeProductFormDraft = (
  draft: ProductFormDraft,
): Omit<ProductFormDraft, "images"> => ({
  imageIds: draft.imageIds,
  values: draft.values,
});

const getDraftStorage = (): Storage | null => {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
};

export const readProductFormDraft = (owner: number): ProductFormDraft | null => {
  if (memoryOwner !== owner) {
    releaseMemoryPreviews();
    memoryProductFormDraft = null;
    hasUnsavedMemoryDraft = false;
    memoryOwner = owner;
  }
  if (hasUnsavedMemoryDraft) return memoryProductFormDraft;
  const storage = getDraftStorage();

  if (!storage) {
    return memoryProductFormDraft;
  }

  try {
    const rawDraft = storage.getItem(PRODUCT_FORM_DRAFT_KEY);
    const saved: unknown = rawDraft ? JSON.parse(rawDraft) : null;
    const draft = isRecord(saved) && saved.owner === owner
      ? parseProductFormDraft(saved) : null;
    if (rawDraft && !draft) storage.removeItem(PRODUCT_FORM_DRAFT_KEY);
    const draftWithMemoryImages = draft ? mergeMemoryImages(draft) : null;
    memoryProductFormDraft = draftWithMemoryImages;
    return draftWithMemoryImages;
  } catch {
    return memoryProductFormDraft;
  }
};

export const writeProductFormDraft = (draft: ProductFormDraft, owner: number): ProductFormDraftStatus => {
  if (memoryOwner !== owner || !memoryProductFormDraft ||
    JSON.stringify(serializeProductFormDraft(memoryProductFormDraft)) !== JSON.stringify(serializeProductFormDraft(draft))) {
    draftRevision++;
  }
  if (memoryOwner !== owner) {
    releaseMemoryPreviews();
    memoryOwner = owner;
  }
  const storage = getDraftStorage();

  if (isProductFormDraftEmpty(draft)) {
    return clearProductFormDraft();
  }

  memoryProductFormDraft = draft;
  hasUnsavedMemoryDraft = true;
  if (!storage) return "memory";

  try {
    storage.setItem(
      PRODUCT_FORM_DRAFT_KEY,
      JSON.stringify({ ...serializeProductFormDraft(draft), owner }),
    );
    hasUnsavedMemoryDraft = false;
    return "saved";
  } catch {
    return "memory";
  }
};

const getImageResponsePreview = (
  image: ImageResponse | undefined,
): string | null => {
  if (!image?.contentType || !image.imageData) {
    return null;
  }

  return `data:${image.contentType};base64,${image.imageData}`;
};

const loadProductFormDraftImagesFromContent = async (
  imageIds: number[],
): Promise<InitialImageUploadState[]> => {
  const images = await Promise.all(
    imageIds.map(async (imageId) => {
      const [image] = await imageApi.getImages(imageId, true);
      const preview = getImageResponsePreview(image);

      if (!preview) {
        return null;
      }

      return {
        id: imageId,
        preview,
      };
    }),
  );

  return images.filter((image): image is InitialImageUploadState => !!image);
};

const releaseMemoryPreviews = () => {
  for (const image of memoryProductFormDraft?.images ?? []) {
    if (image.preview?.startsWith("blob:")) URL.revokeObjectURL(image.preview);
  }
};

export const ownsProductFormDraftPreview = (preview: string): boolean =>
  memoryProductFormDraft?.images.some((image) => image.preview === preview) ?? false;

export const clearProductFormDraftMemory = () => {
  draftRevision++;
  releaseMemoryPreviews();
  memoryProductFormDraft = null;
  memoryOwner = null;
  hasUnsavedMemoryDraft = false;
};

export const clearProductFormDraft = (expectedRevision?: number): ProductFormDraftStatus => {
  if (expectedRevision !== undefined && expectedRevision !== draftRevision) {
    return hasUnsavedMemoryDraft ? "memory" : "saved";
  }
  draftRevision++;
  releaseMemoryPreviews();
  const storage = getDraftStorage();
  memoryProductFormDraft = null;
  hasUnsavedMemoryDraft = true;

  if (!storage) return "error";

  try {
    storage.removeItem(PRODUCT_FORM_DRAFT_KEY);
    hasUnsavedMemoryDraft = false;
    return "empty";
  } catch {
    return "error";
  }
};

export const loadProductFormDraftImages = async (
  imageIds: number[],
): Promise<InitialImageUploadState[]> => {
  let images: ImageMetadata[];

  try {
    images = await imageApi.getImageMetadata(imageIds, undefined, true);
  } catch {
    return loadProductFormDraftImagesFromContent(imageIds);
  }

  const metadataImages = images
    .map((image) => {
      const preview = getImageUrl(image, "medium");

      if (!preview) {
        return null;
      }

      return {
        id: image.id,
        preview,
      };
    })
    .filter((image): image is InitialImageUploadState => image !== null);

  if (metadataImages.length === imageIds.length) {
    return metadataImages;
  }

  return loadProductFormDraftImagesFromContent(imageIds);
};
