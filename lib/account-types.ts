export const workbenchKey = "feynman-workbench.v1";
export const diagnosticsKey = "feynman.diagnostics.v1";
export const reviewsKey = "feynman-concept-reviews.v1";
export const materialsKey = "feynman-materials.v1";
export const notesPrefix = "feynman-notes.v1:";
export const workspaceKeys = [
  workbenchKey, diagnosticsKey, reviewsKey, materialsKey,
  ...["work", "kinetic-energy", "kinetic-energy-theorem", "mechanical-energy"].map(id => notesPrefix + id),
];

export type Parts = Record<string, string>;
export type RemoteWorkspace = { revision: number; parts: Parts };
export type Account = { id: string; email: string };
export type WriteResult = RemoteWorkspace & { kind: "saved" | "replay" | "conflict" | "duplicate-import"; writtenRevision?: number };

export const maxWorkspaceBytes = 2 * 1024 * 1024;
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isWorkspaceParts(parts: unknown): parts is Parts {
  if (!parts || typeof parts !== "object" || Array.isArray(parts)) return false;
  return Object.entries(parts).every(([key, value]) => {
    if (!workspaceKeys.includes(key) || typeof value !== "string") return false;
    if (key.startsWith(notesPrefix)) return true;
    try {
      const data = JSON.parse(value);
      if (key === diagnosticsKey) return Array.isArray(data);
      if (!data || Array.isArray(data) || typeof data !== "object") return false;
      return key !== workbenchKey || data.version === 1 && data.sessions && typeof data.sessions === "object" && !Array.isArray(data.sessions);
    } catch {
      return false;
    }
  });
}
