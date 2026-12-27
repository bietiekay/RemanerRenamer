# Safety Model

RemanerRenamer is a rename-plan generator, not a direct renaming tool.

## Browser Safety

The app reads filenames through the browser folder picker. It does not request
filesystem write access and does not rename files directly.

No file contents or rename data are uploaded to a server, processed remotely, or
stored on a server. The app handles filenames locally in the browser.

Schemas, replacement rules, sort options and counter digits may be saved in
browser storage on the same device. The script uses the paths shown in the
preview. It does not recompute the order or counters when you run it.

The browser usually does not expose the selected folder's absolute path. The
app removes the picker root once and shows source and target paths relative to
that folder. Run the generated script from inside this same folder. A target
without a folder path moves a nested file to the selected folder.

## Script Safety

The generated script always dry-runs unless `--force` is passed.

```bash
bash rename.sh
```

prints the plan and renames nothing.

```bash
bash rename.sh --force
```

validates the plan again and applies it.

## Validation

Before applying, the script checks:

- sources exist and are regular files
- source and target paths are relative and contain no empty, `.` or `..` segments
- neither files nor any parent directories are symbolic links
- sources and targets are unique within their respective lists
- existing targets are not overwritten unless they are selected moving sources
- no target file is also needed as a target folder
- existing target parents are directories
- temporary names are available

The browser checks complete relative paths using the selected filesystem case
setting. It considers every file reported by the picker, even when unchecked or
excluded by the subfolder setting. It infers existing folders from these paths
and checks every target folder and filename for cross-platform compatibility.

## Replacements

Replacement rules are applied in the browser after output rendering and before
target validation. The preview, conflict detector, and generated script all use
the final replaced paths.

Rules run on each path segment separately, so replacement text containing `/` is
blocked. This keeps folder structure controlled by the output schema.

## Folder Creation

The script creates missing target folders with `mkdir -p` only in `--force`
mode, after validation and before file moves. It leaves source folders in place.

Absolute paths, empty folder segments, `.` segments, and `..` segments are
blocked.

## Temporary Rename Strategy

The script first renames moving sources to temporary names, then renames those
temporary files to final targets. This supports safe swaps such as:

```text
A.mp4 -> B.mp4
B.mp4 -> A.mp4
```

## Known Limits

The picker can omit hidden files and empty folders. The script revalidates
on disk before applying and uses `mv -n` to refuse overwrites. Choose the
filesystem case setting that matches the actual destination. Avoid changing
the tree during execution. If a move fails midway, the script stops without
rolling back previous moves. Check the printed plan and any `.rename_tmp_*`
files in the selected folder before resuming.
