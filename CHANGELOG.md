# Changelog

## [Unreleased]

### Fixed
- Case-insensitive matching now covers input schemas and repeated captures.
  Duplicate target errors identify a conflicting source and the preview
  suggests an unused placeholder when it distinguishes the colliding files.

### Added
- `@folderCounter` and `@projectCounter` number selected matches in preview
  order, with optional leading zeroes.
- Saved sorting options for folder traversal and ascending or descending
  file order by name, modification date, size or extension.
- Recursive folder loading with an optional top-level filter, relative path
  previews, folder captures in input schemas, and `@dir` and `@folder` output
  variables for sorting files or preserving their folders.
- Full-path conflict checks and Bash validation of nested sources, target
  folders and symbolic links, with dry-run and file move tests.
- In-app syntax guide modal with examples for placeholders, extension modes,
  folder output, and replacement rules.
- Browser-saved input and output schemas in addition to existing replacement
  rule persistence.
- Delimited placeholder syntax with `%{name}` and delimited system variables
  with `@{name}` for schemas where the next literal starts with a letter,
  number, or underscore.
- In-app and documented privacy notice that filenames are handled locally in the
  browser and no data is uploaded to, processed by, or stored on a server.
- Browser-saved replacement rules that run after output rendering and before
  validation, preview, and script generation.
- Character replacement implementation plan document.
- Folder output paths in output schemas using `/`, with generated `mkdir -p`
  support for missing folders.
- Local static-server helper script.
- Static browser UI for folder selection, schema entry, preview, and script export.
- Schema parser for user placeholders, escaped percent signs, and output system variables.
- Rename planner with strict filename validation, conflict detection, and selectable rows.
- Bash script generator with dry-run default, `--force` apply mode, safe quoting, and temporary rename strategy.
- Documentation for schemas, safety, localization, and versioning.
- Dependency-free Node tests for core logic.

## [0.1.0] - 2026-05-12

### Added
- Initial product concept and BSD 2-Clause license.
