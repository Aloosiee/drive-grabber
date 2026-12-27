// Turns Drive names into names Windows, macOS and the browser all accept.

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const MAX_LENGTH = 100; // keeps nested folders under Windows' 260-character path limit

export function cleanName(name) {
  let clean = name
    .replace(/\p{Cf}/gu, "") // invisible characters, which browsers reject
    .replace(/[\p{Cc}<>:"/\\|?*~]/gu, "_")
    .trim()
    .replace(/^\.+/, "_")
    .replace(/[. ]+$/, "");
  if (RESERVED.test(clean)) clean = `_${clean}`;
  if (clean.length > MAX_LENGTH) {
    const extension = clean.match(/\.[^. ]{1,10}$/)?.[0] || "";
    const stem = clean.slice(0, MAX_LENGTH - extension.length).replace(/[\uD800-\uDBFF]$/, ""); // don't split an emoji
    clean = stem.trimEnd() + extension;
  }
  return clean || "Untitled";
}

export function cleanPath(path) {
  const parts = path.split(/[\\/]+/).filter((part) => part.trim());
  return parts.map(cleanName).join("/") || "Drive Grabber";
}

// Drive allows two folders with the same name side by side; a disk doesn't.
export function uniqueFolder(path, used) {
  let candidate = path;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${path} (${n})`;
  used.add(candidate.toLowerCase());
  return candidate;
}
