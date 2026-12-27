// Compares this version with the latest GitHub release and installs it in place.

const REPO = "Aloosiee/drive-grabber";
const CHECK_EVERY = 6 * 60 * 60 * 1000;

export const releasesPage = `https://github.com/${REPO}/releases/latest`;
export const currentVersion = chrome.runtime.getManifest().version;

export function isNewer(a, b) {
  const [left, right] = [a, b].map((version) => version.replace(/^v/, "").split(".").map(Number));
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] || 0) - (right[i] || 0);
    if (difference) return difference > 0;
  }
  return false;
}

async function getJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered with status ${response.status}`);
  return response.json();
}

// Returns { tag, version, notes } when there is something newer, otherwise null.
export async function checkForUpdate({ force = false } = {}) {
  let { updateCheck } = await chrome.storage.local.get("updateCheck");
  if (force || !updateCheck || Date.now() - updateCheck.time > CHECK_EVERY) {
    const release = await getJson(`https://api.github.com/repos/${REPO}/releases/latest`);
    updateCheck = {
      time: Date.now(),
      release: release && {
        tag: release.tag_name,
        version: release.tag_name.replace(/^v/, ""),
        notes: release.body || "",
      },
    };
    await chrome.storage.local.set({ updateCheck });
  }
  const { release } = updateCheck;
  return release && isNewer(release.version, currentVersion) ? release : null;
}

// ---------- The extension's own folder ----------
// Extensions can't write to their own files, so the user picks the folder once
// and the browser remembers it.

function folderStore(mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("updates", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("folder");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = action(open.result.transaction("folder", mode).objectStore("folder"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    };
  });
}

export const hasFolder = async () => Boolean(await folderStore("readonly", (store) => store.get("handle")));
const forgetFolder = () => folderStore("readwrite", (store) => store.delete("handle"));

async function openFolder() {
  let folder = await folderStore("readonly", (store) => store.get("handle"));
  if (folder) {
    if ((await folder.requestPermission({ mode: "readwrite" })) !== "granted") {
      throw new Error("The browser wasn't allowed to change the extension's folder");
    }
  } else {
    folder = await window.showDirectoryPicker({ id: "extension", mode: "readwrite" });
  }

  let manifest = null;
  try {
    const file = await (await folder.getFileHandle("manifest.json")).getFile();
    manifest = JSON.parse(await file.text());
  } catch {
    // Not an extension folder, or it has been moved.
  }
  if (manifest?.name !== chrome.runtime.getManifest().name) {
    await forgetFolder();
    throw new Error("That isn't the Drive Grabber folder. Choose the one that contains manifest.json");
  }
  await folderStore("readwrite", (store) => store.put(folder, "handle"));
  return folder;
}

// ---------- Installing ----------

// The checksum Git gives a file, which is how GitHub lists them.
async function gitChecksum(bytes) {
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const blob = new Uint8Array(header.length + bytes.length);
  blob.set(header);
  blob.set(bytes, header.length);
  const digest = await crypto.subtle.digest("SHA-1", blob);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function downloadRelease(tag) {
  const listing = await getJson(`https://api.github.com/repos/${REPO}/git/trees/${tag}?recursive=1`);
  const entries = (listing?.tree || []).filter((entry) => entry.type === "blob" && !entry.path.startsWith("."));
  if (!entries.some((entry) => entry.path === "manifest.json")) throw new Error("This release is incomplete");
  return Promise.all(
    entries.map(async ({ path, sha }) => {
      const response = await fetch(`https://raw.githubusercontent.com/${REPO}/${tag}/${path}`);
      if (!response.ok) throw new Error(`Couldn't download ${path}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if ((await gitChecksum(bytes)) !== sha) throw new Error(`${path} arrived damaged`);
      return { path, bytes };
    }),
  );
}

async function writeFile(folder, path, bytes) {
  const parts = path.split("/");
  const name = parts.pop();
  for (const part of parts) folder = await folder.getDirectoryHandle(part, { create: true });
  const writer = await (await folder.getFileHandle(name, { create: true })).createWritable();
  await writer.write(bytes);
  await writer.close();
}

// Must be called from a click. The extension restarts itself at the end.
export async function installUpdate({ tag, version }, onProgress) {
  const folder = await openFolder();
  onProgress("Downloading…");
  const files = await downloadRelease(tag); // everything arrives before anything is replaced
  files.sort((a, b) => (a.path === "manifest.json") - (b.path === "manifest.json"));
  onProgress("Installing…");
  for (const { path, bytes } of files) await writeFile(folder, path, bytes);

  // Reads from the folder the browser really runs, which exposes a second copy.
  const running = await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json();
  if (running.version !== version) {
    await forgetFolder();
    throw new Error("That folder is a different copy. Choose the one shown for Drive Grabber on the extensions page");
  }
  chrome.runtime.reload();
}
