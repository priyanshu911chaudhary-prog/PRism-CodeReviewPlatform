import { z } from "zod";

export const profilePatch = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  image: z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .optional(),
});
