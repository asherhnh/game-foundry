import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import type { Dirent, Stats } from "node:fs";
import os from "node:os";
import path from "node:path";

export type DirectoryEntry = {
  name: string;
  path: string;
};

export type DirectoryRoot = {
  name: string;
  path: string;
};

export type DirectoryListing = {
  current: string;
  parent: string | null;
  roots: DirectoryRoot[];
  directories: DirectoryEntry[];
  truncated: boolean;
};

const MAX_DIRECTORIES = 500;
const INVALID_WINDOWS_NAME = /[<>:"/\\|?*\u0000-\u001f]/;
const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function stripQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isDirectory(candidate: string): boolean {
  try {
    return existsSync(candidate) && statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

function isFile(candidate: string): boolean {
  try {
    return existsSync(candidate) && statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function expandDriveOnly(candidate: string): string {
  return process.platform === "win32" && /^[a-zA-Z]:$/.test(candidate) ? `${candidate}\\` : candidate;
}

export function listDirectoryRoots(): DirectoryRoot[] {
  if (process.platform !== "win32") {
    return [{ name: "/", path: path.parse(process.cwd()).root || "/" }];
  }
  const roots: DirectoryRoot[] = [];
  for (let code = 67; code <= 90; code += 1) {
    const letter = String.fromCharCode(code);
    const drive = `${letter}:\\`;
    if (existsSync(drive)) roots.push({ name: `${letter}:`, path: drive });
  }
  if (!roots.length) {
    const fallback = path.parse(process.cwd()).root || `${process.cwd().slice(0, 2)}\\`;
    roots.push({ name: fallback.replace(/\\$/, ""), path: fallback });
  }
  return roots;
}

function nearestExistingDirectory(candidate: string): string {
  let current = candidate;
  for (let depth = 0; depth < 128; depth += 1) {
    if (isDirectory(current)) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  const home = os.homedir();
  return isDirectory(home) ? home : process.cwd();
}

export function resolveStartDirectory(rawPath?: string): string {
  const cleaned = stripQuotes(rawPath ?? "");
  const fallback = isDirectory(os.homedir()) ? os.homedir() : process.cwd();
  if (!cleaned) return fallback;
  let resolved: string;
  try {
    resolved = path.resolve(expandDriveOnly(cleaned));
  } catch {
    return fallback;
  }
  if (isDirectory(resolved)) return resolved;
  if (isFile(resolved)) return path.dirname(resolved);
  return nearestExistingDirectory(resolved);
}

function requireDirectory(rawPath?: string): string {
  const cleaned = stripQuotes(rawPath ?? "");
  if (!cleaned) throw new Error("请输入要打开的文件夹路径。");
  let resolved: string;
  try {
    resolved = path.resolve(expandDriveOnly(cleaned));
  } catch {
    throw new Error(`无法解析文件夹路径：${rawPath}`);
  }
  if (!existsSync(resolved)) throw new Error(`文件夹不存在：${rawPath}`);
  let stats: Stats;
  try {
    stats = statSync(resolved);
  } catch {
    throw new Error(`无法访问文件夹（权限不足或设备不可用）：${rawPath}`);
  }
  if (!stats.isDirectory()) throw new Error(`这不是文件夹：${rawPath}`);
  return resolved;
}

export function listDirectory(input: { path?: string; strict?: boolean } = {}): DirectoryListing {
  const current = input.strict ? requireDirectory(input.path) : resolveStartDirectory(input.path);
  let entries: Dirent[];
  try {
    entries = readdirSync(current, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM") throw new Error(`无法读取文件夹（权限不足）：${current}`);
    throw new Error(`无法读取文件夹：${current}`);
  }
  const directories: DirectoryEntry[] = [];
  for (const entry of entries) {
    const fullPath = path.join(current, entry.name);
    let directory = entry.isDirectory();
    if (!directory && entry.isSymbolicLink()) directory = isDirectory(fullPath);
    if (directory) directories.push({ name: entry.name, path: fullPath });
  }
  directories.sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" }));
  const parentPath = path.dirname(current);
  return {
    current,
    parent: parentPath === current ? null : parentPath,
    roots: listDirectoryRoots(),
    directories: directories.slice(0, MAX_DIRECTORIES),
    truncated: directories.length > MAX_DIRECTORIES
  };
}

function validateFolderName(rawName?: string): string {
  const name = (rawName ?? "").trim();
  if (!name) throw new Error("文件夹名称不能为空。");
  if (name.length > 80) throw new Error("文件夹名称不能超过 80 个字符。");
  if (name === "." || name === "..") throw new Error("文件夹名称不能是 . 或 ..。");
  if (name.includes("/") || name.includes("\\")) throw new Error("文件夹名称不能包含路径分隔符。");
  if (process.platform === "win32") {
    if (INVALID_WINDOWS_NAME.test(name)) throw new Error('文件夹名称不能包含 < > : " / \\ | ? * 或控制字符。');
    if (/[. ]$/.test(name)) throw new Error("文件夹名称不能以点或空格结尾。");
    if (RESERVED_WINDOWS_NAMES.test(name)) throw new Error(`“${name}”是 Windows 保留名称，请换一个名称。`);
  }
  return name;
}

export function createDirectory(input: { parent?: string; name?: string }): DirectoryListing {
  const parent = requireDirectory(input.parent);
  const name = validateFolderName(input.name);
  const target = path.join(parent, name);
  if (existsSync(target)) {
    if (isDirectory(target)) throw new Error(`已存在同名文件夹：${name}`);
    throw new Error(`已存在同名文件：${name}`);
  }
  try {
    mkdirSync(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM") throw new Error(`没有权限在“${parent}”中新建文件夹。`);
    throw new Error(`无法新建文件夹：${error instanceof Error ? error.message : String(error)}`);
  }
  return listDirectory({ path: target, strict: true });
}
