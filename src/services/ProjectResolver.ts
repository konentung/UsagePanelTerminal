import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, sep } from "node:path";

export const OTHER_PROJECT = "其他";

/** 將工作目錄對應到專案名稱：優先用 git 根目錄，其次用桌面上的資料夾。 */
export class ProjectResolver {
  private readonly cache = new Map<string, string>();

  constructor(private readonly home = homedir()) {}

  resolve(directory: string): string {
    const cached = this.cache.get(directory);
    if (cached !== undefined) return cached;
    const name = this.findProject(directory);
    this.cache.set(directory, name);
    return name;
  }

  private findProject(directory: string): string {
    if (!directory.startsWith(this.home + sep)) return OTHER_PROJECT;
    for (let path = directory; path !== this.home; path = dirname(path)) {
      if (existsSync(join(path, ".git"))) return basename(path);
    }
    const [root, parent, child] = directory.slice(this.home.length + 1).split(sep);
    if (root !== "Desktop" || !parent) return OTHER_PROJECT;
    return child && this.isProjectCollection(join(this.home, root, parent)) ? child : parent;
  }

  /** 例如 ~/Desktop/Code：本身不是專案，底下才是各個 repo。 */
  private isProjectCollection(directory: string): boolean {
    try {
      return readdirSync(directory).some((name) => existsSync(join(directory, name, ".git")));
    } catch {
      return false;
    }
  }
}
