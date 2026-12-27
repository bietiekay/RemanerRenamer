# Schema Syntax

Schemas describe how filenames and relative folder paths are read and rendered.

## Folder input

The selected folder is the root of both paths. **Include subfolders** loads
files at any depth into the preview by default. Turn it off to work with
top-level files only. Files outside the preview still count for conflicts.

An input without `/` matches the filename at any depth. An input containing
`/` matches the whole relative path, one segment per level. Each placeholder
captures text within a single segment. Extension mode affects only the last
segment, so a dot in a folder name is always part of that folder name.

```text
Selected folder: Music
Source: Live/2026/Track 01.mp3
Input:  %{album}/%{year}/%{title}
Output: %{year}/%{album}/@filename
Target: 2026/Live/Track 01.mp3
```

Here `%title` captures `Track 01` in preserve extension mode. A source at a
different depth, such as `Live/Track 01.mp3`, does not match this input.

## Input and path case

The default **Case-insensitive** setting matches literal text in the input
schema regardless of case, including folder names and extensions in full
filename mode. For example, `Track %title` matches `track Live.mp3` and
captures `Live`. **Case-sensitive** requires the original spelling. The same
setting controls target conflict checks. Placeholder names and replacement
rules remain case-sensitive.

## Placeholders

User placeholders begin with `%`. They can be written in either form:

```text
%name
%{name}
```

The placeholder name itself must match `[A-Za-z][A-Za-z0-9_]*`.

Unbraced placeholders keep reading letters, numbers, and underscores until the
first different character. Use the braced form when the next literal character
is a letter, number, or underscore.

Valid examples:

```text
%a
%title
%episode_2
%myCustomThing
%{a}
%{title}
%{episode_2}
```

Invalid examples:

```text
%
%1
%-
% title
%{}
%{1}
%{title
```

Placeholder names have no built-in meaning. `%y` is not automatically a year,
and `%title` is not automatically a title.

For example, this schema uses braces so the literal `__`, `_E`, and `E` are not
mistaken for parts of placeholder names:

```text
Filename: Mittendrin_-_Flughafen_Frankfurt-100_Jahre_Lufthansa__Propeller,_Piloten_und_Pillbox__(S16_E05)-0168821512.mp4
Input:    %{title}__(S%{season}_E%{episode})%{id}
Output:   S%{season}E%{episode}.@ext
Result:   S16E05.mp4
```

Without braces, a placeholder named `season` followed by `E` would be written
as `%seasonE`, which means one placeholder named `seasonE`, not `%season` plus
a literal `E`.

## Literal Percent Signs

Use `%%` for a literal percent sign:

```text
%title %% complete
```

This can match:

```text
Project 50 % complete
```

## System Variables

Output schemas can use system variables:

```text
@ext             original extension without dot
@basename        original filename without extension
@filename        original full filename
@dir             original relative folder path (Live/2026)
@folder          immediate containing folder name (2026)
@folderCounter   position within the source folder
@projectCounter  position across the whole project
```

System variables can also be delimited with braces:

```text
@{ext}
@{basename}
@{filename}
@{dir}
@{folder}
@{folderCounter}
@{projectCounter}
```

For top-level files, `@dir` and `@folder` are empty. When either variable
forms a complete folder segment, its following slash is omitted too.
For example, `Archive/@dir/@filename` maps `Track.mp3` to `Archive/Track.mp3`
and `Live/2026/Track.mp3` to `Archive/Live/2026/Track.mp3`.

`@n` is reserved for future conflict numbering and is not available in v1.

## Counters and sorting

Both counters start at 1 and count only selected files that match the input
schema. Each full source folder path has its own `@folderCounter`, even when
two folders have the same name or their files move to one destination.
`@projectCounter` advances across all folders. Repeating a variable in the
same output uses the same number.

**Counter digits** sets a minimum width from 1 (the default) to 6. A width
of 2 gives `01`, `02`, …, `99`, `100`. With folders and names in ascending
order, both counters can appear in the same path.

```text
Input:  %title
Output: @dir/@{projectCounter}-@{folderCounter} @filename

A/Track 2.mp3  -> A/01-01 Track 2.mp3
A/Track 10.mp3 -> A/02-02 Track 10.mp3
B/Track 1.mp3  -> B/03-01 Track 1.mp3
```

By default the app lists root files first, then folders by ascending path.
Descending folder order puts root files last. Choose
**Across all folders** to sort every file together. Each folder keeps its
own count even when files from different folders are interleaved.

Sort files by name, date modified, size or extension in either direction.
Names sort naturally, so `Track 2` precedes `Track 10` in ascending order.
Date sorting uses the last modification time reported by the browser.
Ties are resolved by name and then by path.

Changing the order or selection recalculates both counters. The generated
script uses the previewed paths in the same order.

## Extension Modes

Preserve extension mode is the default. The input schema matches the basename
only, and the output schema should include `@ext` when the extension should be
kept:

```text
Input:  %{a}-%{b}-%{c} - %{title} - %{suffix}
Output: %{c}%{b}%{a} - %{title}.@ext
```

Full filename mode matches the complete filename, including extension:

```text
Input:  %{a}-%{b}-%{c} - %{title}.mp4
Output: %{title} - %{a}-%{b}-%{c}.mp4
```

## Folder Output

Output schemas may include `/` separators to create a relative folder structure
from captured placeholders and system variables.

```text
Input:  %{a}-%{b}-%{d} - %{t}
Output: %{a}/%{d}/%{t}.@ext
```

The generated script writes `%{t}.@ext` into the folder `%{d}` under the folder
`%{a}`, relative to the selected folder. Missing folders are created by the
script when it runs with `--force`.

All output paths start inside the selected folder. A filename alone moves
files from subfolders to that top level. Prefix the output with `@dir/` to
preserve the source folder path. Replacement rules still apply to each segment.

If two discs both have a track 06, a target of `@dir/Track %{track}.@ext`
can give both files the same path. Include the disc in the output to keep
the targets distinct.

```text
Input:  S%{season}D%{disc}T%{track}
Output: @dir/Disc %{disc}/Track %{track}.@ext
Season 1/S1D1T06.mp4 -> Season 1/Disc 1/Track 06.mp4
Season 1/S1D2T06.mp4 -> Season 1/Disc 2/Track 06.mp4
```

Safety rules:

- paths must be relative
- empty path segments are blocked
- `.` and `..` path segments are blocked
- every folder and filename segment uses strict cross-platform validation

## Replacements

Replacement rules are optional literal substring replacements that run after the
output schema renders and before validation, conflict detection, preview, and
script generation.

Rules are saved in the browser and applied top-to-bottom. Matching is
case-sensitive.

Example rules:

```text
& -> and
: -> -
```

Rendered output:

```text
AC DC/2026/One & Two: Test.mp4
```

Final output:

```text
AC DC/2026/One and Two- Test.mp4
```

Replacements run on each path segment separately. They can change folder names
and filenames, but they cannot create or remove `/` folder separators. Empty
replacement text is allowed for deleting text. Enabled rules with an empty find
value are invalid.

## Limits

- Adjacent input placeholders such as `%a%b` or `%{a}%{b}` are blocked because
  the capture split point is ambiguous.
- Repeated captures must match under the chosen case setting. The output uses
  the spelling of the first occurrence.
- The script moves individual files. It leaves the original directories in
  place, including any that become empty.
