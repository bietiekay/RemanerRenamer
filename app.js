(function attachRemanerRenamer(root) {
  "use strict";

  const STRINGS = {
    "app.title": "Schema Rename Script Generator",
    "folder.title": "Folder",
    "folder.choose": "Choose folder",
    "folder.includeSubfolders": "Include subfolders",
    "order.sortBy": "Sort files by",
    "order.direction": "Direction",
    "order.folders": "Folder order",
    "order.digits": "Counter digits",
    "schema.input.title": "Input schema",
    "schema.input.label": "Existing filename or relative path",
    "schema.output.title": "Output schema",
    "schema.output.label": "New path relative to the selected folder",
    "schema.extensionMode": "Extension mode",
    "schema.caseSensitivity": "Input & path case",
    "replacements.title": "Replacements",
    "capture.title": "Captured placeholders",
    "script.title": "Script",
    "preview.title": "Preview"
  };

  const DEFAULT_INPUT_SCHEMA = "%{a}-%{b}-%{c} - %{title} - %{suffix}";
  const DEFAULT_OUTPUT_SCHEMA = "%{c}%{b}%{a} - %{title}.@ext";
  const SCHEMA_STORAGE_KEY = "remanerRenamer.schemas.v1";
  const REPLACEMENT_STORAGE_KEY = "remanerRenamer.replacements.v1";
  const ORDER_STORAGE_KEY = "remanerRenamer.order.v1";
  const COUNTER_VARIABLES = ["folderCounter", "projectCounter"];
  const SUPPORTED_SYSTEM_VARIABLES = new Set(["ext", "basename", "filename", "dir", "folder", ...COUNTER_VARIABLES]);
  const RESERVED_SYSTEM_VARIABLES = new Set(["n"]);
  const INVALID_PATH_SEGMENT_CHARS = /[<>:"\\|?*\u0000-\u001f\u007f]/;
  const WINDOWS_RESERVED_NAMES = new Set([
    "CON",
    "PRN",
    "AUX",
    "NUL",
    "COM1",
    "COM2",
    "COM3",
    "COM4",
    "COM5",
    "COM6",
    "COM7",
    "COM8",
    "COM9",
    "LPT1",
    "LPT2",
    "LPT3",
    "LPT4",
    "LPT5",
    "LPT6",
    "LPT7",
    "LPT8",
    "LPT9"
  ]);

  const STATUS_LABELS = {
    ready: "Ready",
    notMatched: "Not matched",
    conflict: "Conflict",
    invalidOutput: "Output error",
    wouldOverwrite: "Would overwrite",
    skipped: "Skipped"
  };

  function uniqueArray(values) {
    return Array.from(new Set(values));
  }

  function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function shellQuote(value) {
    return "'" + String(value).replace(/'/g, "'\\''") + "'";
  }

  function splitExtension(name) {
    const lastDot = name.lastIndexOf(".");
    if (lastDot > 0 && lastDot < name.length - 1) {
      return {
        basename: name.slice(0, lastDot),
        extension: name.slice(lastDot + 1)
      };
    }
    return { basename: name, extension: "" };
  }

  function makeFileId(relativePath, index) {
    return `${index}:${relativePath}`;
  }

  function createFileEntryFromName(name, options = {}) {
    const relativePath = options.relativePath ?? name;
    const filename = getFilename(name);
    const parts = splitExtension(filename);
    const index = options.index || 0;
    return {
      id: options.id || makeFileId(relativePath, index),
      name: filename,
      relativePath,
      basename: parts.basename,
      extension: parts.extension,
      sizeBytes: options.sizeBytes || 0,
      lastModified: options.lastModified || 0,
      selected: options.selected !== false
    };
  }

  function createFileEntryFromBrowserFile(file, index) {
    // The picker includes the selected folder. The script runs inside it.
    const pickerPath = file.webkitRelativePath || file.name;
    const relativePath = pickerPath.replace(/^(?!\.{1,2}\/)[^/]+\//, "");
    return createFileEntryFromName(file.name, {
      index,
      relativePath,
      sizeBytes: file.size,
      lastModified: file.lastModified,
      selected: true
    });
  }

  function pushLiteral(tokens, value) {
    if (!value) return;
    const previous = tokens[tokens.length - 1];
    if (previous && previous.type === "literal") {
      previous.value += value;
    } else {
      tokens.push({ type: "literal", value });
    }
  }

  function tokenizeSchema(schema, options = {}) {
    const allowSystemVariables = options.allowSystemVariables !== false;
    const blockAdjacentPlaceholders = options.blockAdjacentPlaceholders === true;
    const tokens = [];
    const errors = [];
    const placeholders = [];
    const systemVariables = [];
    const source = String(schema || "");
    let index = 0;

    while (index < source.length) {
      const char = source[index];

      if (char === "%") {
        if (source[index + 1] === "%") {
          pushLiteral(tokens, "%");
          index += 2;
          continue;
        }

        const remaining = source.slice(index);
        if (source[index + 1] === "{") {
          const closeIndex = source.indexOf("}", index + 2);
          if (closeIndex === -1) {
            errors.push(`Invalid placeholder near "${remaining.slice(0, 12)}". Use %name or %{name}.`);
            pushLiteral(tokens, char);
            index += 1;
            continue;
          }

          const name = source.slice(index + 2, closeIndex);
          if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
            errors.push(`Invalid placeholder name "%{${name}}". Use %[A-Za-z][A-Za-z0-9_]* or %{[A-Za-z][A-Za-z0-9_]*}.`);
            pushLiteral(tokens, source.slice(index, closeIndex + 1));
            index = closeIndex + 1;
            continue;
          }

          tokens.push({ type: "placeholder", name });
          placeholders.push(name);
          index = closeIndex + 1;
          continue;
        }

        const match = remaining.match(/^%[A-Za-z][A-Za-z0-9_]*/);
        if (!match) {
          errors.push(`Invalid placeholder near "${remaining.slice(0, 12)}". Use %name or %{name}.`);
          pushLiteral(tokens, char);
          index += 1;
          continue;
        }

        const name = match[0].slice(1);
        tokens.push({ type: "placeholder", name });
        placeholders.push(name);
        index += match[0].length;
        continue;
      }

      if (char === "@" && allowSystemVariables) {
        const remaining = source.slice(index);
        if (source[index + 1] === "{") {
          const closeIndex = source.indexOf("}", index + 2);
          if (closeIndex === -1) {
            errors.push(`Invalid system variable near "${remaining.slice(0, 12)}". Use @name or @{name}.`);
            pushLiteral(tokens, char);
            index += 1;
            continue;
          }

          const name = source.slice(index + 2, closeIndex);
          if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
            errors.push(`Invalid system variable name "@{${name}}". Use @[A-Za-z][A-Za-z0-9_]* or @{[A-Za-z][A-Za-z0-9_]*}.`);
            pushLiteral(tokens, source.slice(index, closeIndex + 1));
            index = closeIndex + 1;
            continue;
          }

          tokens.push({ type: "systemVariable", name });
          systemVariables.push(name);
          index = closeIndex + 1;
          continue;
        }

        const match = remaining.match(/^@[A-Za-z][A-Za-z0-9_]*/);
        if (!match) {
          errors.push(`Invalid system variable near "${remaining.slice(0, 12)}". Use @name or @{name}.`);
          pushLiteral(tokens, char);
          index += 1;
          continue;
        }

        const name = match[0].slice(1);
        tokens.push({ type: "systemVariable", name });
        systemVariables.push(name);
        index += match[0].length;
        continue;
      }

      let literal = char;
      index += 1;
      while (index < source.length) {
        const next = source[index];
        if (next === "%" || (next === "@" && allowSystemVariables)) break;
        literal += next;
        index += 1;
      }
      pushLiteral(tokens, literal);
    }

    if (blockAdjacentPlaceholders) {
      for (let i = 0; i < tokens.length - 1; i += 1) {
        if (tokens[i].type === "placeholder" && tokens[i + 1].type === "placeholder") {
          errors.push(`Adjacent placeholders %${tokens[i].name}%${tokens[i + 1].name} are ambiguous in input schemas.`);
        }
      }
    }

    return {
      tokens,
      errors,
      placeholders: uniqueArray(placeholders),
      systemVariables: uniqueArray(systemVariables)
    };
  }

  function validateOutputSchema(outputParse, inputPlaceholders, options = {}) {
    const errors = [];
    const warnings = [];
    const knownPlaceholders = new Set(inputPlaceholders);

    outputParse.placeholders.forEach((name) => {
      if (!knownPlaceholders.has(name)) {
        errors.push(`Output schema uses unknown placeholder: %${name}.`);
      }
    });

    outputParse.systemVariables.forEach((name) => {
      if (RESERVED_SYSTEM_VARIABLES.has(name)) {
        errors.push(`System variable @${name} is reserved for future conflict numbering.`);
      } else if (!SUPPORTED_SYSTEM_VARIABLES.has(name)) {
        errors.push(`Unsupported system variable: @${name}.`);
      }
    });

    if (options.extensionMode === "preserve" && !preservesExtension(outputParse)) {
      warnings.push("Include @ext or @filename to keep the original extension.");
    }

    return { errors, warnings };
  }

  function preservesExtension(outputParse) {
    return outputParse.systemVariables.includes("ext") || outputParse.systemVariables.includes("filename");
  }

  function buildMatcher(tokens, caseSensitivity = "insensitive") {
    const captureOrder = [];
    let pattern = "^";
    let matchesPath = false;

    tokens.forEach((token) => {
      if (token.type === "literal") {
        pattern += escapeRegex(token.value);
        if (token.value.includes("/")) matchesPath = true;
      } else if (token.type === "placeholder") {
        captureOrder.push(token.name);
        pattern += "([^/]+?)";
      }
    });

    pattern += "$";
    const flags = caseSensitivity === "insensitive" ? "iu" : "u";
    return { regex: new RegExp(pattern, flags), captureOrder, matchesPath, caseSensitivity };
  }

  function matchFilename(file, inputTokens, extensionMode, caseSensitivity) {
    return matchFile(file, buildMatcher(inputTokens, caseSensitivity), extensionMode);
  }

  function matchFile(file, matcher, extensionMode) {
    const filename = extensionMode === "fullFilename" ? file.name : file.basename;
    const dir = matcher.matchesPath ? getDirectory(file.relativePath) : "";
    const valueToMatch = dir ? `${dir}/${filename}` : filename;
    const match = valueToMatch.match(matcher.regex);

    if (!match) {
      return {
        matched: false,
        captures: {},
        error: matcher.matchesPath ? "Path does not match the input schema." : "Filename does not match the input schema."
      };
    }

    const captures = {};
    for (let i = 0; i < matcher.captureOrder.length; i += 1) {
      const name = matcher.captureOrder[i];
      const value = match[i + 1];
      if (Object.prototype.hasOwnProperty.call(captures, name)) {
        if (normalizeCase(captures[name], matcher.caseSensitivity) === normalizeCase(value, matcher.caseSensitivity)) {
          continue; // Keep the original spelling of the first capture.
        }
        return {
          matched: false,
          captures: {},
          error: `Repeated placeholder %${name} captured different values.`
        };
      }
      captures[name] = value;
    }

    return { matched: true, captures, error: null };
  }

  function getSystemVariables(file) {
    const dir = getDirectory(file.relativePath);
    return {
      ext: file.extension,
      basename: file.basename,
      filename: file.name,
      dir,
      folder: getFilename(dir)
    };
  }

  function renderOutput(tokens, captures, systemVariables) {
    let output = "";
    let skipSeparator = false;
    tokens.forEach((token, index) => {
      if (token.type === "literal") {
        output += skipSeparator ? token.value.slice(1) : token.value;
        skipSeparator = false;
      } else if (token.type === "placeholder") {
        output += captures[token.name] || "";
      } else if (token.type === "systemVariable") {
        const value = systemVariables[token.name] || "";
        // For a root file, omit a standalone @dir/ or @folder/ only.
        // Never trim slashes from the rendered path, which could hide invalid input.
        if (!value && (token.name === "dir" || token.name === "folder")) {
          const previous = tokens[index - 1];
          const next = tokens[index + 1];
          skipSeparator = (!previous || (previous.type === "literal" && previous.value.endsWith("/")))
            && next?.type === "literal" && next.value.startsWith("/");
        }
        output += value;
      }
    });
    return output;
  }

  function normalizeReplacementRule(rule, index = 0) {
    return {
      id: String(rule && rule.id ? rule.id : `rule-${index}`),
      enabled: !(rule && rule.enabled === false),
      find: String(rule && rule.find !== undefined ? rule.find : ""),
      replace: String(rule && rule.replace !== undefined ? rule.replace : "")
    };
  }

  function normalizeReplacementRules(rules) {
    if (!Array.isArray(rules)) return [];
    return rules.map((rule, index) => normalizeReplacementRule(rule, index));
  }

  function validateReplacementRules(rules) {
    const errors = [];
    normalizeReplacementRules(rules).forEach((rule, index) => {
      if (!rule.enabled) return;
      const label = `Replacement rule ${index + 1}`;
      if (rule.find.length === 0) {
        errors.push(`${label} has an empty find value.`);
      }
      if (rule.replace.includes("/")) {
        errors.push(`${label} replacement text cannot contain / because folder structure comes from the output schema.`);
      }
    });
    return { errors };
  }

  function applyReplacementRulesToSegment(value, rules) {
    return normalizeReplacementRules(rules).reduce((result, rule) => {
      if (!rule.enabled || rule.find.length === 0 || rule.replace.includes("/")) {
        return result;
      }
      return result.split(rule.find).join(rule.replace);
    }, String(value));
  }

  function applyReplacementRulesToTargetPath(path, rules) {
    return String(path)
      .split("/")
      .map((segment) => applyReplacementRulesToSegment(segment, rules))
      .join("/");
  }

  function validatePathSegment(name, label) {
    const errors = [];
    const value = String(name);

    if (value.length === 0) {
      errors.push(`${label} is empty.`);
    }
    if (value === "." || value === "..") {
      errors.push(`${label} cannot be . or ..`);
    }
    if (INVALID_PATH_SEGMENT_CHARS.test(value)) {
      errors.push(`${label} contains characters blocked by strict cross-platform validation.`);
    }
    if (/[ .]$/.test(value)) {
      errors.push(`${label} cannot end with a space or dot.`);
    }
    if (value.length > 255) {
      errors.push(`${label} is longer than 255 characters.`);
    }

    const baseName = value.split(".")[0].replace(/[ .]+$/g, "").toUpperCase();
    if (WINDOWS_RESERVED_NAMES.has(baseName)) {
      errors.push(`${label} uses reserved Windows device name: ${baseName}.`);
    }

    return errors;
  }

  function validateTargetPath(path) {
    const errors = [];
    const value = String(path);

    if (value.length === 0) {
      return ["Output path is empty."];
    }
    if (value.startsWith("/")) {
      errors.push("Output path must be relative to the selected folder.");
    }
    if (value.endsWith("/")) {
      errors.push("Output path must end with a filename, not a folder.");
    }
    if (value.includes("//")) {
      errors.push("Output path cannot contain empty folder segments.");
    }
    if (value.length > 1024) {
      errors.push("Output path is longer than 1024 characters.");
    }

    value.split("/").forEach((segment, index, segments) => {
      const isLast = index === segments.length - 1;
      const label = isLast ? "Output filename" : "Output folder";
      errors.push(...validatePathSegment(segment, label));
    });

    return errors;
  }

  function validateFilename(name) {
    const errors = validatePathSegment(name, "Output filename");
    if (String(name).includes("/")) {
      errors.push("Output filename cannot contain folder separators.");
    }
    return errors;
  }

  function getDirectory(path) {
    const value = String(path || "");
    const slashIndex = value.lastIndexOf("/");
    return slashIndex === -1 ? "" : value.slice(0, slashIndex);
  }

  function getFilename(path) {
    const value = String(path || "");
    const slashIndex = value.lastIndexOf("/");
    return slashIndex === -1 ? value : value.slice(slashIndex + 1);
  }

  function isSafeSourcePath(path, filename) {
    return getFilename(path) === filename
      && !/[\\\u0000-\u001f\u007f]/.test(path)
      && !/^[a-z]:\//i.test(path)
      && !path.split("/").some((part) => !part || part === "." || part === "..");
  }

  function normalizeCase(value, caseSensitivity) {
    return caseSensitivity === "insensitive" ? String(value).normalize("NFC").toLowerCase() : String(value);
  }

  function normalizeOrder(options = {}) {
    const digits = Number(options?.counterDigits);
    return {
      sortBy: ["modified", "size", "extension"].includes(options?.sortBy) ? options.sortBy : "name",
      sortDirection: options?.sortDirection === "desc" ? "desc" : "asc",
      folderOrder: ["desc", "global"].includes(options?.folderOrder) ? options.folderOrder : "asc",
      counterDigits: Number.isInteger(digits) && digits >= 1 && digits <= 6 ? digits : 1
    };
  }

  const naturalOrder = new Intl.Collator("en", { numeric: true, sensitivity: "accent" });

  function compareNames(a, b) {
    // Break collation ties (e.g. 1 vs 01) independently of the picker's order.
    return naturalOrder.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
  }

  function orderFiles(files, { sortBy, sortDirection, folderOrder }) {
    const direction = sortDirection === "desc" ? -1 : 1;
    const byFolder = folderOrder !== "global";
    const entries = files.map((file) => ({ file, dir: getDirectory(file.relativePath) }));
    entries.sort((a, b) => {
      if (byFolder && a.dir !== b.dir) {
        return compareNames(a.dir, b.dir) * (folderOrder === "desc" ? -1 : 1);
      }

      const left = a.file;
      const right = b.file;
      let primary;
      switch (sortBy) {
        case "modified": primary = left.lastModified - right.lastModified; break;
        case "size": primary = left.sizeBytes - right.sizeBytes; break;
        case "extension": primary = naturalOrder.compare(left.extension, right.extension); break;
        default: primary = compareNames(left.name, right.name);
      }
      return primary * direction || compareNames(left.name, right.name) || compareNames(a.dir, b.dir);
    });
    return entries.map((entry) => entry.file);
  }

  function createBasePlanItems(files, inputParse, outputParse, request, schemaErrors) {
    const items = [];
    const matcher = buildMatcher(inputParse.tokens, request.caseSensitivity);
    const usesCounters = outputParse.systemVariables.some((name) => COUNTER_VARIABLES.includes(name));
    const folderCounts = new Map();
    let projectCount = 0;
    const formatCounter = (number) => String(number).padStart(request.counterDigits, "0");

    files.forEach((file) => {
      const selected = file.selected !== false;
      const item = {
        id: file.id,
        selected,
        sourceName: file.name,
        sourceRelativePath: file.relativePath ?? file.name,
        lastModified: file.lastModified,
        sizeBytes: file.sizeBytes,
        targetName: null,
        rawTargetRelativePath: null,
        targetRelativePath: null,
        matched: false,
        captures: {},
        systemVariables: getSystemVariables(file),
        status: "skipped",
        warnings: [],
        errors: []
      };

      if (schemaErrors.length > 0) {
        item.errors.push(...schemaErrors);
        item.status = "invalidOutput";
        items.push(item);
        return;
      }

      if (!isSafeSourcePath(item.sourceRelativePath, file.name)) {
        item.errors.push("Unsafe source path. Use a relative file path without empty, . or .. segments, backslashes or control characters.");
        item.status = "invalidOutput";
        items.push(item);
        return;
      }

      const match = matchFile(file, matcher, request.extensionMode);
      if (!match.matched) {
        item.errors.push(match.error);
        item.status = "notMatched";
        items.push(item);
        return;
      }

      item.matched = true;
      item.captures = match.captures;
      if (selected) {
        const dir = item.systemVariables.dir;
        const folderCount = (folderCounts.get(dir) || 0) + 1;
        folderCounts.set(dir, folderCount);
        projectCount += 1;
        item.systemVariables.folderCounter = formatCounter(folderCount);
        item.systemVariables.projectCounter = formatCounter(projectCount);
      } else if (usesCounters) {
        // A deselected file has no position in the sequence or numbered target.
        items.push(item);
        return;
      }

      item.rawTargetRelativePath = renderOutput(outputParse.tokens, item.captures, item.systemVariables);
      item.targetRelativePath = applyReplacementRulesToTargetPath(item.rawTargetRelativePath, request.replacements);
      item.targetName = getFilename(item.targetRelativePath);

      const targetPathErrors = validateTargetPath(item.targetRelativePath);
      if (targetPathErrors.length > 0) {
        item.errors.push(...targetPathErrors);
        item.status = "invalidOutput";
      } else {
        item.status = "ready";
      }

      if (request.extensionMode === "preserve" && !preservesExtension(outputParse)) {
        item.warnings.push("Output does not include @ext.");
      }

      if (item.targetRelativePath === item.sourceRelativePath) {
        item.warnings.push("Target name is unchanged.");
      }

      items.push(item);
    });

    return items;
  }

  function parentDirectories(path) {
    const parents = [];
    for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
      parents.push(path.slice(0, i));
    }
    return parents;
  }

  function indexPaths(entries, key, getPath = (path) => path) {
    const files = new Map();
    const directories = new Set();
    for (const entry of entries) {
      const path = getPath(entry);
      const fileKey = key(path);
      if (!files.has(fileKey)) files.set(fileKey, []);
      files.get(fileKey).push(entry);
      for (const parent of parentDirectories(path)) directories.add(key(parent));
    }
    return { files, directories };
  }

  function applyConflictDetection(items, files, caseSensitivity) {
    const key = (path) => normalizeCase(path, caseSensitivity);
    const candidates = items.filter((item) => item.selected && item.status === "ready");
    // Include all picker files, even when subfolders are hidden or rows are unchecked.
    const existing = indexPaths(files.map((file) => file.relativePath ?? file.name), key);
    const planned = indexPaths(candidates, key, (item) => item.targetRelativePath);
    const duplicateGroups = [];
    const waitingForSource = new Map();

    for (const group of planned.files.values()) {
      if (group.length < 2) continue;
      duplicateGroups.push(group);
      const exact = group.every((item) => item.targetRelativePath === group[0].targetRelativePath);
      const reason = exact ? "Duplicate output target" : "Targets collide in case-insensitive mode";
      const more = group.length > 2 ? ` and ${group.length - 2} more` : "";
      for (const item of group) {
        const other = item === group[0] ? group[1] : group[0];
        item.errors.push(`${reason}. Conflicts with “${other.sourceRelativePath}”${more}.`);
        item.status = "conflict";
      }
    }

    for (const item of candidates) {
      if (item.status === "conflict") continue;
      const source = item.sourceRelativePath;
      const target = item.targetRelativePath;
      const targetKey = key(target);

      if (existing.files.get(key(source)).length > 1) {
        item.errors.push(`Ambiguous source path for the selected filesystem case: ${source}.`);
        item.status = "conflict";
        continue;
      }

      const parents = parentDirectories(target);
      const plannedFile = parents.find((parent) => planned.files.has(key(parent)));
      if (plannedFile || planned.directories.has(targetKey)) {
        item.errors.push(`Output would be both a file and a folder: ${plannedFile || target}.`);
        item.status = "conflict";
        continue;
      }

      const existingFile = parents.find((parent) => existing.files.has(key(parent)));
      if (existingFile || existing.directories.has(targetKey)) {
        item.errors.push(existingFile
          ? `Target folder conflicts with an existing file: ${existingFile}.`
          : `Target is an existing folder: ${target}.`);
        item.status = "wouldOverwrite";
        continue;
      }

      const occupants = existing.files.get(targetKey) || [];
      if (occupants.length > 1) {
        item.errors.push(`Multiple files occupy the target path: ${target}.`);
        item.status = "wouldOverwrite";
      } else if (occupants.length && occupants[0] !== source) {
        waitingForSource.set(occupants[0], item);
      } else if (source !== target && key(source) === targetKey) {
        item.warnings.push("Case-only rename will be applied through a temporary name.");
      }
    }

    // A blocked move also blocks every move waiting for it. Cycles can still
    // proceed because the script moves every source to a temporary path first.
    const moving = new Set(candidates
      .filter((item) => item.status === "ready" && item.sourceRelativePath !== item.targetRelativePath)
      .map((item) => item.sourceRelativePath));
    const occupied = Array.from(waitingForSource.keys()).filter((path) => !moving.has(path));
    while (occupied.length) {
      const path = occupied.pop();
      const item = waitingForSource.get(path);
      waitingForSource.delete(path);
      item.errors.push(`Target already exists in the selected folder: ${path}.`);
      item.status = "wouldOverwrite";
      if (waitingForSource.has(item.sourceRelativePath)) occupied.push(item.sourceRelativePath);
    }
    for (const item of waitingForSource.values()) {
      item.warnings.push("Another selected file occupies this path. The script uses temporary names.");
    }
    return duplicateGroups;
  }

  function describeDuplicateTargets(groups, inputParse, outputParse, replacements, caseSensitivity) {
    if (!groups.length) return "";
    const count = groups.reduce((sum, group) => sum + group.length, 0);
    const summary = groups.length === 1
      ? `${count} selected files share one target path.`
      : `${count} selected files share ${groups.length} target paths.`;
    // Suggest an omitted capture only when it distinguishes each colliding group.
    const distinct = inputParse.placeholders.find((name) =>
      !outputParse.placeholders.includes(name) && groups.every((group) => {
        const values = group.map((item) => applyReplacementRulesToSegment(item.captures[name], replacements));
        return values.every((value) => validatePathSegment(value, "Folder").length === 0)
          && new Set(values.map((value) => normalizeCase(value, caseSensitivity))).size === group.length;
      }));
    return distinct
      ? `${summary} Try adding %{${distinct}} to the output schema.`
      : `${summary} Use distinct paths or select only one file per target.`;
  }

  function summarizePlan(items, schemaErrors, schemaWarnings) {
    const selectedItems = items.filter((item) => item.selected);
    const selectedReadyItems = selectedItems.filter((item) => item.status === "ready");
    const selectedBlockingItems = selectedItems.filter((item) => item.status !== "ready");
    const canGenerateScript = schemaErrors.length === 0 && selectedReadyItems.length > 0 && selectedBlockingItems.length === 0;

    return {
      totalFiles: items.length,
      matchedFiles: items.filter((item) => item.matched).length,
      unmatchedFiles: items.filter((item) => item.status === "notMatched").length,
      readyFiles: items.filter((item) => item.status === "ready").length,
      conflictedFiles: items.filter((item) => item.status === "conflict" || item.status === "wouldOverwrite").length,
      invalidFiles: items.filter((item) => item.status === "invalidOutput").length,
      selectedFiles: selectedItems.length,
      selectedReadyFiles: selectedReadyItems.length,
      canGenerateScript,
      schemaErrors,
      schemaWarnings
    };
  }

  function createRenamePlan(request) {
    const files = request.files || [];
    const order = normalizeOrder(request);
    const inputSchema = request.inputSchema || "";
    const outputSchema = request.outputSchema || "";
    const extensionMode = request.extensionMode || "preserve";
    const caseSensitivity = request.caseSensitivity || "insensitive";
    const replacements = normalizeReplacementRules(request.replacements);

    const inputParse = tokenizeSchema(inputSchema, {
      allowSystemVariables: false,
      blockAdjacentPlaceholders: true
    });
    const outputParse = tokenizeSchema(outputSchema, {
      allowSystemVariables: true,
      blockAdjacentPlaceholders: false
    });
    const outputValidation = validateOutputSchema(outputParse, inputParse.placeholders, { extensionMode });
    const replacementValidation = validateReplacementRules(replacements);
    const schemaErrors = [
      ...inputParse.errors.map((error) => `Input schema: ${error}`),
      ...outputParse.errors.map((error) => `Output schema: ${error}`),
      ...outputValidation.errors,
      ...replacementValidation.errors
    ];
    const schemaWarnings = outputValidation.warnings;

    if (!inputSchema.trim()) {
      schemaErrors.push("Input schema is required.");
    }
    if (!outputSchema.trim()) {
      schemaErrors.push("Output schema is required.");
    }

    const inScope = request.includeSubfolders === false
      ? files.filter((file) => !getDirectory(file.relativePath))
      : files;
    const items = createBasePlanItems(orderFiles(inScope, order), inputParse, outputParse, {
      extensionMode, replacements, caseSensitivity, counterDigits: order.counterDigits
    }, schemaErrors);
    const duplicates = schemaErrors.length ? [] : applyConflictDetection(items, files, caseSensitivity);
    const validation = summarizePlan(items, schemaErrors, schemaWarnings);
    validation.duplicateMessage = describeDuplicateTargets(duplicates, inputParse, outputParse, replacements, caseSensitivity);

    return {
      createdAt: new Date().toISOString(),
      inputSchema,
      outputSchema,
      replacements,
      extensionMode,
      caseSensitivity,
      ...order,
      items,
      validation,
      inputTokens: inputParse.tokens,
      outputTokens: outputParse.tokens
    };
  }

  function getScriptItems(plan) {
    return plan.items.filter((item) => item.selected && item.status === "ready");
  }

  function generateRenameScript(plan) {
    const items = getScriptItems(plan);
    if (items.length === 0) {
      throw new Error("No selected ready files to include in the script.");
    }
    if (plan.items.some((item) => item.selected && item.status !== "ready")) {
      throw new Error("Resolve all selected errors before generating the script.");
    }

    const oldNames = items.map((item) => item.sourceRelativePath);
    const newNames = items.map((item) => item.targetRelativePath);
    // A swap may target a different spelling of another moving source.
    const movingRows = new Map();
    oldNames.forEach((name, index) => {
      if (name !== newNames[index]) movingRows.set(normalizeCase(name, "insensitive"), index);
    });
    const aliases = [];
    newNames.forEach((name, index) => {
      const row = movingRows.get(normalizeCase(name, "insensitive"));
      if (row !== undefined && row !== index && oldNames[row] !== name) aliases.push(`[${index}]=${row}`);
    });
    const oldArray = oldNames.map((name) => `  ${shellQuote(name)}`).join("\n");
    const newArray = newNames.map((name) => `  ${shellQuote(name)}`).join("\n");
    const generatedAt = plan.createdAt || new Date().toISOString();

    return `#!/usr/bin/env bash
set -euo pipefail

# Schema Rename Script
# Generated: ${generatedAt}
# Run from the root folder selected in the browser.
# Dry-run:
#   bash rename.sh
# Apply:
#   bash rename.sh --force

FORCE=false

if [[ "$#" -gt 1 ]]; then
  echo "Usage: bash rename.sh [--force]" >&2
  exit 2
fi

if [[ "\${1:-}" == "--force" ]]; then
  FORCE=true
elif [[ "\${1:-}" != "" ]]; then
  echo "Unknown option: \${1:-}" >&2
  echo "Usage: bash rename.sh [--force]" >&2
  exit 2
fi

OLD_NAMES=(
${oldArray}
)

NEW_NAMES=(
${newArray}
)

# Alternate source row for case-only aliases in swaps, indexed from zero.
ALIAS_ROWS=(${aliases.join(" ")})
COUNT="\${#OLD_NAMES[@]}"

print_header() {
  echo "Schema Rename Script"
  if [[ "$FORCE" == true ]]; then
    echo "Mode: FORCE"
  else
    echo "Mode: DRY RUN"
  fi
  echo
}

validate_path() {
  local path="$1" kind="$2" rest="$1" parent=""
  # Surrounding slashes also catch absolute paths and trailing separators.
  case "/$path/" in
    *//*|*/./*|*/../*|*\\\\*|/[a-zA-Z]:/*|*[[:cntrl:]]*)
      echo "Unsafe $kind path: $path" >&2
      exit 1
      ;;
  esac

  while [[ "$rest" == */* ]]; do
    parent="$parent\${rest%%/*}"
    if [[ -L "$parent" || ( -e "$parent" && ! -d "$parent" ) ]]; then
      echo "Unsafe $kind parent: $parent" >&2
      exit 1
    fi
    parent="$parent/"
    rest="\${rest#*/}"
  done
  if [[ -L "$path" ]]; then
    echo "Refusing symbolic link: $path" >&2
    exit 1
  fi
}

is_case_only_rename() {
  local links
  [[ "$1" -ef "$2" ]] || return 1
  (shopt -s nocasematch; [[ "$1" == "$2" ]]) || return 1
  # Different hard links can also refer to the same file.
  links="$(stat -c %h "./$1" 2>/dev/null)" || links="$(stat -f %l "./$1")"
  [[ "$links" == 1 ]]
}

validate_plan() {
  local i old new occupied source_row
  if [[ "$COUNT" -eq 0 || "$COUNT" -ne "\${#NEW_NAMES[@]}" ]]; then
    echo "Invalid number of rename pairs." >&2
    exit 1
  fi

  # Control characters (including tabs) are rejected before emitting each row.
  for ((i = 0; i < COUNT; i++)); do
    old="\${OLD_NAMES[$i]}"
    new="\${NEW_NAMES[$i]}"
    validate_path "$old" source
    validate_path "$new" target
    if [[ ! -f "$old" ]]; then
      echo "Missing or non-regular source: $old" >&2
      exit 1
    fi
    occupied=0
    source_row="\${ALIAS_ROWS[$i]:-$i}"
    if [[ "$old" != "$new" && -e "$new" ]] && ! is_case_only_rename "\${OLD_NAMES[$source_row]}" "$new"; then
      occupied=1
    fi
    printf '%s\\t%s\\t%s\\n' "$old" "$new" "$occupied"
  done | LC_ALL=C awk -F '\\t' '
    {
      if ($1 in sources) { print "Duplicate source: " $1; exit 1 }
      if ($2 in targets) { print "Duplicate target: " $2; exit 1 }
      sources[$1] = 1
      targets[$2] = $3
    }
    END {
      for (path in targets) {
        if (targets[path] && !(path in sources)) {
          print "Target already exists: " path
          exit 1
        }
        parent = path
        while (sub("/[^/]*$", "", parent)) {
          if (parent in targets) {
            print "Target required as both file and folder: " parent
            exit 1
          }
        }
      }
    }
  ' >&2
}

print_plan() {
  local i
  echo "Planned renames:"
  echo
  for ((i = 0; i < COUNT; i++)); do
    echo "[$((i + 1))/$COUNT] \${OLD_NAMES[$i]}"
    echo "    --> \${NEW_NAMES[$i]}"
  done
  echo
}

prepare_temp_names() {
  local i tmp
  RUN_ID="$(date +%Y%m%d%H%M%S)_$$"
  TMP_NAMES=()

  for ((i = 0; i < COUNT; i++)); do
    tmp=".rename_tmp_\${RUN_ID}_$i"
    if [[ -e "$tmp" || -L "$tmp" ]]; then
      echo "Temporary file already exists: $tmp" >&2
      exit 1
    fi
    TMP_NAMES+=("$tmp")
  done
}

ensure_target_directories() {
  local path dir
  for path in "\${NEW_NAMES[@]}"; do
    if [[ "$path" == */* ]]; then
      dir="\${path%/*}"
      if [[ ! -d "$dir" ]]; then
        mkdir -p -- "$dir"
      fi
    fi
  done
}

move_file() {
  local from="$1" to="$2"
  validate_path "$from" source
  validate_path "$to" target
  if [[ ! -f "$from" || -e "$to" ]]; then
    echo "Cannot safely move $from to $to." >&2
    exit 1
  fi
  mv -n -- "$from" "$to"
  # Some mv versions report success when -n skips a file.
  if [[ -e "$from" || -L "$from" ]]; then
    echo "Move skipped: $from to $to." >&2
    exit 1
  fi
}

print_header
print_plan
echo "Validating..."
validate_plan

if [[ "$FORCE" != true ]]; then
  echo
  echo "No files were renamed."
  echo "Run with --force to apply these changes:"
  echo "  bash rename.sh --force"
  exit 0
fi

prepare_temp_names

echo "Creating target folders..."
ensure_target_directories

echo "Applying temporary renames..."
for ((i = 0; i < COUNT; i++)); do
  old="\${OLD_NAMES[$i]}"
  new="\${NEW_NAMES[$i]}"
  tmp="\${TMP_NAMES[$i]}"
  if [[ "$old" != "$new" ]]; then
    move_file "$old" "$tmp"
  fi
done

echo "Applying final renames..."
for ((i = 0; i < COUNT; i++)); do
  old="\${OLD_NAMES[$i]}"
  new="\${NEW_NAMES[$i]}"
  tmp="\${TMP_NAMES[$i]}"
  if [[ "$old" != "$new" ]]; then
    move_file "$tmp" "$new"
  fi
done

echo "Done."
`;
  }

  function downloadTextFile(filename, content) {
    const blob = new Blob([content], { type: "text/x-shellscript;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function formatBytes(bytes) {
    if (!bytes) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex += 1;
    }
    return `${value.toFixed(value >= 10 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
  }

  function createReplacementRule() {
    return {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      enabled: true,
      find: "",
      replace: ""
    };
  }

  function loadReplacementRules(storage) {
    if (!storage) return [];
    try {
      return normalizeReplacementRules(JSON.parse(storage.getItem(REPLACEMENT_STORAGE_KEY) || "[]"));
    } catch (error) {
      return [];
    }
  }

  function saveReplacementRules(storage, rules) {
    if (!storage) return;
    try {
      storage.setItem(REPLACEMENT_STORAGE_KEY, JSON.stringify(normalizeReplacementRules(rules)));
    } catch (error) {
      // Ignore storage errors; replacement rules still work for the current session.
    }
  }

  function loadStoredSchemas(storage, defaults = {}) {
    const fallback = {
      inputSchema: defaults.inputSchema || DEFAULT_INPUT_SCHEMA,
      outputSchema: defaults.outputSchema || DEFAULT_OUTPUT_SCHEMA
    };
    if (!storage) return fallback;

    try {
      const stored = JSON.parse(storage.getItem(SCHEMA_STORAGE_KEY) || "{}");
      return {
        inputSchema: typeof stored.inputSchema === "string" ? stored.inputSchema : fallback.inputSchema,
        outputSchema: typeof stored.outputSchema === "string" ? stored.outputSchema : fallback.outputSchema
      };
    } catch (error) {
      return fallback;
    }
  }

  function saveStoredSchemas(storage, schemas) {
    if (!storage) return;
    try {
      storage.setItem(SCHEMA_STORAGE_KEY, JSON.stringify({
        inputSchema: String(schemas.inputSchema || ""),
        outputSchema: String(schemas.outputSchema || "")
      }));
    } catch (error) {
      // Ignore storage errors; schemas still work for the current session.
    }
  }

  function loadStoredOrder(storage) {
    try {
      return normalizeOrder(JSON.parse(storage?.getItem(ORDER_STORAGE_KEY) || "{}"));
    } catch (error) {
      return normalizeOrder();
    }
  }

  function saveStoredOrder(storage, order) {
    try {
      storage?.setItem(ORDER_STORAGE_KEY, JSON.stringify(normalizeOrder(order)));
    } catch (error) {
      // The current selection still applies when storage is disabled.
    }
  }

  function getLocalStorage(doc) {
    try {
      return doc.defaultView ? doc.defaultView.localStorage : null;
    } catch (error) {
      return null;
    }
  }

  function initApp(doc) {
    const storage = getLocalStorage(doc);
    const storedSchemas = loadStoredSchemas(storage);
    const state = {
      files: [],
      folderName: "",
      nestedCount: 0,
      inputSchema: storedSchemas.inputSchema,
      outputSchema: storedSchemas.outputSchema,
      extensionMode: "preserve",
      caseSensitivity: "insensitive",
      order: loadStoredOrder(storage),
      replacements: loadReplacementRules(storage),
      selectedIds: new Set(),
      lastScript: ""
    };

    const els = {
      folderInput: doc.getElementById("folderInput"),
      includeSubfolders: doc.getElementById("includeSubfolders"),
      folderSummary: doc.getElementById("folderSummary"),
      folderNotice: doc.getElementById("folderNotice"),
      headerStatus: doc.getElementById("headerStatus"),
      inputSchema: doc.getElementById("inputSchema"),
      outputSchema: doc.getElementById("outputSchema"),
      moveNotice: doc.getElementById("moveNotice"),
      keepFoldersButton: doc.getElementById("keepFoldersButton"),
      syntaxHelpLink: doc.getElementById("syntaxHelpLink"),
      syntaxHelpModal: doc.getElementById("syntaxHelpModal"),
      syntaxHelpCloseButton: doc.getElementById("syntaxHelpCloseButton"),
      extensionMode: doc.getElementById("extensionMode"),
      caseSensitivity: doc.getElementById("caseSensitivity"),
      sortBy: doc.getElementById("sortBy"),
      sortDirection: doc.getElementById("sortDirection"),
      folderOrder: doc.getElementById("folderOrder"),
      counterDigits: doc.getElementById("counterDigits"),
      schemaMessages: doc.getElementById("schemaMessages"),
      replacementSummary: doc.getElementById("replacementSummary"),
      replacementRulesList: doc.getElementById("replacementRulesList"),
      addReplacementButton: doc.getElementById("addReplacementButton"),
      clearReplacementsButton: doc.getElementById("clearReplacementsButton"),
      capturePreview: doc.getElementById("capturePreview"),
      previewBody: doc.getElementById("previewBody"),
      planSummary: doc.getElementById("planSummary"),
      scriptSummary: doc.getElementById("scriptSummary"),
      scriptPreview: doc.getElementById("scriptPreview"),
      generateScriptButton: doc.getElementById("generateScriptButton"),
      copyScriptButton: doc.getElementById("copyScriptButton"),
      downloadScriptButton: doc.getElementById("downloadScriptButton"),
      selectReadyButton: doc.getElementById("selectReadyButton"),
      clearSelectionButton: doc.getElementById("clearSelectionButton")
    };

    doc.querySelectorAll("[data-i18n]").forEach((node) => {
      const key = node.getAttribute("data-i18n");
      if (STRINGS[key]) node.textContent = STRINGS[key];
    });

    els.inputSchema.value = state.inputSchema;
    els.outputSchema.value = state.outputSchema;
    for (const key of Object.keys(state.order)) {
      const field = els[key];
      field.value = state.order[key];
      field.addEventListener("change", () => {
        state.order = normalizeOrder({ ...state.order, [key]: field.value });
        saveStoredOrder(storage, state.order);
        clearGeneratedScript();
        render();
      });
    }

    function getCurrentPlan({ selectAll = false } = {}) {
      return createRenamePlan({
        ...state.order,
        files: state.files.map((file) => ({ ...file, selected: selectAll || state.selectedIds.has(file.id) })),
        includeSubfolders: els.includeSubfolders.checked,
        inputSchema: state.inputSchema,
        outputSchema: state.outputSchema,
        extensionMode: state.extensionMode,
        caseSensitivity: state.caseSensitivity,
        replacements: state.replacements
      });
    }

    function clearGeneratedScript() {
      state.lastScript = "";
      els.scriptPreview.value = "";
    }

    function persistSchemas() {
      saveStoredSchemas(storage, {
        inputSchema: state.inputSchema,
        outputSchema: state.outputSchema
      });
    }

    function openSyntaxHelp() {
      els.syntaxHelpModal.hidden = false;
      doc.body.classList.add("modal-open");
      els.syntaxHelpCloseButton.focus();
    }

    function closeSyntaxHelp() {
      els.syntaxHelpModal.hidden = true;
      doc.body.classList.remove("modal-open");
      els.syntaxHelpLink.focus();
    }

    function renderMessages(plan) {
      els.schemaMessages.innerHTML = "";
      const messages = [
        ...plan.validation.schemaErrors.map((text) => ({ type: "error", text })),
        ...plan.validation.schemaWarnings.map((text) => ({ type: "warning", text }))
      ];
      if (plan.validation.duplicateMessage) {
        messages.push({ type: "error", text: plan.validation.duplicateMessage });
      }

      if (messages.length === 0) {
        const node = doc.createElement("div");
        node.className = "message info";
        node.textContent = "Schemas and replacements are valid.";
        els.schemaMessages.appendChild(node);
        return;
      }

      messages.forEach((message) => {
        const node = doc.createElement("div");
        node.className = `message ${message.type}`;
        node.textContent = message.text;
        els.schemaMessages.appendChild(node);
      });
    }

    function renderCaptures(plan) {
      els.capturePreview.innerHTML = "";
      const item = plan.items.find((candidate) => candidate.matched && candidate.selected)
        || plan.items.find((candidate) => candidate.matched);
      if (!item) {
        const dt = doc.createElement("dt");
        const dd = doc.createElement("dd");
        dt.textContent = "Waiting";
        dd.textContent = state.files.length === 0 ? "Choose a folder." : "No matching files.";
        els.capturePreview.append(dt, dd);
        return;
      }

      Object.entries(item.captures).forEach(([name, value]) => {
        const dt = doc.createElement("dt");
        const dd = doc.createElement("dd");
        dt.textContent = `%${name}`;
        dd.textContent = value;
        els.capturePreview.append(dt, dd);
      });

      Object.entries(item.systemVariables).forEach(([name, value]) => {
        const dt = doc.createElement("dt");
        const dd = doc.createElement("dd");
        dt.textContent = `@${name}`;
        dd.textContent = value || "(empty)";
        els.capturePreview.append(dt, dd);
      });
    }

    function renderReplacementRules() {
      els.replacementRulesList.innerHTML = "";

      if (state.replacements.length === 0) {
        const empty = doc.createElement("div");
        empty.className = "replacement-empty";
        empty.textContent = "No replacement rules yet.";
        els.replacementRulesList.appendChild(empty);
        return;
      }

      state.replacements.forEach((rule, index) => {
        const row = doc.createElement("div");
        row.className = "replacement-row";
        row.setAttribute("data-rule-id", rule.id);

        const toggleLabel = doc.createElement("label");
        toggleLabel.className = "replacement-toggle";
        const toggle = doc.createElement("input");
        toggle.type = "checkbox";
        toggle.checked = rule.enabled;
        toggle.setAttribute("data-action", "toggle");
        toggleLabel.append(toggle, doc.createTextNode("On"));

        const findInput = doc.createElement("input");
        findInput.className = "replacement-input";
        findInput.type = "text";
        findInput.placeholder = "Find";
        findInput.value = rule.find;
        findInput.setAttribute("data-field", "find");
        findInput.setAttribute("aria-label", `Find text for replacement rule ${index + 1}`);

        const replaceInput = doc.createElement("input");
        replaceInput.className = "replacement-input";
        replaceInput.type = "text";
        replaceInput.placeholder = "Replace";
        replaceInput.value = rule.replace;
        replaceInput.setAttribute("data-field", "replace");
        replaceInput.setAttribute("aria-label", `Replacement text for rule ${index + 1}`);

        const upButton = doc.createElement("button");
        upButton.className = "button secondary-button mini-button";
        upButton.type = "button";
        upButton.textContent = "Up";
        upButton.disabled = index === 0;
        upButton.setAttribute("data-action", "up");

        const downButton = doc.createElement("button");
        downButton.className = "button secondary-button mini-button";
        downButton.type = "button";
        downButton.textContent = "Down";
        downButton.disabled = index === state.replacements.length - 1;
        downButton.setAttribute("data-action", "down");

        const deleteButton = doc.createElement("button");
        deleteButton.className = "button secondary-button mini-button";
        deleteButton.type = "button";
        deleteButton.textContent = "Delete";
        deleteButton.setAttribute("data-action", "delete");

        row.append(toggleLabel, findInput, replaceInput, upButton, downButton, deleteButton);
        els.replacementRulesList.appendChild(row);
      });
    }

    function pathCell(path) {
      const cell = doc.createElement("td");
      cell.className = path ? "filename" : "muted";
      const slash = path ? path.lastIndexOf("/") : -1;
      if (slash !== -1) {
        const prefix = doc.createElement("span");
        prefix.className = "folder-path";
        prefix.textContent = path.slice(0, slash + 1);
        cell.appendChild(prefix);
      }
      cell.append(path ? path.slice(slash + 1) : "-");
      return cell;
    }

    const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

    function sourceCell(item, sortBy) {
      const cell = pathCell(item.sourceRelativePath);
      if (sortBy === "modified" || sortBy === "size") {
        const detail = doc.createElement("span");
        detail.className = "sort-value";
        detail.textContent = sortBy === "modified" ? dateFormat.format(item.lastModified) : formatBytes(item.sizeBytes);
        cell.appendChild(detail);
      }
      return cell;
    }

    function renderPreview(plan) {
      els.previewBody.innerHTML = "";

      if (plan.items.length === 0) {
        const row = doc.createElement("tr");
        const cell = doc.createElement("td");
        cell.colSpan = 6;
        cell.textContent = state.files.length
          ? "All files are in subfolders. Enable “Include subfolders” to see them."
          : "Choose a folder to begin.";
        row.appendChild(cell);
        els.previewBody.appendChild(row);
        return;
      }

      plan.items.forEach((item) => {
        const row = doc.createElement("tr");
        const hasWarnings = item.warnings.length > 0 && item.errors.length === 0;
        const tone = item.status === "ready" ? (hasWarnings ? "warning" : "ready")
          : item.status === "skipped" ? "skipped" : "blocked";
        row.className = `row-${tone}`;

        const selectCell = doc.createElement("td");
        const checkbox = doc.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = item.selected;
        checkbox.setAttribute("data-file-id", item.id);
        checkbox.setAttribute("aria-label", `Include ${item.sourceRelativePath}`);
        selectCell.appendChild(checkbox);

        const statusCell = doc.createElement("td");
        const pill = doc.createElement("span");
        pill.className = `status-pill ${tone}`;
        pill.textContent = STATUS_LABELS[item.status] || item.status;
        statusCell.appendChild(pill);

        const captureCell = doc.createElement("td");
        captureCell.textContent = Object.entries(item.captures)
          .map(([name, value]) => `%${name}=${value}`)
          .join(", ") || "-";

        const messageCell = doc.createElement("td");
        const messages = [...item.errors, ...item.warnings];
        messageCell.textContent = messages.join(" ") || "-";

        row.append(selectCell, statusCell, sourceCell(item, plan.sortBy), pathCell(item.targetRelativePath), captureCell, messageCell);
        els.previewBody.appendChild(row);
      });
    }

    function renderSummaries(plan) {
      const count = state.files.length;
      els.folderSummary.textContent = count ? `${count} file${count === 1 ? "" : "s"} loaded` : "No files loaded";
      els.headerStatus.textContent = state.files.length ? `${plan.validation.selectedFiles} selected / ${state.files.length} loaded` : "No files loaded";
      const root = state.folderName ? `“${state.folderName}”` : "the selected folder";
      const scope = els.includeSubfolders.checked ? "Including" : "Excluding";
      els.folderNotice.textContent = `Paths start inside ${root}.` + (state.nestedCount
        ? ` ${scope} ${state.nestedCount} file${state.nestedCount === 1 ? "" : "s"} in subfolders.`
        : "");
      els.moveNotice.hidden = state.outputSchema.includes("/") || !plan.items.some((item) =>
        item.selected && item.systemVariables.dir && item.targetRelativePath && !item.targetRelativePath.includes("/"));
      els.planSummary.textContent = `${plan.validation.readyFiles} ready, ${plan.validation.unmatchedFiles} unmatched, ${plan.validation.conflictedFiles + plan.validation.invalidFiles} blocked, ${plan.validation.selectedFiles} selected.`;
      els.scriptSummary.textContent = state.lastScript ? `${getScriptItems(plan).length} rename pair${getScriptItems(plan).length === 1 ? "" : "s"} in script` : "No script generated";
      const enabledCount = state.replacements.filter((rule) => rule.enabled).length;
      els.replacementSummary.textContent = `${enabledCount} enabled / ${state.replacements.length} total`;
    }

    function renderControls(plan) {
      els.generateScriptButton.disabled = !plan.validation.canGenerateScript;
      els.copyScriptButton.disabled = !state.lastScript;
      els.downloadScriptButton.disabled = !state.lastScript;
      els.selectReadyButton.disabled = plan.items.length === 0;
      els.clearSelectionButton.disabled = plan.validation.selectedFiles === 0;
      els.clearReplacementsButton.disabled = state.replacements.length === 0;
    }

    function render(options = {}) {
      const shouldRenderReplacementRules = options.renderReplacementRules !== false;
      const plan = getCurrentPlan();
      renderMessages(plan);
      if (shouldRenderReplacementRules) {
        renderReplacementRules();
      }
      renderCaptures(plan);
      renderPreview(plan);
      renderSummaries(plan);
      renderControls(plan);
      return plan;
    }

    els.folderInput.addEventListener("change", (event) => {
      const browserFiles = Array.from(event.target.files || []);
      const firstPath = browserFiles[0]?.webkitRelativePath || "";
      state.folderName = firstPath.includes("/") ? firstPath.split("/")[0] : "";
      state.files = browserFiles.map(createFileEntryFromBrowserFile);
      state.nestedCount = state.files.filter((file) => file.relativePath.includes("/")).length;
      state.selectedIds = new Set(state.files.map((file) => file.id));
      clearGeneratedScript();
      render();
    });

    els.includeSubfolders.addEventListener("change", () => {
      clearGeneratedScript();
      render();
    });

    els.replacementRulesList.addEventListener("input", (event) => {
      const field = event.target.getAttribute("data-field");
      if (!field) return;
      const row = event.target.closest("[data-rule-id]");
      const rule = state.replacements.find((candidate) => candidate.id === row.getAttribute("data-rule-id"));
      if (!rule) return;
      rule[field] = event.target.value;
      saveReplacementRules(storage, state.replacements);
      clearGeneratedScript();
      render({ renderReplacementRules: false });
    });

    els.replacementRulesList.addEventListener("change", (event) => {
      if (event.target.getAttribute("data-action") !== "toggle") return;
      const row = event.target.closest("[data-rule-id]");
      const rule = state.replacements.find((candidate) => candidate.id === row.getAttribute("data-rule-id"));
      if (!rule) return;
      rule.enabled = event.target.checked;
      saveReplacementRules(storage, state.replacements);
      clearGeneratedScript();
      render({ renderReplacementRules: false });
    });

    els.replacementRulesList.addEventListener("click", (event) => {
      const action = event.target.getAttribute("data-action");
      if (!action || action === "toggle") return;
      const row = event.target.closest("[data-rule-id]");
      const index = state.replacements.findIndex((candidate) => candidate.id === row.getAttribute("data-rule-id"));
      if (index === -1) return;

      if (action === "up" && index > 0) {
        [state.replacements[index - 1], state.replacements[index]] = [state.replacements[index], state.replacements[index - 1]];
      } else if (action === "down" && index < state.replacements.length - 1) {
        [state.replacements[index + 1], state.replacements[index]] = [state.replacements[index], state.replacements[index + 1]];
      } else if (action === "delete") {
        state.replacements.splice(index, 1);
      }

      saveReplacementRules(storage, state.replacements);
      clearGeneratedScript();
      render();
    });

    els.addReplacementButton.addEventListener("click", () => {
      state.replacements.push(createReplacementRule());
      saveReplacementRules(storage, state.replacements);
      clearGeneratedScript();
      render();
    });

    els.clearReplacementsButton.addEventListener("click", () => {
      state.replacements = [];
      saveReplacementRules(storage, state.replacements);
      clearGeneratedScript();
      render();
    });

    els.inputSchema.addEventListener("input", () => {
      state.inputSchema = els.inputSchema.value;
      persistSchemas();
      clearGeneratedScript();
      render();
    });

    function updateOutputSchema() {
      state.outputSchema = els.outputSchema.value;
      persistSchemas();
      clearGeneratedScript();
      render();
    }

    els.outputSchema.addEventListener("input", updateOutputSchema);
    doc.querySelectorAll("[data-counter]").forEach((button) => {
      button.addEventListener("click", () => {
        const field = els.outputSchema;
        const name = button.dataset.counter;
        const following = field.value.slice(field.selectionEnd);
        const token = /^[A-Za-z0-9_]/.test(following) ? `@{${name}}` : `@${name}`;
        field.setRangeText(token, field.selectionStart, field.selectionEnd, "end");
        updateOutputSchema();
        field.focus();
      });
    });

    els.keepFoldersButton.addEventListener("click", () => {
      els.outputSchema.value = "@dir/" + els.outputSchema.value;
      updateOutputSchema();
      els.outputSchema.focus();
    });

    els.syntaxHelpLink.addEventListener("click", (event) => {
      event.preventDefault();
      openSyntaxHelp();
    });

    els.syntaxHelpCloseButton.addEventListener("click", () => {
      closeSyntaxHelp();
    });

    els.syntaxHelpModal.addEventListener("click", (event) => {
      if (event.target === els.syntaxHelpModal) {
        closeSyntaxHelp();
      }
    });

    doc.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !els.syntaxHelpModal.hidden) {
        closeSyntaxHelp();
      }
    });

    els.extensionMode.addEventListener("change", () => {
      state.extensionMode = els.extensionMode.value;
      clearGeneratedScript();
      render();
    });

    els.caseSensitivity.addEventListener("change", () => {
      state.caseSensitivity = els.caseSensitivity.value;
      clearGeneratedScript();
      render();
    });

    els.previewBody.addEventListener("change", (event) => {
      const fileId = event.target.getAttribute("data-file-id");
      if (!fileId) return;
      if (event.target.checked) {
        state.selectedIds.add(fileId);
      } else {
        state.selectedIds.delete(fileId);
      }
      clearGeneratedScript();
      render();
    });

    function selectVisibleItems(selectReady) {
      // Check candidate rows together so clearing the selection cannot hide collisions.
      for (const item of getCurrentPlan({ selectAll: selectReady }).items) {
        if (selectReady && item.status === "ready") {
          state.selectedIds.add(item.id);
        } else {
          state.selectedIds.delete(item.id);
        }
      }
      clearGeneratedScript();
      render();
    }

    els.selectReadyButton.addEventListener("click", () => selectVisibleItems(true));
    els.clearSelectionButton.addEventListener("click", () => selectVisibleItems(false));

    els.generateScriptButton.addEventListener("click", () => {
      const plan = render();
      if (!plan.validation.canGenerateScript) return;
      state.lastScript = generateRenameScript(plan);
      els.scriptPreview.value = state.lastScript;
      renderControls(plan);
      renderSummaries(plan);
    });

    els.copyScriptButton.addEventListener("click", async () => {
      if (!state.lastScript) return;
      await navigator.clipboard.writeText(state.lastScript);
      els.scriptSummary.textContent = "Script copied";
    });

    els.downloadScriptButton.addEventListener("click", () => {
      if (!state.lastScript) return;
      downloadTextFile("rename.sh", state.lastScript);
    });

    render();
  }

  const api = {
    STRINGS,
    DEFAULT_INPUT_SCHEMA,
    DEFAULT_OUTPUT_SCHEMA,
    tokenizeSchema,
    validateOutputSchema,
    validateReplacementRules,
    splitExtension,
    createFileEntryFromName,
    createFileEntryFromBrowserFile,
    createRenamePlan,
    getScriptItems,
    generateRenameScript,
    shellQuote,
    validateFilename,
    validateTargetPath,
    applyReplacementRulesToSegment,
    applyReplacementRulesToTargetPath,
    loadStoredSchemas,
    saveStoredSchemas,
    loadStoredOrder,
    saveStoredOrder,
    matchFilename,
    renderOutput
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  if (root) {
    root.RemanerRenamer = api;
    if (root.document) {
      root.document.addEventListener("DOMContentLoaded", () => initApp(root.document));
    }
  }
})(typeof window !== "undefined" ? window : undefined);
