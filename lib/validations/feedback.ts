import { z } from 'zod';
import { maxBase64Chars } from '@/lib/security/upload-limits';

const FEEDBACK_CATEGORIES = ['bug', 'feature_request', 'ui_ux', 'general'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

const FEEDBACK_SEVERITIES = ['low', 'medium', 'critical'] as const;
export type FeedbackSeverity = (typeof FEEDBACK_SEVERITIES)[number];

export const MAX_ATTACHMENT_COUNT = 4;
export const MAX_FILE_SIZE_BYTES = 2.5 * 1024 * 1024; // 2.5 MB per file
export const MAX_TOTAL_SIZE_MIB = 4;
// Base64 expands this to about 5.34 MiB, leaving room under the 6 MiB Server Action cap.
export const MAX_TOTAL_SIZE_BYTES = MAX_TOTAL_SIZE_MIB * 1024 * 1024;
export const ATTACHMENT_TOTAL_ERROR = `Combined attachments must be ${MAX_TOTAL_SIZE_MIB} MiB or smaller.`;
export const MAX_FEEDBACK_URL_CHARS = 2048;

export const ALLOWED_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/pdf',
] as const;

const feedbackAttachmentSchema = z.object({
  filename: z.string().min(1, 'File name is required').max(150, 'File name is too long'),
  contentBase64: z
    .string()
    .min(1, 'File content cannot be empty')
    .max(maxBase64Chars(MAX_FILE_SIZE_BYTES)),
  // advisory only; the server validates the decoded bytes
  mimeType: z.string().refine(
    (mime) => ALLOWED_MIME_TYPES.includes(mime as (typeof ALLOWED_MIME_TYPES)[number]),
    { message: 'Only PNG, JPEG, WebP, and PDF files are allowed.' }
  ),
  // advisory only; the server validates the decoded bytes
  sizeBytes: z.number().int().positive().max(MAX_FILE_SIZE_BYTES, 'Each file must be 2.5 MB or smaller'),
});

export type FeedbackAttachment = z.infer<typeof feedbackAttachmentSchema>;

const feedbackDiagnosticsSchema = z.object({
  currentUrl: z.string().max(MAX_FEEDBACK_URL_CHARS).optional(),
  browser: z.string().max(128).optional(),
  os: z.string().max(128).optional(),
  screenResolution: z.string().max(128).optional(),
  submittedAt: z.string().max(128).optional(),
});

export type FeedbackDiagnostics = z.infer<typeof feedbackDiagnosticsSchema>;

export const sendFeedbackSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES, {
    error: 'Please choose a feedback category (Bug, Feature, UI/UX, or General).',
  }),
  severity: z.enum(FEEDBACK_SEVERITIES).optional(),
  rating: z.number().int().min(1).max(5).optional(),
  title: z
    .string()
    .min(3, 'Please provide a title of at least 3 characters')
    .max(120, 'Title is too long (maximum 120 characters)')
    .transform((t) => t.trim()),
  description: z
    .string()
    .min(10, 'Please write at least 10 characters describing your feedback')
    .max(4000, 'Description cannot exceed 4000 characters')
    .transform((d) => d.trim()),
  diagnostics: feedbackDiagnosticsSchema.optional(),
  attachments: z
    .array(feedbackAttachmentSchema)
    .max(MAX_ATTACHMENT_COUNT, `You can attach at most ${MAX_ATTACHMENT_COUNT} files`)
    .default([])
    .refine(
      (files) => files.reduce((sum, f) => sum + f.sizeBytes, 0) <= MAX_TOTAL_SIZE_BYTES,
      { message: ATTACHMENT_TOTAL_ERROR }
    ),
});

export type SendFeedbackInput = z.infer<typeof sendFeedbackSchema>;
