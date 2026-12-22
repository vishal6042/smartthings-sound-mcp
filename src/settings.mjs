import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);

export const loadConfig = async () => JSON.parse(await readFile(new URL("config.json", root), "utf8"));

/** token.txt first, so renewing it takes effect without a restart. */
export async function getToken() {
  const saved = await readFile(new URL("token.txt", root), "utf8").catch(() => "");
  return saved.replace(/^\uFEFF/, "").trim() || process.env.SMARTTHINGS_ACCESS_TOKEN?.trim();
}
