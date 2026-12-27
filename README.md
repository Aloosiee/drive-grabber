# Drive Grabber

A Chrome and Edge extension that finds every Google Drive link on the page you're looking at and downloads the files and folders. It works on ordinary websites and on emails you open in your browser.

No API key or setup is needed. It uses the Google account you're already signed in to.

## Install

1. Download the zip from the [latest release](https://github.com/Aloosiee/drive-grabber/releases/latest) and extract it somewhere permanent. The browser runs the extension from that folder, so don't move or delete it.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Pin Drive Grabber from the puzzle-piece menu.

## Use

1. Open the page or email with the Drive links. In an inbox, open the message itself. If the page loads more as you scroll, scroll to the end first.
2. Click the Drive Grabber button. A tab opens listing every link it found.
3. Untick anything you don't want, then click **Download**. Keep that tab open until it finishes.

Files are saved in `Downloads/Drive Grabber`. Drive folders keep their structure. Google Docs, Sheets and Slides are saved as Word, Excel and PowerPoint files, or as PDF if you prefer.

If the browser asks where to save every file, turn off "Ask where to save each file before downloading" in its download settings.

## File names

Files and folders keep their Drive names. The exceptions are things a computer or the browser refuses:

- `: ? * " < > | / \ % ~` become full-width lookalikes, so `Week 1: Intro?` is saved as `Week 1： Intro？`.
- Invisible characters are removed, and a dot at the start or end of a name also becomes a lookalike.
- Names Windows reserves, such as `CON`, get `_` in front, and types the browser blocks, such as `.lnk`, get `.download` at the end.
- Names over 240 characters are shortened. The browser may shorten more if the full folder path is very long.
- If a file with the same name is already there, the new one gets a number, such as `notes (1).pdf`.

Google Docs, Sheets and Slides also get the extension of the format they're saved in.

## Updates

Drive Grabber compares its version with this repository's latest release when its tab opens, at most every six hours. If there's a newer one, a green **Update to x.y.z** button appears. **Check for updates** checks right away.

The first time you update, the browser asks for the folder Drive Grabber is installed in, because extensions can't change their own files without permission. Each file is checked before anything is replaced, then the extension restarts itself.

Version 1.0.0 has no update button, so replace its files by hand once.

## If links are missing

Copy the content that contains the links and paste it into the box at the bottom of the Drive Grabber tab. You'll need this for:

- Google Docs and Sheets, which draw their content in a way extensions can't read.
- Pages and some webmail that show content in a frame from another site.
- Desktop apps such as Word or Outlook.

Shortened links (such as bit.ly) aren't recognised, nor are email security links that hide the original address.

## What it can't download

- Files your Google account can't open, or whose owner turned off downloads.
- Files that have hit Google's daily download limit. Retry them later.
- Google Forms, Sites and Maps.

If you use several Google accounts, choose the one with access under **Google account**. On Gmail and Drive pages it's chosen for you.

## Privacy

- It reads a page only when you click its button, and keeps only the Drive links and the page title. Both are cleared when you close the browser.
- It contacts only Google, for your files, and GitHub, to check for updates. There is no tracking, and nothing is sent to the author.
- It never sees your Google password.

## Safety

Google normally warns when a file is too large for it to virus-scan. Drive Grabber skips that warning, so only download from people you trust.

## Development

There is no build step. Edit the files, then click reload on the extensions page.

| File | Purpose |
| --- | --- |
| `background.js` | Scans the page when the button is clicked |
| `links.js` | Recognises Drive links |
| `drive.js` | Lists folders and prepares downloads |
| `paths.js` | Adjusts names a computer would refuse |
| `updates.js` | Checks for new releases and installs them |
| `app.html`, `app.css`, `app.js` | The results tab and download queue |

To publish a release, raise `version` in `manifest.json`, commit, and push an annotated tag such as `v1.1.0`. The tag's message, after its first line, becomes the release notes.

It relies on Drive web pages that Google may change without notice. If folders stop working, start with `listFolder` in `drive.js`.

This project is not affiliated with Google. Released under the [MIT License](LICENSE).
