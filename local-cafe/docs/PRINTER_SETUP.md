# Kusum Kunja Café — Windows 80mm USB Thermal Printer Setup & Architecture Guide

## 1. Architecture Overview

Because the Café application runs inside Linux Docker containers (via Docker Desktop on Windows 10/11), containers cannot directly claim a Windows USB printer driver. Instead:

```
[Admin Browser] ──▶ [Nginx + Express Backend (Docker)]
                              │  POST /print (Bearer Token)
                              ▼  http://host.docker.internal:9105
               [Windows USB Printing Service (Host Node.js)]
                              │  winspool.drv RAW ESC/POS
                              ▼
               [80mm USB Thermal Printer (Auto-Cut)]
```

### Key Guarantees
- **KOT Tracking (`kot_records` + `kot_order_items`)**: Every `order_items` row has a `PRIMARY KEY` constraint in `kot_order_items`, guaranteeing an item can only enter one original KOT. Newly added items (new orders or appended items) are automatically picked up by the next `Print KOT`.
- **Duplicate Invoice & Double-Click Protection (`invoice_records`)**: Session rows are locked `FOR UPDATE` during generation, and `idx_invoice_active_per_session` + `(session_id, bill_signature)` constraints prevent duplicate invoices.
- **Business Rules**: Printing KOTs never marks orders paid; generating bills never closes a table session or marks it paid; reprints always stamp `DUPLICATE / REPRINT` and never create new financial records.
- **Persistent Queue**: Print jobs are stored in PostgreSQL (`print_jobs` including the raw ESC/POS payload) **and** persisted to disk in `printer-service/data/queue.json` so jobs survive printer disconnections, service restarts, and Docker restarts.

---

## 2. Windows 10/11 Printer Configuration

### Step 1: Install the USB Thermal Printer Driver
1. Connect the 80mm USB thermal printer (Epson TM-T82/T88, TVS RP3200, Rugtek, Xprinter, Posiflex, etc.) to the Windows PC.
2. Install the manufacturer's Windows driver (or Windows **Generic / Text Only** printer driver mapped to the `USB00x` Virtual Printer Port).
3. Open **Windows Settings → Bluetooth & devices → Printers & scanners**, select the printer, and click **Print test page** to confirm Windows can print to it.
4. Note the exact printer name (or leave `PRINTER_NAME=auto` in `printer-service/.env` to auto-detect USB thermal printers).

### Step 2: Configure Shared Auth Token
In `local-cafe/.env`:
```env
PRINTER_SERVICE_URL=http://host.docker.internal:9105
PRINTER_SERVICE_TOKEN=<random-hex-token>
```
(When running `setup-local-cafe-windows.ps1` on a fresh machine, `PRINTER_SERVICE_TOKEN` is generated automatically.)

In `local-cafe/printer-service/.env` (created automatically from `.env.example` when you run `start-printer-service.bat` or `install-printer-service.ps1`):
```env
PRINTER_SERVICE_PORT=9105
PRINTER_SERVICE_HOST=0.0.0.0
PRINTER_SERVICE_TOKEN=<same-random-hex-token-as-local-cafe/.env>
PRINTER_DRIVER=windows
PRINTER_NAME=auto
```

### Step 3: Start the Windows Printing Service
- **Interactive / Test mode**: Double-click `local-cafe\printer-service\start-printer-service.bat`.
- **Background Auto-Start on Windows Login (Recommended)**:
  Open PowerShell in `local-cafe\printer-service` and run:
  ```powershell
  .\install-printer-service.ps1
  ```
  This registers a Windows Scheduled Task (`KusumKunjaPrinterService`) that starts on login and auto-restarts on failure.

### Step 4: Start / Rebuild Docker Containers
From `local-cafe/`:
```powershell
docker compose up --build -d
```
(Do **not** pass `-v` to `docker compose down` — `cafe_pgdata` and `cafe_media_data` volumes preserve all existing data.)

---

## 3. Verifying the Integration

1. Open **Admin Dashboard → Orders** (`/admin` → Orders tab).
2. Confirm the header badge shows **Printer Online** (green).
3. Place a customer order on a table -> click **Print KOT** on the active table session card:
   - Verify the 80mm slip prints `Kusum Kunja Cafe`, `KITCHEN ORDER TICKET`, KOT number, Table number, Order number, date/time, items, quantities, variations/notes, and **no prices**, followed by an auto-cut.
4. Add another item to the same table session -> click **Print KOT** again:
   - Verify only the newly added item appears on the second KOT.
5. Click **Generate Bill**:
   - Verify `CUSTOMER BILL` prints with cafe name/address, Bill number, Table number, Session ID, item rates & totals, subtotal, discounts, taxes, grand total, and `UNPAID` status.
   - Verify the table session stays **active** and **unpaid**.
6. Click **Prints** (or **Print History**) on the session -> click **Reprint KOT** and **Reprint Bill**:
   - Verify `DUPLICATE / REPRINT` is printed and no duplicate invoice is created.
7. Disconnect the USB printer cable:
   - Status pill switches to **Printer Offline**.
   - Attempting a print persists the job as **FAILED** in `print_jobs` and `printer-service/data/queue.json`.
   - Reconnect the USB cable and click **Retry Print** in **Print History** -> job prints and updates to **PRINTED**.

---

## 4. Automated Test Suite

Run the integration test suite (verifies 80mm ESC/POS formatting, auth, duplicate-print protection, disconnect retry persistence, restart recovery, and live DB transactions when PostgreSQL is reachable):

```bash
cd local-cafe/backend
npx tsx src/tests/printingIntegration.test.ts
```
