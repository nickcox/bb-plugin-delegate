import { z } from "zod";

export const id = z.string().min(1).max(256).regex(/^[a-zA-Z0-9_-]+$/);
// bb Tasks project IDs cannot contain ':'. Bind taskmd selections to the
// resolved machine and canonical tracker directory without exposing paths to the app.
export const trackerProjectId = z.union([id, z.string().regex(/^taskmd:[a-f0-9]{64}$/)]);
export const suggestion = z.object({
  id, title: z.string().optional(), status: z.string().optional(), priority: z.string().optional(),
});
export const discoverySchema = z.union([
  z.object({ trackerProjectId, tasks: z.array(suggestion), truncated: z.boolean(), mainCheckout: z.boolean().optional() }),
  z.object({ message: z.string(), retry: z.boolean() }),
]);
export type Discovery = z.infer<typeof discoverySchema>;
