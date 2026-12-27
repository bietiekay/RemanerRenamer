const assert = require("node:assert/strict");
const {
  createFileEntryFromName, createRenamePlan, generateRenameScript, loadStoredOrder, saveStoredOrder
} = require("../app.js");

function planFor(files, options = {}) {
  return createRenamePlan({
    files,
    inputSchema: "%title",
    outputSchema: "@projectCounter-@folderCounter.@ext",
    ...options
  });
}

const sources = (plan) => plan.items.map((item) => item.sourceRelativePath);
const targets = (plan) => plan.items.map((item) => item.targetRelativePath);

{
  const paths = ["Track 9.mp3", "Disc 2/Track 2.mp3", "Disc 2/Track 10.mp3", "Disc 10/Track 1.mp3"];
  const files = paths.slice().reverse().map((path) => createFileEntryFromName(path));
  const plan = planFor(files);
  assert.deepEqual(sources(plan), paths);
  assert.deepEqual(files.map((file) => file.relativePath), paths.slice().reverse());
  assert.deepEqual(targets(plan), ["1-1.mp3", "2-1.mp3", "3-2.mp3", "4-1.mp3"]);
  const script = generateRenameScript(plan);
  const scriptPaths = Array.from(script.matchAll(/^\s*'([^']+)'$/gm), (match) => match[1]);
  assert.deepEqual(scriptPaths, [...paths, ...targets(plan)]);

  assert.deepEqual(sources(planFor(files, { sortDirection: "desc" })), [paths[0], paths[2], paths[1], paths[3]]);
  assert.deepEqual(sources(planFor(files, { folderOrder: "desc" })), [paths[3], paths[1], paths[2], paths[0]]);
  assert.deepEqual(targets(planFor(files, { includeSubfolders: false })), ["1-1.mp3"]);
  const flat = planFor(files, { outputSchema: "@folderCounter.@ext" });
  assert.equal(flat.validation.canGenerateScript, false);
  assert.equal(flat.validation.conflictedFiles, 3);
}

{
  // Interleave distinct source directories with the same leaf name. A tie in
  // modification time is resolved by natural filename, then full path.
  const files = [
    createFileEntryFromName("A/Live/Track 10.mp3", { lastModified: 5, sizeBytes: 2 }),
    createFileEntryFromName("B/Live/Track 2.wav", { lastModified: 5, sizeBytes: 11 }),
    createFileEntryFromName("A/Live/Track 2.wav", { lastModified: 5, sizeBytes: 4 }),
    createFileEntryFromName("B/Live/Track 8.flac", { lastModified: 1, sizeBytes: 3 })
  ];
  const sorted = (sortBy, sortDirection = "asc") => planFor(files, {
    folderOrder: "global", sortBy, sortDirection, counterDigits: 2,
    outputSchema: "@{projectCounter}_@{folderCounter}.@ext",
    replacements: [{ find: "_", replace: "-" }]
  });
  const expected = (...indices) => indices.map((index) => files[index].relativePath);
  const modified = sorted("modified");
  assert.deepEqual(sources(modified), expected(3, 2, 1, 0));
  assert.deepEqual(sources(sorted("modified", "desc")), expected(2, 1, 0, 3));
  assert.deepEqual(sources(sorted("modified", "desc")), sources(planFor(files.slice().reverse(), {
    folderOrder: "global", sortBy: "modified", sortDirection: "desc"
  })));
  assert.deepEqual(targets(modified), ["01-01.flac", "02-01.wav", "03-02.wav", "04-02.mp3"]);
  assert.deepEqual(sources(sorted("size", "desc")), expected(1, 2, 3, 0));
  assert.deepEqual(sources(sorted("extension")), expected(3, 0, 2, 1));
}

{
  const files = [
    createFileEntryFromName("Track 1.mp3"),
    createFileEntryFromName("Track 2.mp3", { selected: false }),
    createFileEntryFromName("Track 3.mp3"),
    createFileEntryFromName("Other.mp3"),
    createFileEntryFromName("../Track 0.mp3")
  ];
  const plan = planFor(files, { inputSchema: "Track %title", folderOrder: "global" });
  assert.deepEqual(plan.items.map((item) => item.status), ["notMatched", "invalidOutput", "ready", "skipped", "ready"]);
  assert.deepEqual(targets(plan), [null, null, "1-1.mp3", null, "2-2.mp3"]);
}

{
  const files = Array.from({ length: 100 }, (_, i) => createFileEntryFromName(`Disc/Track ${i + 1}.mp3`));
  const plan = planFor(files, {
    counterDigits: 2,
    outputSchema: "@dir/@projectCounter/@folderCounter-@{folderCounter}.@ext"
  });
  assert.equal(plan.validation.canGenerateScript, true);
  assert.equal(plan.items[0].targetRelativePath, "Disc/01/01-01.mp3");
  assert.equal(plan.items[98].targetRelativePath, "Disc/99/99-99.mp3");
  assert.equal(plan.items[99].targetRelativePath, "Disc/100/100-100.mp3");
}

{
  let value;
  const storage = {
    getItem: () => value,
    setItem: (_, data) => { value = data; }
  };
  const order = { sortBy: "size", sortDirection: "desc", folderOrder: "global", counterDigits: 3 };
  saveStoredOrder(storage, order);
  assert.deepEqual(loadStoredOrder(storage), order);
  value = '{"counterDigits":9999999,"folderOrder":"unknown"}';
  assert.deepEqual(loadStoredOrder(storage), loadStoredOrder(null));
  value = "invalid JSON";
  assert.deepEqual(loadStoredOrder(storage), loadStoredOrder(null));
}

console.log("counter tests passed");
