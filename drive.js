// Talks to Google Drive using the browser's own sign-in.
import { parseDriveUrl } from "./links.js";

const EXPORT_FORMATS = {
  office: { document: "docx", spreadsheets: "xlsx", presentation: "pptx", drawings: "png" },
  pdf: { document: "pdf", spreadsheets: "pdf", presentation: "pdf", drawings: "pdf" },
};

export const isGoogleDoc = (kind) => kind in EXPORT_FORMATS.office;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withParams(base, item, params = {}) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  if (item.resourceKey) url.searchParams.set("resourcekey", item.resourceKey);
  if (item.account) url.searchParams.set("authuser", item.account);
  return url.href;
}

function fileUrl(item) {
  // confirm=t skips the "too large to scan for viruses" page that would otherwise be saved.
  return withParams("https://drive.usercontent.google.com/download", item, {
    id: item.id,
    export: "download",
    confirm: "t",
  });
}

function exportUrl(item, format) {
  const extension = EXPORT_FORMATS[format][item.kind];
  const base = `https://docs.google.com/${item.kind}/d/${item.id}/export`;
  return item.kind === "presentation" || item.kind === "drawings"
    ? withParams(`${base}/${extension}`, item)
    : withParams(base, item, { format: extension });
}

async function get(url, signal) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(url, { credentials: "include", signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      // A redirect to Google's sign-in page is blocked and also ends up here.
      throw new Error(
        navigator.onLine
          ? "Google asked for a sign-in: this account may not have access"
          : "No internet connection",
      );
    }
    const busy = response.status === 429 || response.status >= 500;
    if (!busy || attempt === 2) return response;
    await response.body?.cancel();
    await sleep(3000 * (attempt + 1));
  }
}

async function explainFailure(response) {
  const page = await response.text();
  if (/quota|too many users/i.test(page)) return "Google's download limit for this file is used up: try again tomorrow";
  if (response.status === 404) return "Not found, or not shared with your account";
  if (response.status === 401 || response.status === 403) return "No access, or the owner turned off downloads";
  if (response.status === 429) return "Google is limiting requests: wait a while, then retry";
  return `Google sent a web page instead of the file (status ${response.status})`;
}

export function filenameFromHeader(header) {
  const encoded = header.match(/filename\*\s*=\s*UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      // Malformed encoding: use the plain name.
    }
  }
  return header.match(/filename\s*=\s*"((?:[^"\\]|\\.)*)"/i)?.[1].replace(/\\(.)/g, "$1") || "";
}

// Opens the download just far enough to read its headers. Only real files have a
// Content-Disposition header, so error pages never get saved as if they were the file.
async function check(url, signal) {
  const response = await get(url, signal);
  const disposition = response.headers.get("content-disposition");
  if (!response.ok || !disposition) throw new Error(await explainFailure(response));
  await response.body?.cancel();
  return { url, name: filenameFromHeader(disposition) };
}

// Returns { url, name } for a file or Google Doc.
export async function prepareDownload(item, format, signal) {
  if (!isGoogleDoc(item.kind)) return check(fileUrl(item), signal);
  try {
    return await check(exportUrl(item, format), signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    // Uploaded Word/Excel/PowerPoint files share the Google Docs link format.
    return check(fileUrl(item), signal).catch(() => {
      throw error;
    });
  }
}

// open?id=... links don't say what they point to; Google's redirect does.
export async function resolveUnknown(item, signal) {
  const response = await get(withParams("https://drive.google.com/open", item, { id: item.id }), signal);
  await response.body?.cancel();
  const target = parseDriveUrl(response.url);
  const known = target?.id === item.id && target.kind !== "unknown";
  return { ...item, kind: known ? target.kind : "file" };
}

// Returns { name, entries, unsupported } for one folder level.
export async function listFolder(item, signal) {
  const response = await get(
    withParams("https://drive.google.com/embeddedfolderview", item, { id: item.id }),
    signal,
  );
  if (!response.ok) throw new Error(await explainFailure(response));
  const page = new DOMParser().parseFromString(await response.text(), "text/html");
  if (!page.querySelector("#flip-contents, .flip-entries")) {
    throw new Error("Couldn't read this folder: it may need a sign-in or access");
  }

  const entries = [];
  const unsupported = [];
  for (const entry of page.querySelectorAll(".flip-entry")) {
    const title = entry.querySelector(".flip-entry-title")?.textContent.trim() || "Untitled";
    const link = parseDriveUrl(entry.querySelector("a")?.getAttribute("href") || "");
    if (link) entries.push({ ...link, account: item.account, label: title });
    else unsupported.push(title); // Forms, Sites and Maps can't be downloaded
  }
  return { name: page.title.trim() || "Drive folder", entries, unsupported };
}
