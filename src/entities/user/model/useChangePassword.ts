import { usePrivateMutation } from "@/shared/lib/query";
import { userApi } from "../api/userApi";
import type { ChangePasswordParams } from "../model/types";

export const useChangePassword = () => {
  return usePrivateMutation({
    mutationFn: ({ oldPassword, newPassword }: ChangePasswordParams) =>
      userApi.changePassword(oldPassword, newPassword),
  });
};
