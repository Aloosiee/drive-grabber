import { extractLinks } from "./links.js";
import { listFolder, prepareDownload, resolveUnknown } from "./drive.js";
import { cleanName, cleanPath, uniqueFolder } from "./paths.js";
import { checkForUpdate, currentVersion, hasFolder, installUpdate, releasesPage } from "./updates.js";

const PARALLEL = 3;
const KIND_NAMES = {
  folder: "Folder",
  file: "File",
  document: "Google Doc",
  spreadsheets: "Google Sheet",
  presentation: "Google Slides",
  drawings: "Drawing",
  unknown: "File or folder",
};

const $ = (id) => document.getElementById(id);
const rows = []; // one per link: { link, checked, tasks, skipped, el }
const activeDownloads = new Map(); // browser download id -> { task, resolve, reject }
let usedFolders = new Set();
let controller = null; // set while downloading
let update = null; // a newer release, if there is one

// ---------- Links ----------

function addLinks(links) {
  const known = new Set(rows.map((row) => row.link.id));
  const added = links.filter((link) => !known.has(link.id));
  for (const link of added) rows.push(createRow(link));
  render();
  return added.length;
}

function createRow(link) {
  const row = { link, checked: true, tasks: [], skipped: [] };
  const li = document.createElement("li");
  const checkbox = Object.assign(document.createElement("input"), { type: "checkbox" });
  const kind = Object.assign(document.createElement("span"), { className: "kind" });
  const name = Object.assign(document.createElement("a"), {
    className: "name",
    href: `https://drive.google.com/open?id=${link.id}${link.resourceKey ? `&resourcekey=${link.resourceKey}` : ""}`,
    target: "_blank",
    rel: "noreferrer",
  });
  const status = Object.assign(document.createElement("span"), { className: "status" });
  const problems = Object.assign(document.createElement("ul"), { className: "problems" });
  checkbox.addEventListener("change", () => {
    row.checked = checkbox.checked;
    render();
  });
  li.append(checkbox, kind, name, status, problems);
  $("list").append(li);
  row.el = { checkbox, kind, name, status, problems };
  return row;
}

// ---------- Download queue ----------
// A task is one file or one folder. Finishing a folder task adds its contents to the queue.

function createTask(row, item, dir) {
  const task = { row, item, dir, state: "waiting", error: "", received: 0 };
  row.tasks.push(task);
  return task;
}

function runQueue(queue, signal) {
  return new Promise((resolve) => {
    let running = 0;
    const next = () => {
      if (signal.aborted) {
        for (const task of queue.splice(0)) Object.assign(task, { state: "failed", error: "Cancelled" });
      }
      while (running < PARALLEL && queue.length) {
        running++;
        runTask(queue.shift(), queue, signal).finally(() => {
          running--;
          next();
        });
      }
      render();
      if (!running && !queue.length) resolve();
    };
    next();
  });
}

async function runTask(task, queue, signal) {
  Object.assign(task, { state: "running", error: "", received: 0 });
  render();
  try {
    if (task.item.kind === "unknown") {
      task.item = await resolveUnknown(task.item, signal);
      if (task === task.row.tasks[0]) task.row.link.kind = task.item.kind;
    }
    if (task.item.kind === "folder") await openFolder(task, queue, signal);
    else await saveFile(task, signal);
    task.state = "done";
  } catch (error) {
    task.state = "failed";
    task.error = signal.aborted ? "Cancelled" : error.message;
  }
}

async function openFolder(task, queue, signal) {
  const { row, item } = task;
  const { name, entries, unsupported } = await listFolder(item, signal);
  if (task === row.tasks[0]) row.link.label = name;

  const dir = uniqueFolder(`${task.dir}/${cleanName(name)}`, usedFolders);
  row.skipped.push(...unsupported);
  for (const entry of entries) {
    if (entry.kind === "folder") {
      if (row.folderIds.has(entry.id)) continue; // a shortcut can point back to a parent
      row.folderIds.add(entry.id);
    }
    queue.push(createTask(row, entry, dir));
  }
}

async function saveFile(task, signal) {
  const { url, name } = await prepareDownload(task.item, $("format").value, signal);
  const filename = cleanName(name || task.item.label || task.item.id);
  if (task === task.row.tasks[0]) task.row.link.label = filename;
  signal.throwIfAborted();

  const save = (path) =>
    chrome.downloads.download({ url, filename: path, conflictAction: "uniquify", saveAs: false });
  const path = `${task.dir}/${filename}`;
  // The browser refuses a few risky extensions, such as .lnk, so those get ".download" added.
  const id = await save(path).catch(() => save(`${path}.download`));
  await new Promise((resolve, reject) => {
    activeDownloads.set(id, { task, resolve, reject });
    if (signal.aborted) chrome.downloads.cancel(id);
    refreshDownload(id); // it may have finished before we started listening
  }).finally(() => activeDownloads.delete(id));
}

async function refreshDownload(id) {
  const [download] = await chrome.downloads.search({ id });
  const active = activeDownloads.get(id);
  if (!active) return;
  if (!download) return active.reject(new Error("Removed from the browser's downloads"));

  active.task.received = download.bytesReceived;
  if (download.state === "complete") active.resolve();
  else if (download.state === "interrupted") {
    active.reject(
      new Error(
        download.error === "FILE_NAME_TOO_LONG"
          ? "The full folder path is too long for this computer: use a shorter folder name above"
          : `Download stopped (${download.error || "unknown reason"})`,
      ),
    );
  } else if (!["safe", "accepted"].includes(download.danger)) {
    active.reject(new Error("The browser flagged this file: open its downloads list to keep or discard it"));
  }
}

chrome.downloads.onChanged.addListener(({ id }) => {
  if (activeDownloads.has(id)) refreshDownload(id);
});

setInterval(async () => {
  if (!activeDownloads.size) return;
  await Promise.all([...activeDownloads.keys()].map(refreshDownload));
  render();
}, 1000);

async function run(tasks) {
  controller = new AbortController();
  await runQueue(tasks, controller.signal);
  controller = null;
  for (const row of rows) {
    if (row.tasks.length && row.tasks.every((task) => task.state === "done")) row.checked = false;
  }
  render();
}

function startDownload() {
  const base = cleanPath($("folder").value);
  const account = $("account").value;
  usedFolders = new Set();
  const tasks = rows
    .filter((row) => row.checked)
    .map((row) => {
      row.tasks = [];
      row.skipped = [];
      row.folderIds = new Set([row.link.id]);
      return createTask(row, { ...row.link, account: account || row.link.account }, base);
    });
  run(tasks);
}

const failedTasks = () => rows.flatMap((row) => row.tasks.filter((task) => task.state === "failed"));

// ---------- Display ----------

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let unit = 0;
  while (bytes >= 1000 && unit < units.length - 1) {
    bytes /= 1000;
    unit++;
  }
  return `${bytes.toFixed(unit > 1 ? 1 : 0)} ${units[unit]}`;
}

function rowStatus(row) {
  if (!row.tasks.length) return "";
  const files = row.tasks.filter((task) => task.item.kind !== "folder");
  const done = files.filter((task) => task.state === "done").length;
  const received = files.reduce((sum, task) => sum + task.received, 0);
  const size = received ? `, ${formatBytes(received)}` : "";
  const busy = row.tasks.some((task) => task.state === "running" || task.state === "waiting");
  if (row.link.kind === "folder") {
    if (!files.length) return busy ? "Reading folder…" : row.tasks[0].state === "done" ? "Empty folder" : "Failed";
    return `${done} of ${plural(files.length, "file")}${size}`;
  }
  return { waiting: "Waiting", running: `Downloading${size}`, done: `Done${size}`, failed: "Failed" }[row.tasks[0].state];
}

function rowProblems(row) {
  const failed = row.tasks
    .filter((task) => task.state === "failed")
    .map((task) => (task === row.tasks[0] ? task.error : `${task.item.label}: ${task.error}`));
  const skipped = row.skipped.map((name) => `${name}: skipped, this type can't be downloaded`);
  return [...failed, ...skipped];
}

function render() {
  const running = controller !== null;
  const selected = rows.filter((row) => row.checked).length;
  const failed = failedTasks().length;
  const files = rows.flatMap((row) => row.tasks).filter((task) => task.item.kind !== "folder");
  const done = files.filter((task) => task.state === "done").length;

  $("heading").textContent = rows.length ? `${plural(rows.length, "Drive link")} found` : "No Drive links found";
  $("download").textContent = selected ? `Download ${plural(selected, "link")}` : "Download";
  $("download").disabled = running || !selected;
  $("retry").hidden = running || !failed;
  $("retry").textContent = `Retry ${failed} failed`;
  $("cancel").hidden = !running;
  $("all").disabled = running || !rows.length;
  $("all").checked = rows.length > 0 && selected === rows.length;
  $("all").indeterminate = selected > 0 && selected < rows.length;
  for (const id of ["folder", "format", "account", "update"]) $(id).disabled = running;
  $("summary").textContent = files.length
    ? `${done} of ${plural(files.length, "file")} saved${failed ? `, ${failed} failed` : ""}`
    : "";

  for (const row of rows) {
    const { checkbox, kind, name, status, problems } = row.el;
    checkbox.checked = row.checked;
    checkbox.disabled = running;
    kind.textContent = KIND_NAMES[row.link.kind];
    name.textContent = row.link.label || row.link.id;
    checkbox.setAttribute("aria-label", `Download ${name.textContent}`);
    status.textContent = rowStatus(row);
    const lines = rowProblems(row);
    if (problems.dataset.shown !== lines.join("\n")) {
      problems.dataset.shown = lines.join("\n");
      problems.replaceChildren(
        ...lines.map((line) => Object.assign(document.createElement("li"), { textContent: line })),
      );
    }
  }
}

// ---------- Updates ----------

async function lookForUpdate(force) {
  if (force) $("update-status").textContent = "Checking…";
  try {
    update = await checkForUpdate({ force });
    $("update").hidden = !update;
    if (update) $("update").textContent = `Update to ${update.version}`;
    $("update-status").textContent = force && !update ? "You have the latest version." : "";
  } catch (error) {
    if (force) $("update-status").textContent = `Couldn't check for updates: ${error.message}.`;
  }
}

async function showUpdate() {
  $("update-title").textContent = `Update to ${update.version}`;
  $("update-notes").textContent = update.notes || "No release notes.";
  $("update-folder").hidden = await hasFolder();
  $("update-progress").textContent = "";
  $("update-dialog").showModal();
}

async function startUpdate() {
  $("update-now").disabled = true;
  try {
    await installUpdate(update, (text) => ($("update-progress").textContent = text));
  } catch (error) {
    $("update-progress").textContent =
      error.name === "AbortError" ? "No folder chosen." : `Couldn't update: ${error.message}.`;
    $("update-folder").hidden = await hasFolder();
  }
  $("update-now").disabled = false;
}

// ---------- Page events ----------

$("version").textContent = `Version ${currentVersion}`;
$("releases").href = releasesPage;
$("check").addEventListener("click", () => lookForUpdate(true));
$("update").addEventListener("click", showUpdate);
$("update-now").addEventListener("click", startUpdate);
$("update-close").addEventListener("click", () => $("update-dialog").close());
lookForUpdate(false);

$("download").addEventListener("click", startDownload);
$("retry").addEventListener("click", () => run(failedTasks()));
$("cancel").addEventListener("click", () => {
  controller?.abort();
  for (const id of activeDownloads.keys()) chrome.downloads.cancel(id);
});
$("all").addEventListener("change", (event) => {
  for (const row of rows) row.checked = event.target.checked;
  render();
});
$("paste").addEventListener("paste", (event) => {
  event.preventDefault();
  // The HTML version keeps links hidden behind text, which the plain version loses.
  const html = event.clipboardData.getData("text/html");
  const page = new DOMParser().parseFromString(html, "text/html");
  const anchors = [...page.querySelectorAll("a[href]")].map((a) => ({
    text: a.getAttribute("href"),
    label: a.textContent.trim().replace(/\s+/g, " ").slice(0, 120),
  }));
  const added = addLinks(
    extractLinks([...anchors, { text: html }, { text: event.clipboardData.getData("text/plain") }]),
  );
  $("pasted").textContent = added ? `Added ${plural(added, "link")}.` : "No new Drive links in what you pasted.";
});
addEventListener("beforeunload", (event) => {
  if (controller) event.preventDefault();
});

const params = new URLSearchParams(location.search);
const key = params.get("scan");
const scan = key && (await chrome.storage.session.get(key))[key];
if (scan) {
  $("source").textContent = `On: ${scan.title}`;
  $("notice").textContent = scan.error;
  $("notice").hidden = !scan.error;
  if ($("account").querySelector(`option[value="${scan.account}"]`)) $("account").value = scan.account;
  addLinks(scan.links);
} else if (params.has("updated")) {
  render();
  $("heading").textContent = `Updated to ${currentVersion}`;
  $("source").textContent = "Open a page with Drive links and click the Drive Grabber button.";
} else {
  $("notice").textContent = "This scan has expired. Go back to the page and click the Drive Grabber button again.";
  $("notice").hidden = false;
  render();
}
