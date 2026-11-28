# Local Cafe — Windows Background Print Agent

Outbound HTTPS background printing agent for connecting a cafe Windows PC and USB 80mm thermal receipt printer (`winspool.drv` raw ESC/POS) to the cloud-hosted Local Cafe Docker backend behind Cloudflare Tunnel.

## Architecture

- **Zero Inbound Ports on Cafe Windows PC**: The agent initiates outbound HTTPS requests to `/api/print-agent/*` (`register`, `heartbeat`, `jobs/claim`, `jobs/:id/status`) authenticated with per-agent `agentId` + `Authorization: Bearer <agentToken>`.
- **Direct USB Spooling (`winspool.ps1`)**: Uses the installed Windows thermal printer driver + `winspool.drv` (`RAW` datatype P/Invoke) rather than `libusb`/`Zadig` native C++ addons, preserving standard Windows driver compatibility without Visual Studio Build Tools.
- **Crash & Duplicate Protection**:
  - Backend claims jobs atomically (`FOR UPDATE SKIP LOCKED`) into `PROCESSING`.
  - Agent maintains an idempotency cache (`logs/printed-idempotency.json`) and in-flight spool journal (`logs/in-flight-journal.json`).
  - If the agent crashes or loses power *after* spooling bytes to the USB printer before backend confirmation, startup recovery marks the job `UNCERTAIN` so staff check the physical paper receipt instead of silently printing duplicates.

### Why Scheduled Task (Interactive Session) instead of Windows Service (Session 0)

Windows Services run in **Session 0 isolation**. Many USB thermal vendor spooler drivers and USBPRINT helpers reject `OpenPrinter` / `StartDocPrinter` calls or lose PnP visibility inside Session 0. Running as an **Interactive Windows Scheduled Task** via `scripts/install-service.ps1` (launched silently with `wscript.exe` without opening any visible terminal) gives:
- Full USB thermal printer access inside the active cafe Windows session
- Hidden background execution (zero console window)
- Automatic startup on logon/boot (enable Windows auto-logon for unattended boot)
- Automatic restart within 1 minute on crash (`RestartCount = 999`)

---

## Windows Installation Guide

### 1. Prerequisites on Cafe Windows PC
1. Install **Node.js LTS (>= 20)** from https://nodejs.org (keep "Add to PATH" checked).
2. Install your **80mm USB Thermal Printer's Windows Driver** (Epson TM-T82/T88, Rugtek, TVS, Posiflex, Xprinter, etc.).
3. Verify the printer appears in **Windows Settings -> Bluetooth & devices -> Printers & scanners** and print a Windows test page.
4. Set an explicit paper size (80mm x 297mm / continuous) in Windows Printing Preferences if your driver provides it.

### 2. Generate Agent Credentials in Admin Dashboard
1. Open your Admin Dashboard (`https://menu.theaveniq.site/admin` or your configured domain) -> **Printer Management**.
2. Enter a label (e.g. `Counter POS PC`) and click **Generate Agent Credentials**.
3. Copy the generated `config.json` block (the `agentToken` is shown **once** and stored hashed in PostgreSQL).

### 3. Install & Configure the Agent
Copy the `windows-print-agent` folder to the Windows PC (for example `C:\LocalCafePrintAgent`), then open **PowerShell** inside that folder:

```powershell
cd C:\LocalCafePrintAgent
npm install
npm run build
Copy-Item config\config.example.json config\config.json
notepad config\config.json
```

Paste the JSON generated in Admin -> Printer Management into `config\config.json`. Keep `config\config.json` private (do not commit real tokens).

### 4. Test Detection, Diagnostics & Self-Test Print
```powershell
# Detect available Windows & USB printers
npm run list-printers

# Verify config, USB printer readiness, and HTTPS backend auth
npm run diagnose

# Print an 80mm boundary & column calibration sheet (40 / 42 / 48 col ruler + Left/Center/Right checks)
npm run calibrate

# Print an 80mm diagnostic receipt directly
npm run test-print
```

### 5. Install Background Auto-Start Task (No Visible Terminal)
Run PowerShell **as Administrator** in `C:\LocalCafePrintAgent`:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-service.ps1
```

To configure unattended boot on Windows without typing a password on power loss:
- Press `Win + R` -> run `netplwiz` -> uncheck *"Users must enter a user name and password to use this computer"* -> enter the cafe Windows account password once.

### 6. Restart or Uninstall
```powershell
# Restart background agent cleanly
powershell -ExecutionPolicy Bypass -File .\scripts\restart-agent.ps1

# Stop and remove scheduled task
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-service.ps1
```

---

## Configuration Options (`config/config.json`)

| Key | Description | Default |
|---|---|---|
| `backendUrl` | HTTPS origin of your cafe backend | `https://YOUR_BACKEND_DOMAIN` |
| `agentId` | Agent ID generated in Admin Dashboard | `""` |
| `agentToken` | Secret Bearer token generated in Admin Dashboard | `""` |
| `printerName` | Exact Windows printer name (or `""` to use Dashboard setting / auto-detect USB thermal) | `""` |
| `paperWidth` | `80` (80mm) or `58` (58mm) | `80` |
| `printableWidthMm` | Actual thermal print-head usable width in mm (`72` typical on 80mm paper) | `72` |
| `columns` | Usable characters per line (`32`, `40`, `42` safe 80mm, `48` Epson wide, `56` Font B) | `42` |
| `font` | Hardware ESC/POS font (`A` = 12x24, `B` = 9x17) sent via `ESC M` | `"A"` |
| `leftMarginDots` | Hardware left margin in dots (`GS L nL nH`); `0` starts flush at left printable edge | `0` |
| `printableWidthDots` | Hardware print-area width in dots (`GS W nL nH`); `0` = auto `columns * charDots` | `0` |
| `marginLeft` | Software leading spaces per line (`0`–`8`) | `0` |
| `characterEncoding` | `cp437`, `ascii`, or `utf8` (`Rs.` normalized automatically for thermal CP437/ASCII) | `"cp437"` |
| `cutEnabled` | Send partial cutter command after 4 trailing feed lines | `true` |
| `pollingIntervalMs` | Poll cadence while connected | `3000` |
| `heartbeatIntervalMs` | Heartbeat + printer telemetry cadence | `15000` |
| `maxRetries` | Automatic retries before marking `FAILED` | `5` |
| `logLevel` | `debug`, `info`, `warn`, or `error` | `"info"` |

---

## Troubleshooting

- **Agent Offline in Admin Dashboard**: Run `npm run diagnose`. Verify `backendUrl` starts with `https://`, `agentToken` matches Admin, and Windows PC has internet access.
- **401 Authentication Rejected**: Token may have been revoked or mis-pasted. Generate a fresh credential in Admin -> Printer Management and update `config\config.json`.
- **Printer Shows Offline / USB Disconnected**: Check USB cable seating, printer power/paper cover latch, and confirm **Use Printer Offline** is unchecked in Windows print queue.
- **UNCERTAIN Job Alert in Admin**: A job spooled during a crash or tunnel drop. Check the paper tray on the cafe counter, then click either **Confirm Printed** or **Manual Reprint** in Printer Management.
- **Garbled Currency Characters**: Keep `characterEncoding: "cp437"` (formats Indian Rupees cleanly as `Rs.120.00`).
- **Logs Location**: Daily redacted JSONL logs live in `logs\agent-YYYY-MM-DD.log`.
