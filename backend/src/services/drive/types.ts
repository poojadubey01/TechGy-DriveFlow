import type { Readable } from 'node:stream';

export type DriveFolderInfo = { id: string; name: string; description: string; modifiedTime: string | null };

export type DriveImage = {
  id: string;
  name: string;
  mimeType: string;
  description: string;
  width: number | null;
  height: number | null;
  modifiedTime: string | null;
};

/** A README / notes file in a client folder: plain text, Markdown or a Google Doc. */
export type DriveDoc = { id: string; name: string; mimeType: string; modifiedTime: string | null };

/** Read-only view of one person's Google Drive (real or the development stand-in). */
export interface DriveSource {
  /** Folders directly inside `parentId` ('root' = top of My Drive). */
  listFolders(parentId: string): Promise<DriveFolderInfo[]>;
  /** Image files directly inside a folder, sorted by name. */
  listImages(folderId: string): Promise<DriveImage[]>;
  /** README / notes files directly inside a folder (text, Markdown, Google Docs), sorted by name. */
  listDocs(folderId: string): Promise<DriveDoc[]>;
  /** A notes file's text (a Google Doc is exported as plain text), at most `maxChars` characters. */
  readDoc(doc: DriveDoc, maxChars: number): Promise<string>;
  /** The image's bytes. */
  download(fileId: string): Promise<{ stream: Readable; contentType: string; length?: number }>;
}
