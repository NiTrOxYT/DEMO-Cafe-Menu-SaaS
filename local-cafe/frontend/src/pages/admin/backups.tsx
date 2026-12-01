import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  CheckCircle2,
  Cloud,
  Database,
  Download,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  Upload,
} from "lucide-react";
import {
  BackupSummaryStats,
  ServerBackupFile,
  createServerBackup,
  deleteServerBackup,
  downloadServerBackupUrl,
  exportBackupBlob,
  getBackupSummary,
  restoreFromFile,
  restoreFromServerBackup,
} from "@/lib/api";
import {
  BackupClientConfig,
  CloudBackupFile,
  ExternalBackupEntry,
  FolderDestKey,
  checkDirectoryPermission,
  downloadGoogleDriveBackup,
  downloadOneDriveBackup,
  getDirectoryHandle,
  isDirectoryPickerSupported,
  listBackupFilesInDirectory,
  listGoogleDriveBackups,
  listOneDriveBackups,
  loadBackupConfig,
  pickDirectoryHandle,
  readFileFromDirectory,
  removeDirectoryHandle,
  requestGoogleDriveToken,
  requestOneDriveToken,
  saveBackupConfig,
  saveDirectoryHandle,
  uploadToGoogleDrive,
  uploadToOneDrive,
  writeBlobToDirectory,
} from "@/lib/backupStorage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function formatDateTime(iso?: string): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleString([], {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

type PendingRestore =
  | { kind: "server"; filename: string; label: string }
  | { kind: "upload"; file: File; label: string }
  | { kind: "folder"; key: FolderDestKey; filename: string; label: string }
  | { kind: "cloud"; provider: "google" | "onedrive"; fileId: string; filename: string; label: string };

const FOLDER_CARDS: {
  key: FolderDestKey;
  title: string;
  subtitle: string;
  helperTip: string;
  startIn: "documents" | "desktop" | "downloads";
  badge: string;
}[] = [
  {
    key: "windows_folder",
    title: "Windows Folder (Outside VM)",
    subtitle: "Save directly to C:\\, D:\\, or USB drive on your Windows host outside the VM.",
    helperTip: "Example: D:\\KusumKunja-Backups or Desktop\\CafeBackups",
    startIn: "desktop",
    badge: "Local Host",
  },
  {
    key: "onedrive_folder",
    title: "Microsoft OneDrive",
    subtitle: "Sync to OneDrive via your Windows OneDrive folder or direct Cloud API.",
    helperTip: "Folder mode: pick OneDrive\\CafeBackups (zero config, auto-syncs to cloud).",
    startIn: "documents",
    badge: "OneDrive",
  },
  {
    key: "google_drive_folder",
    title: "Google Drive",
    subtitle: "Sync via Google Drive for Desktop folder or direct Google Drive API.",
    helperTip: "Folder mode: pick G:\\My Drive\\CafeBackups (zero config, auto-syncs).",
    startIn: "documents",
    badge: "Google Drive",
  },
];

export default function BackupsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [summary, setSummary] = useState<BackupSummaryStats | null>(null);
  const [serverBackups, setServerBackups] = useState<ServerBackupFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [config, setConfig] = useState<BackupClientConfig>(() => loadBackupConfig());
  const [handles, setHandles] = useState<Partial<Record<FolderDestKey, FileSystemDirectoryHandle>>>({});
  const [handlePerms, setHandlePerms] = useState<Partial<Record<FolderDestKey, boolean>>>({});
  const [folderFiles, setFolderFiles] = useState<Partial<Record<FolderDestKey, ExternalBackupEntry[]>>>({});

  // Cloud API ephemeral tokens (kept in memory; user can click Connect again if expired)
  const [googleToken, setGoogleToken] = useState<{ accessToken: string; expiresAt: number } | null>(null);
  const [googleFiles, setGoogleFiles] = useState<CloudBackupFile[]>([]);
  const [oneDriveToken, setOneDriveToken] = useState<{ accessToken: string; expiresAt: number } | null>(null);
  const [oneDriveFiles, setOneDriveFiles] = useState<CloudBackupFile[]>([]);
  const [showCloudSetup, setShowCloudSetup] = useState<{ google: boolean; onedrive: boolean }>({
    google: false,
    onedrive: false,
  });

  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);

  const pickerSupported = isDirectoryPickerSupported();

  const updateConfig = useCallback((updater: (prev: BackupClientConfig) => BackupClientConfig) => {
    setConfig((prev) => {
      const next = updater(prev);
      saveBackupConfig(next);
      return next;
    });
  }, []);

  const refreshSummary = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getBackupSummary();
      setSummary(data.summary);
      setServerBackups(data.serverBackups);
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Could not load backups",
        description: err.message,
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const loadFolderListing = useCallback(
    async (key: FolderDestKey, handle: FileSystemDirectoryHandle, promptIfNeeded: boolean) => {
      const granted = await checkDirectoryPermission(handle, promptIfNeeded);
      setHandlePerms((prev) => ({ ...prev, [key]: granted }));
      if (!granted) return false;
      const files = await listBackupFilesInDirectory(handle);
      setFolderFiles((prev) => ({ ...prev, [key]: files }));
      return true;
    },
    [],
  );

  // Load persisted directory handles from IndexedDB on mount
  useEffect(() => {
    void refreshSummary();
    (async () => {
      const keys: FolderDestKey[] = ["windows_folder", "onedrive_folder", "google_drive_folder"];
      const loaded: Partial<Record<FolderDestKey, FileSystemDirectoryHandle>> = {};
      for (const k of keys) {
        const h = await getDirectoryHandle(k);
        if (h) {
          loaded[k] = h;
          await loadFolderListing(k, h, false);
        }
      }
      setHandles(loaded);
    })();
  }, [refreshSummary, loadFolderListing]);

  const handleChooseFolder = async (key: FolderDestKey, startIn: "documents" | "desktop" | "downloads") => {
    try {
      const handle = await pickDirectoryHandle(startIn);
      await saveDirectoryHandle(key, handle);
      setHandles((prev) => ({ ...prev, [key]: handle }));
      updateConfig((prev) => ({
        ...prev,
        folders: {
          ...prev.folders,
          [key]: { ...prev.folders[key], folderName: handle.name },
        },
      }));
      await loadFolderListing(key, handle, true);
      toast({
        title: "Backup folder linked",
        description: `Folder "${handle.name}" is ready to receive backups.`,
      });
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      toast({
        variant: "destructive",
        title: "Folder selection failed",
        description: err.message,
      });
    }
  };

  const handleDisconnectFolder = async (key: FolderDestKey) => {
    await removeDirectoryHandle(key);
    setHandles((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setHandlePerms((prev) => ({ ...prev, [key]: false }));
    setFolderFiles((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    updateConfig((prev) => {
      const folders = { ...prev.folders };
      delete folders[key];
      return { ...prev, folders };
    });
  };

  const saveToFolder = useCallback(
    async (key: FolderDestKey, existingArchive?: { filename: string; blob: Blob }) => {
      const handle = handles[key];
      if (!handle) {
        toast({
          variant: "destructive",
          title: "No folder selected",
          description: "Choose a folder first.",
        });
        return;
      }

      setBusyAction(`save-${key}`);
      try {
        const granted = await checkDirectoryPermission(handle, true);
        setHandlePerms((prev) => ({ ...prev, [key]: granted }));
        if (!granted) {
          throw new Error("Permission to write into this folder was denied by the browser.");
        }

        const archive = existingArchive || (await exportBackupBlob());
        await writeBlobToDirectory(handle, archive.filename, archive.blob);

        const nowIso = new Date().toISOString();
        updateConfig((prev) => ({
          ...prev,
          folders: {
            ...prev.folders,
            [key]: {
              folderName: handle.name,
              lastSavedAt: nowIso,
              lastFilename: archive.filename,
            },
          },
        }));

        await loadFolderListing(key, handle, false);
        if (!existingArchive) {
          toast({
            title: "Backup saved outside VM",
            description: `Saved ${archive.filename} (${formatBytes(archive.blob.size)}) to "${handle.name}".`,
          });
        }
      } catch (err: any) {
        toast({
          variant: "destructive",
          title: "Save to folder failed",
          description: err.message,
        });
      } finally {
        setBusyAction(null);
      }
    },
    [handles, loadFolderListing, toast, updateConfig],
  );

  const handleDownloadDirect = async () => {
    setBusyAction("download-direct");
    try {
      const { filename, blob } = await exportBackupBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({
        title: "Backup downloaded",
        description: `${filename} (${formatBytes(blob.size)})`,
      });
    } catch (err: any) {
      toast({ variant: "destructive", title: "Download failed", description: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateServerSnapshot = async () => {
    setBusyAction("server-create");
    try {
      const res = await createServerBackup();
      toast({
        title: "Server snapshot created",
        description: `${res.filename} (${formatBytes(res.sizeBytes)}, ${res.totalRows} rows)`,
      });
      await refreshSummary();
    } catch (err: any) {
      toast({ variant: "destructive", title: "Snapshot failed", description: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteServerSnapshot = async (filename: string) => {
    setBusyAction(`server-del-${filename}`);
    try {
      await deleteServerBackup(filename);
      toast({ title: "Snapshot deleted", description: filename });
      await refreshSummary();
    } catch (err: any) {
      toast({ variant: "destructive", title: "Delete failed", description: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  // Direct Cloud API Handlers
  const handleConnectGoogleCloud = async () => {
    setBusyAction("google-auth");
    try {
      const token = await requestGoogleDriveToken(config.googleClientId || "");
      setGoogleToken(token);
      const files = await listGoogleDriveBackups(token.accessToken);
      setGoogleFiles(files);
      toast({
        title: "Google Drive connected",
        description: `Found ${files.length} backup(s) in "Local Cafe Backups".`,
      });
    } catch (err: any) {
      toast({ variant: "destructive", title: "Google Drive connection failed", description: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadGoogleCloud = async (existingArchive?: { filename: string; blob: Blob }) => {
    if (!googleToken || googleToken.expiresAt < Date.now()) {
      toast({ variant: "destructive", title: "Connect Google Drive first" });
      return;
    }
    setBusyAction("google-upload");
    try {
      const archive = existingArchive || (await exportBackupBlob());
      await uploadToGoogleDrive(googleToken.accessToken, archive.filename, archive.blob);
      const files = await listGoogleDriveBackups(googleToken.accessToken);
      setGoogleFiles(files);
      if (!existingArchive) {
        toast({
          title: "Uploaded to Google Drive",
          description: `${archive.filename} (${formatBytes(archive.blob.size)})`,
        });
      }
    } catch (err: any) {
      toast({ variant: "destructive", title: "Google Drive upload failed", description: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectOneDriveCloud = async () => {
    setBusyAction("onedrive-auth");
    try {
      const token = await requestOneDriveToken(config.microsoftClientId || "");
      setOneDriveToken(token);
      const files = await listOneDriveBackups(token.accessToken);
      setOneDriveFiles(files);
      toast({
        title: "OneDrive connected",
        description: `Found ${files.length} backup(s) in /LocalCafeBackups.`,
      });
    } catch (err: any) {
      toast({ variant: "destructive", title: "OneDrive connection failed", description: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadOneDriveCloud = async (existingArchive?: { filename: string; blob: Blob }) => {
    if (!oneDriveToken || oneDriveToken.expiresAt < Date.now()) {
      toast({ variant: "destructive", title: "Connect OneDrive first" });
      return;
    }
    setBusyAction("onedrive-upload");
    try {
      const archive = existingArchive || (await exportBackupBlob());
      await uploadToOneDrive(oneDriveToken.accessToken, archive.filename, archive.blob);
      const files = await listOneDriveBackups(oneDriveToken.accessToken);
      setOneDriveFiles(files);
      if (!existingArchive) {
        toast({
          title: "Uploaded to OneDrive",
          description: `${archive.filename} (${formatBytes(archive.blob.size)})`,
        });
      }
    } catch (err: any) {
      toast({ variant: "destructive", title: "OneDrive upload failed", description: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  // Sync to ALL connected folders & active cloud APIs in one snapshot fetch
  const runSyncAllConnected = useCallback(
    async (silent = false) => {
      const activeKeys = (Object.keys(handles) as FolderDestKey[]).filter((k) => Boolean(handles[k]));
      const hasGoogle = Boolean(googleToken && googleToken.expiresAt > Date.now());
      const hasOneDrive = Boolean(oneDriveToken && oneDriveToken.expiresAt > Date.now());

      if (activeKeys.length === 0 && !hasGoogle && !hasOneDrive) {
        if (!silent) {
          toast({
            title: "No destinations connected",
            description: "Connect a Windows Folder, OneDrive, or Google Drive destination first.",
          });
        }
        return;
      }

      setBusyAction("sync-all");
      try {
        const archive = await exportBackupBlob();
        let savedCount = 0;

        for (const k of activeKeys) {
          const handle = handles[k];
          if (!handle) continue;
          const granted = await checkDirectoryPermission(handle, !silent);
          if (!granted) continue;
          await writeBlobToDirectory(handle, archive.filename, archive.blob);
          updateConfig((prev) => ({
            ...prev,
            folders: {
              ...prev.folders,
              [k]: {
                folderName: handle.name,
                lastSavedAt: new Date().toISOString(),
                lastFilename: archive.filename,
              },
            },
          }));
          await loadFolderListing(k, handle, false);
          savedCount++;
        }

        if (hasGoogle && googleToken) {
          await uploadToGoogleDrive(googleToken.accessToken, archive.filename, archive.blob);
          setGoogleFiles(await listGoogleDriveBackups(googleToken.accessToken));
          savedCount++;
        }

        if (hasOneDrive && oneDriveToken) {
          await uploadToOneDrive(oneDriveToken.accessToken, archive.filename, archive.blob);
          setOneDriveFiles(await listOneDriveBackups(oneDriveToken.accessToken));
          savedCount++;
        }

        updateConfig((prev) => ({ ...prev, lastAutoSyncAt: new Date().toISOString() }));
        if (savedCount > 0) {
          toast({
            title: silent ? "Auto-sync backup completed" : "All destinations synced",
            description: `Saved ${archive.filename} to ${savedCount} destination(s).`,
          });
        }
      } catch (err: any) {
        if (!silent) {
          toast({ variant: "destructive", title: "Sync failed", description: err.message });
        }
      } finally {
        setBusyAction(null);
      }
    },
    [
      googleToken,
      handles,
      loadFolderListing,
      oneDriveToken,
      toast,
      updateConfig,
    ],
  );

  // Background auto-sync interval while Admin portal stays open
  useEffect(() => {
    if (!config.autoSyncMinutes || config.autoSyncMinutes <= 0) return;
    const ms = config.autoSyncMinutes * 60 * 1000;
    const id = window.setInterval(() => {
      void runSyncAllConnected(true);
    }, ms);
    return () => window.clearInterval(id);
  }, [config.autoSyncMinutes, runSyncAllConnected]);

  const executePendingRestore = async () => {
    if (!pendingRestore) return;
    setIsRestoring(true);
    try {
      let result: { restoredRows: number; restoredUploads: number; createdAt: string };

      if (pendingRestore.kind === "server") {
        result = await restoreFromServerBackup(pendingRestore.filename);
      } else if (pendingRestore.kind === "upload") {
        result = await restoreFromFile(pendingRestore.file, pendingRestore.file.name);
      } else if (pendingRestore.kind === "folder") {
        const handle = handles[pendingRestore.key];
        if (!handle) throw new Error("Folder handle is no longer connected.");
        const granted = await checkDirectoryPermission(handle, true);
        if (!granted) throw new Error("Folder read permission was denied.");
        const file = await readFileFromDirectory(handle, pendingRestore.filename);
        result = await restoreFromFile(file, file.name);
      } else if (pendingRestore.provider === "google") {
        if (!googleToken) throw new Error("Google Drive is disconnected.");
        const blob = await downloadGoogleDriveBackup(googleToken.accessToken, pendingRestore.fileId);
        result = await restoreFromFile(blob, pendingRestore.filename);
      } else {
        if (!oneDriveToken) throw new Error("OneDrive is disconnected.");
        const blob = await downloadOneDriveBackup(oneDriveToken.accessToken, pendingRestore.fileId);
        result = await restoreFromFile(blob, pendingRestore.filename);
      }

      toast({
        title: "Database & media restored",
        description: `Restored ${result.restoredRows} database rows and ${result.restoredUploads} images.`,
      });
      setPendingRestore(null);
      await queryClient.invalidateQueries();
      await refreshSummary();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Restore failed",
        description: err.message,
      });
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-serif text-2xl font-bold tracking-tight text-foreground">
            Backups &amp; Restore
          </h2>
          <p className="text-sm text-muted-foreground">
            Save full snapshots (orders, invoices, menu, settings &amp; images) outside your VM to
            Windows folders, OneDrive, or Google Drive.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadDirect}
            disabled={busyAction !== null}
          >
            {busyAction === "download-direct" ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Download className="mr-1.5 h-4 w-4" />
            )}
            Download Backup
          </Button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".gz,.lcbackup.gz"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setPendingRestore({
                kind: "upload",
                file,
                label: `Uploaded File: ${file.name} (${formatBytes(file.size)})`,
              });
            }}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={busyAction !== null || isRestoring}
          >
            <Upload className="mr-1.5 h-4 w-4" />
            Restore from File
          </Button>

          <Button
            size="sm"
            onClick={handleCreateServerSnapshot}
            disabled={busyAction !== null}
          >
            {busyAction === "server-create" ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-1.5 h-4 w-4" />
            )}
            Save Server Snapshot
          </Button>
        </div>
      </div>

      {/* Live Snapshot Summary */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Orders", value: summary?.ordersCount ?? "—" },
          { label: "Menu Items", value: summary?.menuItemsCount ?? "—" },
          { label: "Categories", value: summary?.categoriesCount ?? "—" },
          { label: "Table Sessions", value: summary?.sessionsCount ?? "—" },
          {
            label: "Uploaded Images",
            value: summary
              ? `${summary.uploadsCount} (${formatBytes(summary.uploadsBytes)})`
              : "—",
          },
          { label: "Database Size", value: summary?.dbSizePretty ?? "—" },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-border/80 bg-card p-3.5 shadow-2xs"
          >
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              {item.label}
            </p>
            <p className="mt-1 font-serif text-lg font-bold text-foreground">{item.value}</p>
          </div>
        ))}
      </div>

      {/* Auto-Sync Scheduler Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#ECD7A9] bg-[#FBF7EF] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-[#FAF3E6] border border-[#ECD7A9] p-2 text-[#8E6314]">
            <RefreshCw className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">
              External Auto-Sync &amp; Server Cron
            </p>
            <p className="text-xs text-muted-foreground">
              Server takes an automatic snapshot inside the VM every 6 hours. Set browser
              auto-sync below to mirror backups outside the VM automatically while Admin is open.
              {config.lastAutoSyncAt && ` Last synced: ${formatDateTime(config.lastAutoSyncAt)}.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={String(config.autoSyncMinutes)}
            onValueChange={(val) =>
              updateConfig((prev) => ({ ...prev, autoSyncMinutes: Number(val) || 0 }))
            }
          >
            <SelectTrigger className="w-[165px] bg-background">
              <SelectValue placeholder="Auto-sync interval" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">Auto-Sync: Off</SelectItem>
              <SelectItem value="30">Every 30 minutes</SelectItem>
              <SelectItem value="60">Every 1 hour</SelectItem>
              <SelectItem value="360">Every 6 hours</SelectItem>
            </SelectContent>
          </Select>

          <Button
            size="sm"
            variant="secondary"
            onClick={() => void runSyncAllConnected(false)}
            disabled={busyAction !== null}
          >
            {busyAction === "sync-all" ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Archive className="mr-1.5 h-4 w-4" />
            )}
            Sync All Now
          </Button>
        </div>
      </div>

      {!pickerSupported && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
          Direct folder picking requires Chrome or Microsoft Edge over HTTPS (or localhost). In
          this browser you can still use <strong>Download Backup</strong>,{" "}
          <strong>Restore from File</strong>, or <strong>Direct Cloud API</strong> inside OneDrive /
          Google Drive cards below.
        </div>
      )}

      {/* Destination Cards: Windows Folder / OneDrive / Google Drive */}
      <div className="grid gap-4 lg:grid-cols-3">
        {FOLDER_CARDS.map((card) => {
          const handle = handles[card.key];
          const meta = config.folders[card.key];
          const hasPermission = Boolean(handlePerms[card.key]);
          const files = folderFiles[card.key] || [];
          const isGoogle = card.key === "google_drive_folder";
          const isOneDrive = card.key === "onedrive_folder";

          return (
            <div
              key={card.key}
              className="flex flex-col justify-between rounded-xl border border-border/80 bg-card p-5 shadow-xs space-y-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="rounded-lg bg-[#FAF3E6] border border-[#ECD7A9] p-2 text-[#8E6314]">
                      {card.key === "windows_folder" ? (
                        <HardDrive className="h-4 w-4" />
                      ) : (
                        <Cloud className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <h3 className="font-serif text-base font-bold text-foreground">
                        {card.title}
                      </h3>
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[10px]">
                    {card.badge}
                  </Badge>
                </div>

                <p className="text-xs text-muted-foreground">{card.subtitle}</p>

                {/* Folder Sync Section */}
                <div className="rounded-lg border border-border/70 bg-muted/30 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-foreground">
                      {handle || meta?.folderName
                        ? `Linked: ${handle?.name || meta?.folderName}`
                        : "No folder linked"}
                    </span>
                    {handle && hasPermission && (
                      <span className="inline-flex items-center gap-1 text-[#3C6E47] font-medium">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Ready
                      </span>
                    )}
                    {handle && !hasPermission && (
                      <span className="text-amber-700 font-medium">Needs Permission</span>
                    )}
                  </div>

                  {meta?.lastSavedAt && (
                    <p className="text-[11px] text-muted-foreground">
                      Last saved: {formatDateTime(meta.lastSavedAt)}
                    </p>
                  )}

                  {!handle && (
                    <p className="text-[11px] text-muted-foreground">{card.helperTip}</p>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant={handle ? "outline" : "default"}
                      className="h-8 text-xs"
                      disabled={!pickerSupported || busyAction !== null}
                      onClick={() => void handleChooseFolder(card.key, card.startIn)}
                    >
                      <FolderOpen className="mr-1.5 h-3.5 w-3.5" />
                      {handle ? "Change Folder" : "Choose Folder"}
                    </Button>

                    {handle && (
                      <>
                        <Button
                          size="sm"
                          className="h-8 text-xs"
                          disabled={busyAction !== null}
                          onClick={() => void saveToFolder(card.key)}
                        >
                          {busyAction === `save-${card.key}` ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Save className="mr-1.5 h-3.5 w-3.5" />
                          )}
                          {hasPermission ? "Save Backup" : "Grant & Save"}
                        </Button>

                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 px-2 text-xs"
                          title="Refresh folder files"
                          onClick={() => void loadFolderListing(card.key, handle, true)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </Button>

                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 px-2 text-xs text-destructive hover:text-destructive"
                          title="Unlink folder"
                          onClick={() => void handleDisconnectFolder(card.key)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </div>

                  {files.length > 0 && (
                    <div className="mt-2 max-h-36 overflow-y-auto space-y-1 border-t border-border/60 pt-2">
                      {files.slice(0, 6).map((f) => (
                        <div
                          key={f.name}
                          className="flex items-center justify-between gap-2 text-[11px] rounded bg-background px-2 py-1 border border-border/50"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">{f.name}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {formatBytes(f.sizeBytes)} • {formatDateTime(f.modifiedAt)}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-[11px] shrink-0"
                            onClick={() =>
                              setPendingRestore({
                                kind: "folder",
                                key: card.key,
                                filename: f.name,
                                label: `${card.title} → ${f.name}`,
                              })
                            }
                          >
                            <RotateCcw className="mr-1 h-3 w-3" />
                            Restore
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Direct Cloud OAuth Section for OneDrive & Google Drive */}
                {(isOneDrive || isGoogle) && (
                  <div className="rounded-lg border border-dashed border-border p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground">
                        Direct {card.badge} Cloud API
                      </span>
                      <button
                        type="button"
                        className="text-[11px] font-medium text-[#8E6314] hover:underline"
                        onClick={() =>
                          setShowCloudSetup((s) =>
                            isGoogle ? { ...s, google: !s.google } : { ...s, onedrive: !s.onedrive },
                          )
                        }
                      >
                        {(isGoogle ? showCloudSetup.google : showCloudSetup.onedrive)
                          ? "Hide Setup"
                          : "Configure Client ID"}
                      </button>
                    </div>

                    {(isGoogle ? showCloudSetup.google : showCloudSetup.onedrive) && (
                      <div className="space-y-1.5 pt-1">
                        <Label className="text-[11px]">
                          {isGoogle ? "Google OAuth Client ID" : "Azure App (Client) ID"}
                        </Label>
                        <Input
                          className="h-8 text-xs"
                          placeholder={
                            isGoogle
                              ? "123456-xxxx.apps.googleusercontent.com"
                              : "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                          }
                          value={
                            isGoogle
                              ? config.googleClientId || ""
                              : config.microsoftClientId || ""
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            updateConfig((prev) =>
                              isGoogle
                                ? { ...prev, googleClientId: val }
                                : { ...prev, microsoftClientId: val },
                            );
                          }}
                        />
                        <p className="text-[10px] text-muted-foreground break-all">
                          {isGoogle
                            ? `Authorized JS origin: ${window.location.origin}`
                            : `SPA / Web Redirect URI: ${window.location.origin}/admin`}
                        </p>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void (isGoogle
                            ? handleConnectGoogleCloud()
                            : handleConnectOneDriveCloud())
                        }
                      >
                        {(busyAction === "google-auth" && isGoogle) ||
                        (busyAction === "onedrive-auth" && isOneDrive) ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Cloud className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        {(isGoogle ? googleToken : oneDriveToken)
                          ? "Reconnect Cloud"
                          : `Connect ${card.badge}`}
                      </Button>

                      {(isGoogle ? googleToken : oneDriveToken) && (
                        <Button
                          size="sm"
                          className="h-8 text-xs"
                          disabled={busyAction !== null}
                          onClick={() =>
                            void (isGoogle
                              ? handleUploadGoogleCloud()
                              : handleUploadOneDriveCloud())
                          }
                        >
                          {(busyAction === "google-upload" && isGoogle) ||
                          (busyAction === "onedrive-upload" && isOneDrive) ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Upload className="mr-1.5 h-3.5 w-3.5" />
                          )}
                          Upload to Cloud
                        </Button>
                      )}
                    </div>

                    {(isGoogle ? googleFiles : oneDriveFiles).length > 0 && (
                      <div className="max-h-32 overflow-y-auto space-y-1 border-t border-border/60 pt-2">
                        {(isGoogle ? googleFiles : oneDriveFiles).slice(0, 5).map((cf) => (
                          <div
                            key={cf.id}
                            className="flex items-center justify-between gap-2 text-[11px] rounded bg-background px-2 py-1 border border-border/50"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-medium">{cf.name}</p>
                              <p className="text-[10px] text-muted-foreground">
                                {formatBytes(cf.sizeBytes)} • {formatDateTime(cf.modifiedAt)}
                              </p>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[11px] shrink-0"
                              onClick={() =>
                                setPendingRestore({
                                  kind: "cloud",
                                  provider: isGoogle ? "google" : "onedrive",
                                  fileId: cf.id,
                                  filename: cf.name,
                                  label: `${card.badge} Cloud → ${cf.name}`,
                                })
                              }
                            >
                              Restore
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Server Snapshot History */}
      <div className="rounded-xl border border-border/80 bg-card shadow-xs overflow-hidden">
        <div className="flex items-center justify-between border-b border-border/70 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#8E6314]" />
            <h3 className="font-serif text-base font-bold text-foreground">
              Server Snapshot History (Rolling 14 Backups)
            </h3>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void refreshSummary()} disabled={loading}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Snapshot File</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Size</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {serverBackups.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-center py-8 text-sm text-muted-foreground">
                  No server snapshots yet. Click <strong>Save Server Snapshot</strong> above to
                  create your first snapshot.
                </TableCell>
              </TableRow>
            ) : (
              serverBackups.map((b) => (
                <TableRow key={b.filename}>
                  <TableCell className="font-mono text-xs">{b.filename}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(b.createdAt)}
                  </TableCell>
                  <TableCell className="text-xs">{formatBytes(b.sizeBytes)}</TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <a
                        href={downloadServerBackupUrl(b.filename)}
                        download={b.filename}
                        className="inline-flex h-8 items-center rounded-md border border-input bg-background px-2.5 text-xs font-medium hover:bg-accent"
                      >
                        <Download className="mr-1 h-3.5 w-3.5" />
                        Download
                      </a>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        onClick={() =>
                          setPendingRestore({
                            kind: "server",
                            filename: b.filename,
                            label: `Server Snapshot → ${b.filename}`,
                          })
                        }
                      >
                        <RotateCcw className="mr-1 h-3.5 w-3.5" />
                        Restore
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 px-2 text-destructive hover:text-destructive"
                        disabled={busyAction === `server-del-${b.filename}`}
                        onClick={() => void handleDeleteServerSnapshot(b.filename)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Restore Confirmation Modal */}
      <Dialog
        open={Boolean(pendingRestore)}
        onOpenChange={(open) => {
          if (!open && !isRestoring) setPendingRestore(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-destructive" />
              Confirm Full Data Restore
            </DialogTitle>
            <DialogDescription className="space-y-2 pt-2">
              <p>
                You are about to restore from:{" "}
                <span className="font-semibold text-foreground">{pendingRestore?.label}</span>
              </p>
              <p>
                This will replace all current orders, menu items, categories, sessions, printer
                settings, and uploaded dish images with the contents of that backup.
              </p>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              disabled={isRestoring}
              onClick={() => setPendingRestore(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={isRestoring}
              onClick={() => void executePendingRestore()}
            >
              {isRestoring ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  Restoring...
                </>
              ) : (
                "Yes, Restore Everything"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
