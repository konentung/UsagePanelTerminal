import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { OTHER_PROJECT, ProjectResolver } from "../src/services/ProjectResolver.ts";

test("專案名稱：家目錄以外的 git repo 也用根目錄名稱", async () => {
  const root = await mkdtemp(join(tmpdir(), "usage-panel-"));
  try {
    const nested = join(root, "src", "deep");
    await mkdir(nested, { recursive: true });
    await mkdir(join(root, ".git"));
    expect(new ProjectResolver(join(root, "home")).resolve(nested)).toBe(basename(root));
  } finally {
    await rm(root, { recursive: true });
  }
});

test("專案名稱：其他磁碟沒有 git 時用最上層資料夾", () => {
  const resolver = new ProjectResolver("C:\\Users\\me");
  expect(resolver.resolve("Q:\\Translator\\engine\\src")).toBe("Translator");
  expect(resolver.resolve("Q:\\")).toBe(OTHER_PROJECT);
  expect(resolver.resolve("C:\\no-such-folder\\x")).toBe(OTHER_PROJECT);
  expect(resolver.resolve("")).toBe(OTHER_PROJECT);
});
