param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("status", "list", "print", "worker")]
    [string]$Action,

    [string]$PrinterName = "",
    [string]$PayloadFile = "",
    [string]$DocName = "LocalCafe Print Agent Job"
)

$ErrorActionPreference = "Stop"

function Resolve-TargetPrinter([string]$RequestedName) {
    $printers = @(Get-CimInstance -ClassName Win32_Printer -ErrorAction SilentlyContinue)
    if ($printers.Count -eq 0) {
        return $null
    }

    if (-not [string]::IsNullOrWhiteSpace($RequestedName) -and $RequestedName -ne "auto") {
        $exact = $printers | Where-Object { $_.Name -ieq $RequestedName } | Select-Object -First 1
        if ($exact) { return $exact }
        $partial = $printers | Where-Object { $_.Name -ilike "*$RequestedName*" } | Select-Object -First 1
        if ($partial) { return $partial }
        return $null
    }

    # Prefer USB / Thermal / POS / 80mm printers, then default printer
    $thermal = $printers | Where-Object {
        $_.PortName -match '^(USB|TMUSB|ESDPRT)' -or
        $_.Name -match '(?i)(80mm|thermal|pos|receipt|epson|tvs|rugtek|xprinter|star|bixolon)'
    } | Select-Object -First 1
    if ($thermal) { return $thermal }

    $default = $printers | Where-Object { $_.Default -eq $true } | Select-Object -First 1
    if ($default) { return $default }
    return $printers[0]
}

function Test-PrinterOnline($Printer, [bool]$CheckUsbPnp = $true) {
    if ($null -eq $Printer) {
        return @{ online = $false; usbConnected = $false; reason = "Printer not found in Windows Printers & Scanners" }
    }

    $isUsb = ($Printer.PortName -match '^USB')
    if ($Printer.WorkOffline -eq $true) {
        return @{ online = $false; usbConnected = (-not $isUsb); reason = "Printer is set to Work Offline in Windows" }
    }

    # Win32_Printer PrinterStatus: 3=Idle, 4=Printing, 5=Warmup, 7=Offline
    if ($Printer.PrinterStatus -eq 7) {
        return @{ online = $false; usbConnected = (-not $isUsb); reason = "Windows Spooler reports printer offline" }
    }

    if ($isUsb -and $CheckUsbPnp) {
        $usbPrintDevices = @(Get-CimInstance -ClassName Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object {
            ($_.PNPDeviceID -match '^USBPRINT\\') -or ($_.Service -eq 'usbprint')
        })
        $hasOkUsb = ($usbPrintDevices | Where-Object { $_.Status -eq 'OK' } | Measure-Object).Count -gt 0
        if (-not $hasOkUsb) {
            return @{ online = $false; usbConnected = $false; reason = "USB printer cable disconnected or USBPRINT device not ready" }
        }
    }

    return @{ online = $true; usbConnected = $true; reason = "Ready" }
}

function Ensure-RawPrinterHelper {
    if (-not ("RawPrinterHelper" -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOW {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern int StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOW di);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

    public static void SendBytes(string printerName, byte[] data, string docName) {
        IntPtr hPrinter = IntPtr.Zero;
        if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "OpenPrinter failed");
        }
        try {
            var di = new DOCINFOW { pDocName = docName, pDataType = "RAW" };
            int jobId = StartDocPrinter(hPrinter, 1, di);
            if (jobId <= 0) {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "StartDocPrinter failed");
            }
            try {
                if (!StartPagePrinter(hPrinter)) {
                    throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "StartPagePrinter failed");
                }
                try {
                    IntPtr unmanaged = Marshal.AllocCoTaskMem(data.Length);
                    try {
                        Marshal.Copy(data, 0, unmanaged, data.Length);
                        int written = 0;
                        if (!WritePrinter(hPrinter, unmanaged, data.Length, out written) || written != data.Length) {
                            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "WritePrinter failed");
                        }
                    } finally {
                        Marshal.FreeCoTaskMem(unmanaged);
                    }
                } finally {
                    EndPagePrinter(hPrinter);
                }
            } finally {
                EndDocPrinter(hPrinter);
            }
        } finally {
            ClosePrinter(hPrinter);
        }
    }
}
"@
    }
}

function Invoke-WinspoolAction([string]$Act, [string]$ReqPrinter, [string]$ReqPayloadFile, [string]$ReqDocName) {
    if ($Act -eq "list") {
        $all = @(Get-CimInstance -ClassName Win32_Printer -ErrorAction SilentlyContinue | ForEach-Object {
            $check = Test-PrinterOnline $_ $true
            @{
                name = $_.Name
                portName = $_.PortName
                driverName = $_.DriverName
                isDefault = [bool]$_.Default
                workOffline = [bool]$_.WorkOffline
                printerStatus = [int]$_.PrinterStatus
                usbConnected = [bool]$check.usbConnected
                online = [bool]$check.online
                reason = $check.reason
            }
        })
        return @{ printers = $all }
    }

    $target = Resolve-TargetPrinter $ReqPrinter

    if ($Act -eq "status") {
        $statusCheck = Test-PrinterOnline $target $true
        return @{
            online = [bool]$statusCheck.online
            reason = $statusCheck.reason
            printerName = if ($target) { $target.Name } else { $ReqPrinter }
            portName = if ($target) { $target.PortName } else { $null }
            driverName = if ($target) { $target.DriverName } else { $null }
        }
    }

    if ($Act -eq "print") {
        if ($null -eq $target) {
            return @{ ok = $false; error = "Configured printer '$ReqPrinter' was not found." }
        }
        $statusCheck = Test-PrinterOnline $target $false
        if (-not $statusCheck.online) {
            return @{ ok = $false; error = "Printer '$($target.Name)' is offline: $($statusCheck.reason)" }
        }
        if ([string]::IsNullOrWhiteSpace($ReqPayloadFile) -or -not (Test-Path -LiteralPath $ReqPayloadFile)) {
            return @{ ok = $false; error = "Payload file missing: $ReqPayloadFile" }
        }

        $bytes = [System.IO.File]::ReadAllBytes($ReqPayloadFile)
        if ($bytes.Length -eq 0) {
            return @{ ok = $false; error = "Payload file is empty." }
        }

        Ensure-RawPrinterHelper
        [RawPrinterHelper]::SendBytes($target.Name, $bytes, $ReqDocName)
        return @{
            ok = $true
            printerName = $target.Name
            bytesWritten = $bytes.Length
        }
    }

    return @{ ok = $false; error = "Unknown action: $Act" }
}

if ($Action -eq "worker") {
    Ensure-RawPrinterHelper
    [Console]::Out.WriteLine('{"ready":true}')
    [Console]::Out.Flush()

    while ($null -ne ($line = [Console]::In.ReadLine())) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        $reqId = $null
        try {
            $req = $line | ConvertFrom-Json
            $reqId = $req.id
            $reqPrinter = if ($req.printerName) { [string]$req.printerName } else { "" }
            $reqPayload = if ($req.payloadFile) { [string]$req.payloadFile } else { "" }
            $reqDoc = if ($req.docName) { [string]$req.docName } else { $DocName }
            $res = Invoke-WinspoolAction ([string]$req.action) $reqPrinter $reqPayload $reqDoc
            $out = @{ id = $reqId; result = $res } | ConvertTo-Json -Depth 5 -Compress
            [Console]::Out.WriteLine($out)
            [Console]::Out.Flush()
        } catch {
            $errOut = @{ id = $reqId; error = $_.Exception.Message } | ConvertTo-Json -Depth 3 -Compress
            [Console]::Out.WriteLine($errOut)
            [Console]::Out.Flush()
        }
    }
    exit 0
}

$singleResult = Invoke-WinspoolAction $Action $PrinterName $PayloadFile $DocName
$singleResult | ConvertTo-Json -Depth 5 -Compress
exit 0
