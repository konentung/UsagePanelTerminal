import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, sep } from "node:path";

export const OTHER_PROJECT = "其他";
/** Windows 路徑的磁碟代號與最上層資料夾。 */
const DRIVE_PATTERN = /^([A-Za-z]):[\\/]+([^\\/]+)/;

/** 將工作目錄對應到專案名稱：優先用 git 根目錄，其次用桌面或其他磁碟最上層的資料夾。 */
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
    const gitProject = this.findGitProject(directory);
    if (gitProject) return gitProject;
    if (!directory.startsWith(this.home + sep)) return this.findDriveFolder(directory) ?? OTHER_PROJECT;
    const [root, parent, child] = directory.slice(this.home.length + 1).split(sep);
    if (root !== "Desktop" || !parent) return OTHER_PROJECT;
    return child && this.isProjectCollection(join(this.home, root, parent)) ? child : parent;
  }

  /** 往上找到家目錄或磁碟根目錄為止，這兩者本身不算專案。 */
  private findGitProject(directory: string): string | null {
    // 相對路徑會變成以面板自己的工作目錄為準，不能拿來找。
    if (!isAbsolute(directory)) return null;
    for (let path = directory; path !== this.home && dirname(path) !== path; path = dirname(path)) {
      if (existsSync(join(path, ".git"))) return basename(path);
    }
    return null;
  }

  /** 家目錄以外的磁碟（例如 E:\Project\src）用最上層資料夾當專案名稱。 */
  private findDriveFolder(directory: string): string | null {
    const [, drive, folder] = DRIVE_PATTERN.exec(directory) ?? [];
    const homeDrive = DRIVE_PATTERN.exec(this.home)?.[1];
    if (!drive || !folder || drive.toUpperCase() === homeDrive?.toUpperCase()) return null;
    return folder;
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
