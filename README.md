# AnGH

A local-first client workspace for mutual-fund distribution, stock broking, and insurance, owned by Ishvanta Digi Services. Track client service lines, indicative portfolio values, onboarding, renewals, prospect calls, and follow-ups; records stay on this computer.

The advisor selector scopes dashboards, client lists, pipeline, activities, cold-call queue, and CSV exports by the existing relationship-owner field. **Master · All advisors** shows the full local client book. This is a local convenience view, not authenticated access control; anyone who can open the local workbook or app can access its records. Do not use it as a secure multi-user system without a server-backed authentication and authorization layer.

The cold-call queue only organizes eligible prospects and never places calls. It excludes records marked **Do not call** and records future callbacks for their due date. The tool does not verify consent, screen against external preference registries, or guarantee compliance; advisors must follow applicable Indian telemarketing, privacy, and financial-services requirements.

## Run on Windows

Install Node.js 20 or newer, open this folder in a terminal, then run:

```powershell
npm install
npm start
```

Build the Windows installer:

```powershell
npm run build:win
```

The installer is written to `release/AnGH Setup 1.0.0.exe`. It installs per-user under `%LOCALAPPDATA%\Programs\AnGH` and creates Start Menu and desktop shortcuts. App records remain at `%LOCALAPPDATA%\Goodwork CRM\CRM Data\AnGH CRM.xlsx` so existing workbooks continue to load and uninstalling the app will not remove your records. The workbook has `Contacts` and `Activity` sheets and can be opened in Excel.

To build a portable executable instead, run `npm run build:win:portable`; it stores the workbook in a `CRM Data` folder beside the `.exe`. Keep that folder with the executable. A portable executable moved to a read-only folder may not be able to save records.

## Build for Linux

Run `npm install`, then `npm run build:linux`. This creates an AppImage and a `.tar.gz` bundle in `release/`. Make the AppImage executable and launch it directly, or extract the archive and run its `angh` executable. Linux records remain under the existing app-data folder (`~/.config/goodwork-crm/CRM Data/Goodwork CRM.xlsx`).

## Data and backup

Desktop client and activity changes are saved automatically to `Goodwork CRM.xlsx` whenever you save a record; no export is needed for routine saving. **Custom export (Excel + CSV)** lets you choose client columns and filter by advisor or relationship stage, then saves both files to a folder you select. **Export clients (CSV)** remains a quick CSV export of the selected advisor view. Autosave keeps the current workbook up to date, but it is not a separate backup: periodically copy the workbook for recovery or when moving to another computer. The browser preview stores its data in that browser's local storage; custom Excel and CSV export is available in the desktop app. Existing desktop `records.json` files are imported into the workbook automatically on first launch after this update.