import { beforeEach, vi } from "vitest";

const envStore = new Map<string, string>();

(globalThis as typeof globalThis & { Deno?: { env: { get: (key: string) => string | undefined }; serve: (...args: unknown[]) => void } }).Deno = {
  env: {
    get(key: string) {
      return envStore.get(key);
    },
  },
  serve: vi.fn(),
};

export function setTestEnv(entries: Record<string, string | undefined>) {
  envStore.clear();
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined) envStore.set(key, value);
  }
}

export function clearTestEnv() {
  envStore.clear();
}

beforeEach(() => {
  clearTestEnv();
  vi.restoreAllMocks();
});
