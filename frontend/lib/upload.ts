import { api } from "./api";

export const ACCEPT = ".pdf,.docx,.md,.markdown,.txt,.csv,.json,.html,.htm";

/** One request per file: hosts limit the size of a request, and one bad file doesn't stop the rest. Returns what went wrong. */
export async function uploadFiles(path: string, files: File[], extra: Record<string, string>, onEach?: () => void): Promise<string> {
  const failed: string[] = [];
  for (const f of files) {
    const fd = new FormData();
    fd.append("files", f);
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    try {
      await api(path, { method: "POST", body: fd });
      onEach?.();
    } catch (e: any) {
      failed.push(e.message.includes(f.name) ? e.message : `${f.name}: ${e.message}`);
    }
  }
  return failed.join(" ");
}
