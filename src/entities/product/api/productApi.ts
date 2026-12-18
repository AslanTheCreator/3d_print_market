import { ProductCreateModel } from "../model/types";
import { attachImages, imageApi } from "@/entities/image/@x/product";
import { authClient, publicClient } from "@/shared/api";
import { ApiError } from "@/shared/lib/errorHandler";
import { ProductNotFoundError } from "../lib/ProductNotFoundError";
import { buildProductRequest } from "../lib/buildProductRequest";
import type { FetchProductsParams } from "../model/productRequest";
import type { Product, ProductDetail, ProductDto } from "../model/types";
import { isEditableAvailability } from "../model/form";

const API_URL_PRODUCT = `/product`;
const API_URL = `/products`;

interface ProductSitemapItem {
  id: number;
  createdAt: string;
}

const getProductDtos = async (
  params: FetchProductsParams,
  authenticated = false,
  signal?: AbortSignal,
): Promise<ProductDto[]> => {
  const requestData = buildProductRequest(params);
  const client = authenticated ? authClient : publicClient;
  const { data } = await client.post<ProductDto[]>(
    `${API_URL}/find`,
    requestData,
    { signal },
  );

  return data;
};

export const productApi = {
  getProducts: async (
    params: FetchProductsParams,
    authenticated = false,
    signal?: AbortSignal,
  ): Promise<Product[]> => {
    const data = await getProductDtos(params, authenticated, signal);

    return attachImages<ProductDto, Product>(data, (p) => p.imageId, signal, authenticated);
  },

  getProductSitemapItems: async (
    params: FetchProductsParams,
  ): Promise<ProductSitemapItem[]> => {
    const data = await getProductDtos(params);

    return data.map((product) => ({
      id: product.id,
      createdAt: product.createdAt,
    }));
  },

  getUserProducts: async (params: FetchProductsParams, signal?: AbortSignal): Promise<ProductDto[]> => {
    const requestData = buildProductRequest(params);
    const { data } = await authClient.post<ProductDto[]>(
      `${API_URL}/my`,
      requestData,
      { signal },
    );

    return data;
  },

  findProductNames: async (name: string, authenticated = false, signal?: AbortSignal): Promise<string[]> => {
    const client = authenticated ? authClient : publicClient;
    const { data } = await client.post<string[]>(
      `${API_URL}/names/find`,
      undefined,
      {
        params: { name },
        signal,
      },
    );

    return data;
  },

  getProductById: async (
    id: number,
    { authenticated = false, signal, editOwnerId }: { authenticated?: boolean; signal?: AbortSignal; editOwnerId?: number } = {},
  ): Promise<ProductDetail> => {
    const forEdit = editOwnerId !== undefined;
    const client = authenticated || forEdit ? authClient : publicClient;
    const { data } = await client.get<ProductDetail>(
      `${API_URL_PRODUCT}/${id}`,
      { signal },
    ).catch((error: unknown) => {
      if (error instanceof ApiError && error.statusCode === 404) throw new ProductNotFoundError();
      throw error;
    });
    if (forEdit) {
      if (data.id !== id) throw new Error("Загруженный товар не соответствует ID страницы");
      if (data.participantId !== editOwnerId) throw new ApiError("Нет доступа к редактированию товара", undefined, 403);
      if (!isEditableAvailability(data.availability)) return { ...data, image: [] };
      signal?.throwIfAborted();
    }
    const images = await imageApi.getImageMetadata(data.imageIds, signal, authenticated || forEdit);

    return { ...data, image: images };
  },

  createProduct: async (data: ProductCreateModel) => {
    await authClient.post(`${API_URL}`, data);
  },

  updateProduct: async (id: number, data: ProductCreateModel) => {
    await authClient.put(`${API_URL_PRODUCT}/${id}`, data);
  },

  deleteProduct: async (id: number) => {
    await authClient.delete(`${API_URL_PRODUCT}/${id}`);
  },

  extendProductExpiration: async (productId: number) => {
    await authClient.post(`${API_URL}/extend/${productId}`);
  },
};
