import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDirectory, listDirectory } from "../src/core/directory-browser.js";

test("directory browser lists only subdirectories and falls back to an existing ancestor", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-dirs-"));
  try {
    mkdirSync(path.join(root, "Beta"));
    mkdirSync(path.join(root, "alpha"));
    mkdirSync(path.join(root, "alpha", "nested"));
    writeFileSync(path.join(root, "readme.txt"), "file");

    const listing = listDirectory({ path: root, strict: true });
    assert.equal(listing.current, path.resolve(root));
    assert.deepEqual(listing.directories.map((item) => item.name), ["alpha", "Beta"]);
    assert.equal(listing.parent, path.dirname(root));
    assert.ok(listing.roots.length >= 1);
    assert.equal(listing.truncated, false);

    const nested = listDirectory({ path: path.join(root, "alpha"), strict: true });
    assert.deepEqual(nested.directories.map((item) => item.name), ["nested"]);

    const fallback = listDirectory({ path: path.join(root, "missing", "child") });
    assert.equal(fallback.current, path.resolve(root));
    const fromFile = listDirectory({ path: path.join(root, "readme.txt") });
    assert.equal(fromFile.current, path.resolve(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("strict directory browsing rejects missing paths and files", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-dirs-strict-"));
  try {
    const file = path.join(root, "note.txt");
    writeFileSync(file, "x");
    assert.throws(() => listDirectory({ path: path.join(root, "missing"), strict: true }), /文件夹不存在/);
    assert.throws(() => listDirectory({ path: file, strict: true }), /不是文件夹/);
    assert.throws(() => listDirectory({ path: "   ", strict: true }), /请输入/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("directory creation validates names and returns the new folder listing", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-dirs-create-"));
  try {
    const created = createDirectory({ parent: root, name: "  My Game  " });
    assert.equal(created.current, path.join(root, "My Game"));
    assert.equal(listDirectory({ path: root, strict: true }).directories[0].name, "My Game");
    writeFileSync(path.join(root, "same-name"), "x");
    assert.throws(() => createDirectory({ parent: root, name: "My Game" }), /已存在同名文件夹/);
    assert.throws(() => createDirectory({ parent: root, name: "same-name" }), /已存在同名文件/);
    assert.throws(() => createDirectory({ parent: root, name: "" }), /不能为空/);
    assert.throws(() => createDirectory({ parent: root, name: "a/b" }), /路径分隔符/);
    assert.throws(() => createDirectory({ parent: root, name: ".." }), /不能是/);
    assert.throws(() => createDirectory({ parent: root, name: "x".repeat(81) }), /80/);
    if (process.platform === "win32") {
      assert.throws(() => createDirectory({ parent: root, name: "bad:name" }), /不能包含/);
      assert.throws(() => createDirectory({ parent: root, name: "CON" }), /保留名称/);
      assert.throws(() => createDirectory({ parent: root, name: "trailing." }), /不能以点或空格结尾/);
    }
    assert.throws(() => createDirectory({ parent: path.join(root, "missing"), name: "child" }), /文件夹不存在/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
