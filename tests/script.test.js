const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createFileEntryFromBrowserFile, createRenamePlan, generateRenameScript } = require("../app.js");

// Supply exact pairs to test runtime validation independently of the preview.
function pair(sourceRelativePath, targetRelativePath) {
  return {
    selected: true,
    status: "ready",
    sourceName: path.basename(sourceRelativePath),
    sourceRelativePath,
    targetRelativePath
  };
}

function run(items, ...args) {
  fs.writeFileSync("rename.sh", generateRenameScript({ items }));
  const result = spawnSync("bash", ["rename.sh", ...args], { encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

function write(filename, data) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, data);
}

function read(filename) {
  return fs.readFileSync(filename, "utf8");
}

assert.throws(() => generateRenameScript({
  items: [pair("a", "b"), { selected: true, status: "conflict" }]
}), /selected errors/);

const originalDirectory = process.cwd();
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "remaner-"));
try {
  const root = path.join(fixture, "selected");
  fs.mkdirSync(root);
  process.chdir(root);

  const left = "-in/John's album/$(touch injected).txt";
  const right = "in/日本語/$(touch injected).txt";
  const leftOutput = "-sorted/John's album/$(touch injected).txt";
  const rightOutput = "-sorted/日本語/$(touch injected).txt";
  write(left, "left");
  write(right, "right");
  write("keep/me.txt", "keep");
  const plan = createRenamePlan({
    files: [left, right].map((name, index) => createFileEntryFromBrowserFile({
      name: path.basename(name), webkitRelativePath: "selected/" + name
    }, index)),
    inputSchema: "%section/%album/%song",
    outputSchema: "-sorted/%album/@filename"
  });
  assert.equal(plan.validation.canGenerateScript, true);
  const moves = [...plan.items, pair("keep/me.txt", "keep/me.txt")];
  const dryRun = run(moves);
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.ok(dryRun.stdout.includes(left));
  assert.ok(dryRun.stdout.includes(leftOutput));
  assert.equal(fs.existsSync("-sorted"), false);
  assert.equal(read(left), "left");
  assert.equal(read(right), "right");
  assert.equal(run(moves, "--unknown").status, 2);

  const apply = run(moves, "--force");
  assert.equal(apply.status, 0, apply.stderr);
  assert.equal(read(leftOutput), "left");
  assert.equal(read(rightOutput), "right");
  assert.equal(read("keep/me.txt"), "keep");
  for (const name of [left, right, "injected"]) assert.equal(fs.existsSync(name), false);

  const tracks = ["Season 1/S1D1T06.mp4", "Season 2/S2D1T06.mp4", "Season 1/S1D2T06.mp4"];
  const numbered = createRenamePlan({
    files: tracks.map((filename, index) => {
      write(filename, filename);
      return createFileEntryFromBrowserFile({
        name: path.basename(filename), webkitRelativePath: "selected/" + filename, lastModified: index + 1
      }, index);
    }),
    sortBy: "modified", sortDirection: "desc", folderOrder: "global", counterDigits: 2,
    inputSchema: "S%{season}D%{disc}T%{track}",
    outputSchema: "@dir/@projectCounter-S0%{season}E@folderCounter.@ext"
  });
  assert.equal(numbered.validation.canGenerateScript, true);
  assert.equal(run(numbered.items).status, 0);
  for (const filename of tracks) assert.equal(read(filename), filename);
  const renameTracks = run(numbered.items, "--force");
  assert.equal(renameTracks.status, 0, renameTracks.stderr);
  assert.equal(read("Season 1/01-S01E01.mp4"), tracks[2]);
  assert.equal(read("Season 2/02-S02E01.mp4"), tracks[1]);
  assert.equal(read("Season 1/03-S01E02.mp4"), tracks[0]);

  write("A/one.txt", "one");
  write("B/two.txt", "two");
  const swap = run([pair("A/one.txt", "B/two.txt"), pair("B/two.txt", "A/one.txt")], "--force");
  assert.equal(swap.status, 0, swap.stderr);
  assert.equal(read("A/one.txt"), "two");
  assert.equal(read("B/two.txt"), "one");
  const caseOnly = run([pair("A/one.txt", "A/ONE.txt")], "--force");
  assert.equal(caseOnly.status, 0, caseOnly.stderr);
  assert.deepEqual(fs.readdirSync("A"), ["ONE.txt"]);

  write("C/three.txt", "three");
  write("D/four.txt", "four");
  const caseSwap = run([pair("C/three.txt", "D/FOUR.txt"), pair("D/four.txt", "C/THREE.txt")], "--force");
  assert.equal(caseSwap.status, 0, caseSwap.stderr);
  assert.equal(read("D/FOUR.txt"), "three");
  assert.equal(read("C/THREE.txt"), "four");

  write("../outside/data.txt", "outside");
  fs.symlinkSync("../../outside", "A/link");
  fs.symlinkSync("../../outside/data.txt", "A/linked.txt");
  fs.symlinkSync("../../outside/missing.txt", "A/dangling");
  fs.linkSync("B/two.txt", "B/hard.txt");
  if (!fs.existsSync("B/TWO.txt")) fs.linkSync("B/two.txt", "B/TWO.txt");
  const good = pair("keep/me.txt", "new/keep.txt");
  const source = "B/two.txt";
  for (const invalid of [
    pair(source, "A/ONE.txt"),
    pair(source, "A/ONE.txt/sub/file"),
    pair(source, "new"),
    pair(source, "new/keep.txt"),
    pair("keep/me.txt", "other.txt"),
    pair("B/missing.txt", "other.txt"),
    pair("B", "other.txt"),
    pair("A/link/data.txt", "other.txt"),
    pair("A/linked.txt", "other.txt"),
    pair(source, "A/link/sub/file.txt"),
    pair(source, "A/dangling"),
    pair(source, "A/linked.txt"),
    pair(source, "B/hard.txt"),
    pair(source, "B/TWO.txt"),
    pair("../outside/data.txt", "other.txt"),
    pair(source, "../outside/new.txt"),
    pair(source, path.join(fixture, "absolute.txt")),
    pair(source, "A/./file.txt"),
    pair(source, "A//file.txt"),
    pair(source, "A/line\nbreak.txt")
  ]) {
    const result = run([good, invalid], "--force");
    assert.equal(result.status, 1, JSON.stringify(invalid) + result.stderr);
    assert.equal(fs.existsSync("new"), false);
    assert.equal(read("keep/me.txt"), "keep");
    assert.equal(read(source), "one");
    assert.equal(read("A/ONE.txt"), "two");
    assert.equal(read("../outside/data.txt"), "outside");
    assert.deepEqual(fs.readdirSync("../outside"), ["data.txt"]);
  }
  assert.equal(fs.readdirSync(".").some((name) => name.startsWith(".rename_tmp_")), false);
} finally {
  process.chdir(originalDirectory);
  fs.rmSync(fixture, { recursive: true, force: true });
}

console.log("script tests passed");
