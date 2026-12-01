// Browser-side backup destination helpers:
// 1. File System Access API (Windows folders, OneDrive Sync folder, Google Drive Desktop folder) persisted in IndexedDB
// 2. Direct Cloud API upload/list/restore for Google Drive & Microsoft OneDrive

export type FolderDestKey = "windows_folder" | "onedrive_folder" | "google_drive_folder";

export interface FolderDestMeta {
  folderName: string;
  lastSavedAt?: string;
  lastFilename?: string;
}

export interface BackupClientConfig {
  folders: Partial<Record<FolderDestKey, FolderDestMeta>>;
  autoSyncMinutes: number;
  lastAutoSyncAt?: string;
  googleClientId?: string;
  microsoftClientId?: string;
}

export interface ExternalBackupEntry {
  name: string;
  sizeBytes: number;
  modifiedAt: string;
}

export interface CloudBackupFile {
  id: string;
  name: string;
  sizeBytes: number;
  modifiedAt: string;
}

const DB_NAME = "local-cafe-backup-handles";
const STORE_NAME = "folders";
const CONFIG_KEY = "local_cafe_backup_config_v1";

export function isDirectoryPickerSupported(): boolean {
  return typeof window !== "undefined" && typeof (window as any).showDirectoryPicker === "function";
}

export function loadBackupConfig(): BackupClientConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { folders: {}, autoSyncMinutes: 0 };
    const parsed = JSON.parse(raw);
    return {
      folders: parsed?.folders && typeof parsed.folders === "object" ? parsed.folders : {},
      autoSyncMinutes: Number(parsed?.autoSyncMinutes) || 0,
      lastAutoSyncAt: parsed?.lastAutoSyncAt,
      googleClientId: parsed?.googleClientId || "",
      microsoftClientId: parsed?.microsoftClientId || "",
    };
  } catch {
    return { folders: {}, autoSyncMinutes: 0 };
  }
}

export function saveBackupConfig(config: BackupClientConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

function openHandlesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB unavailable"));
  });
}

export async function saveDirectoryHandle(
  key: FolderDestKey,
  handle: FileSystemDirectoryHandle,
): Promise<void> {
  const db = await openHandlesDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(handle, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Failed to store folder handle"));
  });
}

export async function getDirectoryHandle(
  key: FolderDestKey,
): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openHandlesDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function removeDirectoryHandle(key: FolderDestKey): Promise<void> {
  try {
    const db = await openHandlesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function pickDirectoryHandle(
  startIn: "documents" | "desktop" | "downloads" = "documents",
): Promise<FileSystemDirectoryHandle> {
  const picker = (window as any).showDirectoryPicker;
  if (typeof picker !== "function") {
    throw new Error(
      "Folder picker requires Chrome or Microsoft Edge over HTTPS (or localhost).",
    );
  }
  return picker({ mode: "readwrite", startIn });
}

export async function checkDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  promptIfNeeded: boolean,
): Promise<boolean> {
  const h = handle as any;
  const opts = { mode: "readwrite" };
  if (typeof h.queryPermission === "function") {
    const status = await h.queryPermission(opts);
    if (status === "granted") return true;
  }
  if (!promptIfNeeded || typeof h.requestPermission !== "function") return false;
  const req = await h.requestPermission(opts);
  return req === "granted";
}

export async function writeBlobToDirectory(
  handle: FileSystemDirectoryHandle,
  filename: string,
  blob: Blob,
): Promise<void> {
  const fileHandle = await handle.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
}

export async function listBackupFilesInDirectory(
  handle: FileSystemDirectoryHandle,
): Promise<ExternalBackupEntry[]> {
  const entries: ExternalBackupEntry[] = [];
  for await (const [name, entry] of (handle as any).entries()) {
    if (entry.kind !== "file" || !name.endsWith(".lcbackup.gz")) continue;
    try {
      const file: File = await entry.getFile();
      entries.push({
        name,
        sizeBytes: file.size,
        modifiedAt: new Date(file.lastModified).toISOString(),
      });
    } catch {
      // Skip unreadable entries
    }
  }
  entries.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return entries;
}

export async function readFileFromDirectory(
  handle: FileSystemDirectoryHandle,
  filename: string,
): Promise<File> {
  const fileHandle = await handle.getFileHandle(filename);
  return fileHandle.getFile();
}

// ==========================================
// DIRECT GOOGLE DRIVE API (GIS Token Flow)
// ==========================================

let gisScriptPromise: Promise<void> | null = null;

function ensureGisLoaded(): Promise<void> {
  if ((window as any).google?.accounts?.oauth2) return Promise.resolve();
  if (gisScriptPromise) return gisScriptPromise;
  gisScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error("Failed to load Google Sign-In script"));
    };
    document.head.appendChild(script);
  });
  return gisScriptPromise;
}

export async function requestGoogleDriveToken(
  clientId: string,
): Promise<{ accessToken: string; expiresAt: number }> {
  const cleanId = clientId.trim();
  if (!cleanId) throw new Error("Enter your Google OAuth Client ID first.");
  await ensureGisLoaded();
  const oauth2 = (window as any).google?.accounts?.oauth2;
  if (!oauth2) throw new Error("Google Identity Services unavailable.");

  return new Promise((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: cleanId,
      scope: "https://www.googleapis.com/auth/drive.file",
      callback: (resp: any) => {
        if (resp?.error) {
          reject(new Error(resp.error_description || resp.error || "Google auth failed"));
          return;
        }
        if (!resp?.access_token) {
          reject(new Error("No Google access token returned"));
          return;
        }
        const expiresInSec = Number(resp.expires_in) || 3500;
        resolve({
          accessToken: resp.access_token,
          expiresAt: Date.now() + expiresInSec * 1000,
        });
      },
      error_callback: (err: any) => {
        reject(new Error(err?.message || "Google sign-in popup cancelled"));
      },
    });
    tokenClient.requestAccessToken({ prompt: "consent" });
  });
}

async function getOrCreateGoogleDriveFolder(accessToken: string): Promise<string> {
  const q = encodeURIComponent(
    "name = 'Local Cafe Backups' and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&spaces=drive`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!searchRes.ok) {
    throw new Error("Failed to query Google Drive folder (token may have expired).");
  }
  const searchData = await searchRes.json();
  if (searchData?.files?.[0]?.id) return searchData.files[0].id;

  const createRes = await fetch("https://www.googleapis.com/drive/v3/files", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: "Local Cafe Backups",
      mimeType: "application/vnd.google-apps.folder",
    }),
  });
  if (!createRes.ok) throw new Error("Could not create 'Local Cafe Backups' folder in Drive.");
  const created = await createRes.json();
  return created.id;
}

export async function uploadToGoogleDrive(
  accessToken: string,
  filename: string,
  blob: Blob,
): Promise<void> {
  const folderId = await getOrCreateGoogleDriveFolder(accessToken);
  const boundary = "local_cafe_backup_" + Math.random().toString(36).slice(2);
  const metaPart = JSON.stringify({
    name: filename,
    parents: [folderId],
    mimeType: "application/gzip",
  });

  const body = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaPart}\r\n`,
      `--${boundary}\r\nContent-Type: application/gzip\r\n\r\n`,
      blob,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` },
  );

  const res = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body,
    },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || "Google Drive upload failed");
  }
}

export async function listGoogleDriveBackups(accessToken: string): Promise<CloudBackupFile[]> {
  const folderId = await getOrCreateGoogleDriveFolder(accessToken);
  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&fields=files(id,name,size,modifiedTime)`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!res.ok) throw new Error("Failed to list Google Drive backups.");
  const data = await res.json();
  return (data.files || [])
    .filter((f: any) => typeof f.name === "string" && f.name.endsWith(".lcbackup.gz"))
    .map((f: any) => ({
      id: f.id,
      name: f.name,
      sizeBytes: Number(f.size) || 0,
      modifiedAt: f.modifiedTime || new Date().toISOString(),
    }));
}

export async function downloadGoogleDriveBackup(
  accessToken: string,
  fileId: string,
): Promise<Blob> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!res.ok) throw new Error("Failed to download backup from Google Drive.");
  return res.blob();
}

// ==========================================
// DIRECT MICROSOFT ONEDRIVE API (Graph Popup)
// ==========================================

export async function requestOneDriveToken(
  clientId: string,
): Promise<{ accessToken: string; expiresAt: number }> {
  const cleanId = clientId.trim();
  if (!cleanId) throw new Error("Enter your Microsoft Azure App Client ID first.");

  const redirectUri = `${window.location.origin}/admin`;
  const authUrl =
    `https://login.microsoftonline.com/common/oauth2/v2.0/authorize` +
    `?client_id=${encodeURIComponent(cleanId)}` +
    `&response_type=token` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${encodeURIComponent("Files.ReadWrite User.Read")}` +
    `&prompt=select_account`;

  const popup = window.open(authUrl, "onedrive_oauth", "width=520,height=640");
  if (!popup) throw new Error("Popup blocked by browser. Allow popups for this site.");

  return new Promise((resolve, reject) => {
    const timer = window.setInterval(() => {
      if (popup.closed) {
        window.clearInterval(timer);
        reject(new Error("Microsoft sign-in window was closed."));
        return;
      }
      try {
        if (popup.location.origin !== window.location.origin) return;
        const hash = popup.location.hash.replace(/^#/, "");
        if (!hash) return;
        const params = new URLSearchParams(hash);
        const token = params.get("access_token");
        const err = params.get("error_description") || params.get("error");
        window.clearInterval(timer);
        popup.close();
        if (err) {
          reject(new Error(err));
          return;
        }
        if (token) {
          const expiresIn = Number(params.get("expires_in")) || 3500;
          resolve({ accessToken: token, expiresAt: Date.now() + expiresIn * 1000 });
        } else {
          reject(new Error("Microsoft did not return an access token."));
        }
      } catch {
        // Cross-origin while user is on login.microsoftonline.com
      }
    }, 250);
  });
}

export async function uploadToOneDrive(
  accessToken: string,
  filename: string,
  blob: Blob,
): Promise<void> {
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/me/drive/root:/LocalCafeBackups/${encodeURIComponent(filename)}:/content`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/gzip",
      },
      body: blob,
    },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || "OneDrive upload failed");
  }
}

export async function listOneDriveBackups(accessToken: string): Promise<CloudBackupFile[]> {
  const res = await fetch(
    "https://graph.microsoft.com/v1.0/me/drive/root:/LocalCafeBackups:/children?$orderby=lastModifiedDateTime desc",
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (res.status === 404) return [];
  if (!res.ok) throw new Error("Failed to list OneDrive backups.");
  const data = await res.json();
  return (data.value || [])
    .filter((f: any) => typeof f.name === "string" && f.name.endsWith(".lcbackup.gz"))
    .map((f: any) => ({
      id: f.id,
      name: f.name,
      sizeBytes: Number(f.size) || 0,
      modifiedAt: f.lastModifiedDateTime || new Date().toISOString(),
    }));
}

export async function downloadOneDriveBackup(
  accessToken: string,
  itemId: string,
): Promise<Blob> {
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(itemId)}/content`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!res.ok) throw new Error("Failed to download backup from OneDrive.");
  return res.blob();
}
