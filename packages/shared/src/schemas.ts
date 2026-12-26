import { z } from 'zod';

export const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(2).max(40),
  password: z.string().min(8).max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});

export const predictionBucketSchema = z.enum(['0-5', '6-10', '11+']);

export const createPredictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  bucket: predictionBucketSchema,
});

export const createChatSchema = z.object({
  text: z.string().trim().min(1).max(280),
});

export const askMatchSchema = z.object({
  question: z.string().trim().min(2).max(300),
});

export const simulateBallOverrideSchema = z.object({
  outcome: z
    .enum(['0', '1', '2', '3', '4', '6', 'WIDE', 'NO_BALL', 'WICKET'])
    .optional(),
  expectedSeq: z.number().int().nonnegative().optional(),
});

export const wsConnectQuerySchema = z.object({
  matchId: z.string().trim().min(1).max(64),
  since: z.coerce.number().int().nonnegative().optional(),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;
export type CreateChatInput = z.infer<typeof createChatSchema>;
export type AskMatchInput = z.infer<typeof askMatchSchema>;
export type SimulateBallOverrideInput = z.infer<typeof simulateBallOverrideSchema>;
export type WsConnectQuery = z.infer<typeof wsConnectQuerySchema>;

