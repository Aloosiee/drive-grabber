// Clicking the toolbar button scans the current tab, then opens the results page.
import { extractLinks } from "./links.js";

// Runs inside the web page, so it must not use anything defined outside itself.
function collectCandidates() {
  const found = [];
  const add = (text, label = "") => {
    if (text && text.includes("google.com")) found.push({ text, label });
  };

  const walk = (root) => {
    for (const el of root.querySelectorAll("*")) {
      for (const attr of el.attributes) {
        if (!attr.value.includes("google.com")) continue;
        const label = el.tagName === "A" ? el.textContent.trim().replace(/\s+/g, " ").slice(0, 120) : "";
        add(attr.value, label);
      }
      if (el.shadowRoot) walk(el.shadowRoot);
      // Webmail often shows a message in a frame. This is null for other sites' frames.
      if (el.contentDocument) {
        walk(el.contentDocument);
        add(el.contentDocument.body?.innerText);
      }
    }
  };

  add(location.href, document.title);
  walk(document);
  add(document.body?.innerText); // links written as plain text
  return found;
}

// Gmail and Drive put the account in the address: mail.google.com/mail/u/1/ is the 2nd one.
function accountFromPage(url = "") {
  return url.match(/^https:\/\/[\w.-]+\.google\.com\/.*?\/u\/(\d+)(?:\/|$)/)?.[1] || "";
}

chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
  // Updating closes the extension's tabs, so open one again to say it worked.
  if (reason === "update" && previousVersion !== chrome.runtime.getManifest().version) {
    chrome.tabs.create({ url: "app.html?updated" });
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  const scan = { title: tab.title || "", account: accountFromPage(tab.url), links: [], error: "" };
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: collectCandidates,
    });
    // Keep only the links: the page may be a private email.
    scan.links = extractLinks(frames.flatMap((frame) => frame.result || []));
  } catch {
    scan.error = "The browser doesn't let extensions read this page. Copy its contents and paste them below instead.";
  }

  const key = `scan-${crypto.randomUUID()}`;
  await chrome.storage.session.set({ [key]: scan });
  await chrome.tabs.create({ url: `app.html?scan=${key}`, index: tab.index + 1 });
});
