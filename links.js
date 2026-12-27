// Recognises Google Drive links in any text. No browser APIs, so it can be tested alone.

const ID = "([\\w-]{15,})";
const URL_PATTERN = /(?:drive\.usercontent|drive|docs)\.google\.com\/[^\s"'<>()\\]+/gi;

const PATTERNS = [
  ["folder", new RegExp(`/folders/${ID}`)],
  ["folder", new RegExp(`/(?:embedded)?folderview\\?(?:[^#]*&)?id=${ID}`, "i")],
  ["document", new RegExp(`/document/(?:u/\\d+/)?d/${ID}`)],
  ["spreadsheets", new RegExp(`/spreadsheets/(?:u/\\d+/)?d/${ID}`)],
  ["presentation", new RegExp(`/presentation/(?:u/\\d+/)?d/${ID}`)],
  ["drawings", new RegExp(`/drawings/(?:u/\\d+/)?d/${ID}`)],
  ["file", new RegExp(`/file/(?:u/\\d+/)?d/${ID}`)],
  ["file", new RegExp(`/(?:uc|download|thumbnail)\\?(?:[^#]*&)?id=${ID}`)],
  ["unknown", new RegExp(`/open\\?(?:[^#]*&)?id=${ID}`)], // may be a file or a folder
];

// Undoes the escaping used by redirect links (google.com/url?q=...) and embedded JSON.
function unescapeUrlText(text) {
  let out = text
    .replace(/\\\//g, "/")
    .replace(/\\u003d/gi, "=")
    .replace(/\\u0026/gi, "&")
    .replace(/&amp;/gi, "&")
    .replace(/__;[^\s"'<>]*/g, " "); // end of a Proofpoint "urldefense" link
  for (let i = 0; i < 2; i++) {
    out = out.replace(/%(?:2F|3A|3F|3D|26|25)/gi, (code) => decodeURIComponent(code));
  }
  return out;
}

export function parseDriveUrl(url) {
  for (const [kind, pattern] of PATTERNS) {
    const match = url.match(pattern);
    if (!match) continue;
    return {
      kind,
      id: match[1],
      resourceKey: url.match(/[?&]resourcekey=([\w-]+)/i)?.[1] || "",
      account: url.match(/\/u\/(\d+)\//)?.[1] || url.match(/[?&]authuser=(\d+)/)?.[1] || "",
    };
  }
  return null;
}

// Takes [{text, label}] and returns one entry per distinct Drive item.
export function extractLinks(candidates) {
  const items = new Map();
  for (const { text, label = "" } of candidates) {
    for (const url of unescapeUrlText(text).match(URL_PATTERN) || []) {
      const link = parseDriveUrl(url);
      if (!link) continue;
      // A label that is itself a URL says nothing useful.
      const name = /google\.com|https?:/i.test(label) ? "" : label;
      const known = items.get(link.id);
      if (!known) {
        items.set(link.id, { ...link, label: name });
        continue;
      }
      if (known.kind === "unknown") known.kind = link.kind;
      known.label ||= name;
      known.resourceKey ||= link.resourceKey;
      known.account ||= link.account;
    }
  }
  return [...items.values()];
}
