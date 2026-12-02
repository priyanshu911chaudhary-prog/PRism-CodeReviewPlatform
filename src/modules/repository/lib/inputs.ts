import { z } from "zod";
export const pagination = z.tuple([
  z.int().min(1).max(10000),
  z.int().min(1).max(100),
]);
const owner = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9-]*$/i);
const name = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[\w.-]+$/)
  .refine((s) => s !== "." && s !== "..");
export const connection = z.tuple([owner, name, z.int().positive()]);
export const repositoryId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\w-]+$/);
export const invalidInput = {
  success: false,
  status: 400,
  message: "Invalid repository request.",
} as const;
