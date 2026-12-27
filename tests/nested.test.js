const assert = require("node:assert/strict");
const {
  createFileEntryFromBrowserFile,
  createFileEntryFromName,
  createRenamePlan
} = require("../app.js");

function planFor(paths, outputSchema, { exclude = [], ...options } = {}) {
  return createRenamePlan({
    files: paths.map((relativePath, index) => createFileEntryFromName(relativePath.split("/").pop(), {
      index, relativePath, selected: !exclude.includes(relativePath)
    })),
    inputSchema: "%title",
    outputSchema,
    ...options
  });
}

{
  const files = ["Music/Song.mp3", "Music/Music/Live/Song.mp3", "Music/Studio/Song.mp3"]
    .map((webkitRelativePath, index) => createFileEntryFromBrowserFile({ name: "Song.mp3", webkitRelativePath }, index));
  const paths = ["Song.mp3", "Music/Live/Song.mp3", "Studio/Song.mp3"];
  assert.deepEqual(files.map((file) => file.relativePath), paths);
  assert.equal(createFileEntryFromBrowserFile({ name: "Song.mp3" }, 0).relativePath, "Song.mp3");

  const plan = createRenamePlan({ files, inputSchema: "%title", outputSchema: "@dir/%title.@ext" });
  assert.equal(plan.validation.canGenerateScript, true);
  assert.deepEqual(plan.items.map((item) => item.sourceRelativePath), paths);
  assert.deepEqual(plan.items.map((item) => item.targetRelativePath), paths);
  assert.ok(plan.items.every((item) => item.sourceName === "Song.mp3" && item.captures.title === "Song"));

  const sorted = planFor(paths, "sorted/@{folder}/@filename");
  assert.equal(sorted.validation.canGenerateScript, true);
  assert.deepEqual(sorted.items.map((item) => item.targetRelativePath),
    ["sorted/Song.mp3", "sorted/Live/Song.mp3", "sorted/Studio/Song.mp3"]);

  const topOnly = planFor(paths, "Studio/@filename", { includeSubfolders: false });
  assert.deepEqual(topOnly.items.map((item) => item.sourceRelativePath), ["Song.mp3"]);
  assert.equal(topOnly.items[0].status, "wouldOverwrite");
  assert.equal(topOnly.validation.canGenerateScript, false);

  const archive = planFor(paths, "Archive/@{dir}/@filename");
  assert.deepEqual(archive.items.map((item) => item.targetRelativePath), paths.map((path) => "Archive/" + path));
  assert.deepEqual(archive.validation.schemaWarnings, []);
  for (const badOutput of ["/@dir/@filename", "@dir//@filename", "@folder/../@filename"]) {
    assert.equal(planFor(["Song.mp3"], badOutput).validation.canGenerateScript, false, badOutput);
  }
}

{
  const source = "A.B/Live 2026/01 - First Song.mp3";
  const plan = planFor([source], "Sorted/%album/%artist/%track %title.@ext", {
    inputSchema: "%artist/%album/%track - %title",
    replacements: [{ find: " ", replace: "_" }]
  });
  assert.equal(plan.validation.canGenerateScript, true);
  assert.equal(plan.items[0].sourceRelativePath, source);
  assert.equal(plan.items[0].targetRelativePath, "Sorted/Live_2026/A.B/01_First_Song.mp3");
  assert.equal(plan.items[0].targetName, "01_First_Song.mp3");

  const full = planFor([source], "%artist/@filename", {
    inputSchema: "%artist/%album/%title.mp3", extensionMode: "fullFilename"
  });
  assert.equal(full.items[0].captures.title, "01 - First Song");
  assert.equal(full.items[0].targetRelativePath, "A.B/01 - First Song.mp3");
  const shallow = planFor([source], "%album/@filename", { inputSchema: "%album/%title" });
  assert.equal(shallow.items[0].status, "notMatched");

  const repeated = planFor(["Live/Live.mp3", "Live/Studio.mp3"], "Songs/@filename", {
    inputSchema: "%name/%name"
  });
  assert.deepEqual(repeated.items.map((item) => item.status), ["ready", "notMatched"]);
}

{
  const paths = ["one/song.mp3", "two/song.mp3"];
  const flat = planFor(paths, "@filename");
  assert.equal(flat.validation.canGenerateScript, false);
  assert.ok(flat.items.every((item) => item.status === "conflict"));
  const single = planFor(paths, "@filename", { exclude: [paths[1]] });
  assert.equal(single.validation.canGenerateScript, true);
  assert.equal(single.items[0].targetRelativePath, "song.mp3");

  const swap = planFor(["A/B.txt", "B/A.txt"], "%title/%folder.@ext", { inputSchema: "%folder/%title" });
  assert.equal(swap.validation.canGenerateScript, true);
  assert.deepEqual(swap.items.map((item) => item.targetRelativePath), ["B/A.txt", "A/B.txt"]);

  const pathsInCycle = ["a/b/c.mp3", "b/c/a.mp3", "c/a/b.mp3"];
  const cycle = { inputSchema: "%a/%b/%c" };
  assert.equal(planFor(pathsInCycle, "%b/%c/%a.@ext", cycle).validation.canGenerateScript, true);
  const stopped = planFor(pathsInCycle, "%b/%c/%a.@ext", { ...cycle, exclude: ["c/a/b.mp3"] });
  assert.equal(stopped.validation.selectedReadyFiles, 0);
  assert.deepEqual(stopped.items.slice(0, 2).map((item) => item.status), ["wouldOverwrite", "wouldOverwrite"]);
}

{
  const move = (existing, target, caseSensitivity = "insensitive") =>
    planFor(["in/song.mp3", existing], target, { exclude: [existing], caseSensitivity }).validation.canGenerateScript;
  assert.equal(move("out/live/song.mp3", "out/live/@filename"), false);
  assert.equal(move("out/LIVE/Song.mp3", "out/live/@filename"), false);
  assert.equal(move("out/LIVE/Song.mp3", "out/live/@filename", "sensitive"), true);
  assert.equal(move("out/live", "out/live/tracks/@filename"), false);
  assert.equal(move("OUT/Live", "out/live/tracks/@filename"), false);
  assert.equal(move("out/Café/song.mp3", "out/Cafe\u0301/@filename"), false);
  assert.equal(move("out/live/tracks/other.mp3", "out/live"), false);

  // Both outputs are new, but one would have to be a directory for the other.
  const blocked = planFor(["a.txt", "a/b.txt"], "sorted/@dir/@basename");
  assert.deepEqual(blocked.items.map((item) => item.targetRelativePath), ["sorted/a", "sorted/a/b"]);
  assert.deepEqual(blocked.items.map((item) => item.status), ["conflict", "conflict"]);

  const cleaned = planFor(["A B/file.mp3", "A_B/file.mp3"], "sorted/@dir/@filename", {
    replacements: [{ find: " ", replace: "_" }]
  });
  assert.deepEqual(cleaned.items.map((item) => item.status), ["conflict", "conflict"]);
}

for (const path of ["../song.mp3", "a/../song.mp3", "a//song.mp3", "a\nb/song.mp3", "/song.mp3", "C:/song.mp3", "a\\b/song.mp3"]) {
  assert.equal(planFor([path], "sorted/@filename").validation.canGenerateScript, false, path);
}

{
  const inputSchema = "S%{season}D%{disc}T%{episode}C%{stuff}";
  const outputSchema = "@dir/S0%{season}E%{episode}.@ext";
  const paths = ["TV/Show/s1D1T06cLiVe.mkv", "TV/Show/S1D2T06CStudio.mkv"];
  const duplicate = planFor(paths, outputSchema, { inputSchema });
  assert.deepEqual(duplicate.items[0].captures, { season: "1", disc: "1", episode: "06", stuff: "LiVe" });
  assert.deepEqual(duplicate.items.map((item) => item.targetRelativePath),
    ["TV/Show/S01E06.mkv", "TV/Show/S01E06.mkv"]);
  assert.deepEqual(duplicate.items.map((item) => item.status), ["conflict", "conflict"]);
  assert.equal(duplicate.validation.canGenerateScript, false);
  assert.match(duplicate.validation.duplicateMessage, /%\{disc\}/);
  assert.ok(duplicate.items[0].errors[0].includes(paths[1]));
  assert.ok(duplicate.items[1].errors[0].includes(paths[0]));

  const split = planFor(paths, "@dir/Disc %{disc}/S0%{season}E%{episode}.@ext", { inputSchema });
  assert.equal(split.validation.canGenerateScript, true);
  assert.equal(split.validation.duplicateMessage, "");
  assert.deepEqual(split.items.map((item) => item.targetRelativePath),
    ["TV/Show/Disc 1/S01E06.mkv", "TV/Show/Disc 2/S01E06.mkv"]);

  const strict = planFor(paths, outputSchema, { inputSchema, caseSensitivity: "sensitive" });
  assert.deepEqual(strict.items.map((item) => item.status), ["notMatched", "ready"]);
  const full = planFor([paths[1]], "%show/%stuff.@ext", {
    inputSchema: `tv/%show/${inputSchema}.MKV`, extensionMode: "fullFilename"
  });
  assert.equal(full.items[0].targetRelativePath, "Show/Studio.mkv");
}

{
  const paths = ["A/Live/Track.mp3", "B/live/Track.mp3"];
  const outputSchema = "Sorted/@folder/@filename";
  const folded = planFor(paths, outputSchema);
  assert.deepEqual(folded.items.map((item) => item.status), ["conflict", "conflict"]);
  assert.match(folded.items[0].errors[0], /case-insensitive/);
  assert.equal(planFor(paths, outputSchema, { caseSensitivity: "sensitive" }).validation.canGenerateScript, true);
}

{
  const paths = ["München/MÜNCHEN.txt"];
  const inputSchema = "%city/%city";
  const plan = planFor(paths, "sorted/%city.@ext", { inputSchema });
  assert.equal(plan.items[0].targetRelativePath, "sorted/München.txt");
  assert.equal(planFor(paths, "@filename", { inputSchema, caseSensitivity: "sensitive" }).items[0].status, "notMatched");

  const cleaned = planFor(["a b/track.mp3", "a_b/track.mp3"], "@filename", {
    inputSchema: "%disc/%title",
    replacements: [{ find: " ", replace: "_" }]
  });
  assert.doesNotMatch(cleaned.validation.duplicateMessage, /%\{disc\}/);
}

console.log("nested folder tests passed");
