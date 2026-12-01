import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';

import { notFound } from '../../lib/errors.js';
import type { DriveDoc, DriveFolderInfo, DriveImage, DriveSource } from './types.js';

type MockFolder = { id: string; name: string; description: string; parent: string };
type MockFile = { id: string; folder: string; name: string; description: string };
type MockDoc = DriveDoc & { folder: string; text: string };

/** The app's sample clients (same names, descriptions and photos as frontend/src/data/clients.ts). */
const CLIENTS: { key: string; name: string; meta: string; files: string[] }[] = [
  {
    key: 'highrize',
    name: 'Highrize Villas',
    meta: 'Luxury villas',
    files: ['highrize.jpg', 'highrize-living.jpg', 'highrize-dining.jpg', 'highrize-suite.jpg', 'highrize-kitchen.jpg', 'villas-night.jpg', 'vijetha-pool.jpg'],
  },
  {
    key: 'otherside',
    name: 'Other Side Villas',
    meta: 'Gated community',
    files: ['otherside.jpg', 'otherside-night.jpg', 'villas-night.jpg', 'highrize-living.jpg', 'highrize-dining.jpg', 'vijetha-pool.jpg', 'highrize-suite.jpg'],
  },
  {
    key: 'elysium',
    name: 'Reliance Elysium',
    meta: 'Residential towers',
    files: ['elysium.jpg', 'elysium-lobby.jpg', 'highrize-kitchen.jpg', 'highrize-living.jpg', 'highrize-suite.jpg', 'vijetha-pool.jpg', 'highrize-dining.jpg'],
  },
  {
    key: 'vijetha',
    name: 'Vijetha Vaibhogam',
    meta: 'Villa township',
    files: ['vijetha.jpg', 'vijetha-pool.jpg', 'villas-night.jpg', 'otherside.jpg', 'highrize-living.jpg', 'highrize-suite.jpg', 'highrize-dining.jpg'],
  },
];

/**
 * Sample notes files (demo data for development): what an agent might keep next to the photos.
 * Vijetha has none, so decks for it show how Claude writes without notes.
 */
const NOTES: Record<string, { name: string; mimeType: string; text: string }[]> = {
  highrize: [
    {
      name: 'README.txt',
      mimeType: 'text/plain',
      text: `Highrize Villas - project notes (sample data)

Location: Kokapet, west Hyderabad, five minutes from the Outer Ring Road.
Homes: 48 independent villas, 4 and 5 BHK, 4,200 to 5,600 sq ft.
Site: 9 acres with about 60% open space and a tree-lined central avenue.
Clubhouse: 20,000 sq ft with a lap pool, gym and a residents' lounge.
Handover: from March 2027.
Architect: Studio Meridian.

Photos
- highrize.jpg: the Type A corner villa on the central avenue.
- highrize-suite.jpg: master suite on the first floor, with a walk-in wardrobe.
- highrize-kitchen.jpg: show-villa kitchen with an island and a separate utility.
- villas-night.jpg: the central avenue at dusk.
- vijetha-pool.jpg: the clubhouse lap pool.
`,
    },
  ],
  otherside: [
    {
      name: 'Project brief.md',
      mimeType: 'text/markdown',
      text: `# Other Side Villas (sample data)

A gated community of 120 villas on the edge of the city, built around three parks.

- **Homes:** 3 and 4 BHK villas, 2,800 to 3,900 sq ft
- **Security:** single gated entry with 24x7 guards and CCTV
- **Amenities:** clubhouse, pool, jogging track, children's play area
- **Status:** phase 1 ready to move in; phase 2 launching in 2027

The client wants a warm proposal for young families moving out of apartments.
`,
    },
  ],
  elysium: [
    {
      name: 'Elysium overview',
      mimeType: 'application/vnd.google-apps.document',
      text: `Reliance Elysium overview (sample data)

Two residential towers of 32 floors with 3 and 4 BHK apartments.
Double-height entrance lobby with a concierge desk.
Rooftop amenities: infinity pool, sky lounge and a gym.
Every apartment has a deck facing the city skyline.
`,
    },
  ],
};

/** Building shots whose file names don't say so; Drive users can do the same with a file description. */
const EXTERIOR_COVERS = new Set(['highrize.jpg', 'otherside.jpg', 'elysium.jpg', 'vijetha.jpg']);

/**
 * Development stand-in for Google Drive: a "Projects" folder with one sub-folder per sample client,
 * serving the app's bundled sample photos. Lets the whole Drive flow run without Google keys.
 */
export class MockDriveSource implements DriveSource {
  private readonly folders: MockFolder[] = [
    { id: 'mock-projects', name: 'Projects', description: 'One folder per client', parent: 'root' },
    { id: 'mock-marketing', name: 'Marketing', description: '', parent: 'root' },
    { id: 'mock-archive', name: 'Archive 2025', description: '', parent: 'root' },
  ];
  private readonly files: MockFile[] = [];
  private readonly docs: MockDoc[] = [];

  constructor(private readonly photosDir: string) {
    for (const c of CLIENTS) {
      const folder = `mock-${c.key}`;
      this.folders.push({ id: folder, name: c.name, description: c.meta, parent: 'mock-projects' });
      c.files.forEach((name) => this.files.push({ id: `${folder}--${name}`, folder, name, description: EXTERIOR_COVERS.has(name) ? 'exterior' : '' }));
      (NOTES[c.key] ?? []).forEach((n) => this.docs.push({ ...n, id: `${folder}--${n.name}`, folder, modifiedTime: '2026-11-20T09:00:00.000Z' }));
    }
  }

  /** Test helper: add or change a notes file in a client folder (as if it was edited in Drive). */
  putDoc(folderId: string, name: string, text: string, mimeType = 'text/plain') {
    const id = `${folderId}--${name}`;
    const i = this.docs.findIndex((d) => d.id === id);
    const doc = { id, folder: folderId, name, mimeType, text, modifiedTime: new Date(Date.now() + this.docs.length).toISOString() };
    if (i >= 0) this.docs[i] = doc;
    else this.docs.push(doc);
    return id;
  }

  /** How many times a notes file was read (tests check that unchanged files aren't read again). */
  readCount = 0;

  /** Test helper: drop a new photo into a client folder (as if someone uploaded it to Drive). */
  addImage(folderId: string, name: string, copyOf = 'highrize-living.jpg') {
    const id = `${folderId}--${name}`;
    this.files.push({ id, folder: folderId, name, description: `copy:${copyOf}` });
    return id;
  }

  /** Test helper: remove a photo (as if it was deleted in Drive). */
  removeImage(fileId: string) {
    const i = this.files.findIndex((f) => f.id === fileId);
    if (i >= 0) this.files.splice(i, 1);
  }

  async listFolders(parentId: string): Promise<DriveFolderInfo[]> {
    return this.folders
      .filter((f) => f.parent === parentId)
      .map((f) => ({ id: f.id, name: f.name, description: f.description, modifiedTime: new Date().toISOString() }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async listImages(folderId: string): Promise<DriveImage[]> {
    return this.files
      .filter((f) => f.folder === folderId)
      .map((f) => ({
        id: f.id,
        name: f.name,
        mimeType: 'image/jpeg',
        description: f.description.startsWith('copy:') ? '' : f.description,
        width: 1600,
        height: 1067,
        modifiedTime: null,
      }));
    // Kept in the app's gallery order (cover first), so synced sample decks match the app exactly.
  }

  async listDocs(folderId: string): Promise<DriveDoc[]> {
    return this.docs
      .filter((d) => d.folder === folderId)
      .map(({ id, name, mimeType, modifiedTime }) => ({ id, name, mimeType, modifiedTime }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async readDoc(doc: DriveDoc, maxChars: number): Promise<string> {
    const found = this.docs.find((d) => d.id === doc.id);
    if (!found) throw notFound('That file');
    this.readCount++;
    return found.text.slice(0, maxChars);
  }

  async download(fileId: string) {
    const file = this.files.find((f) => f.id === fileId);
    if (!file) throw notFound('That photo');
    const source = file.description.startsWith('copy:') ? file.description.slice(5) : file.name;
    const full = path.join(this.photosDir, path.basename(source));
    if (!existsSync(full)) throw notFound('That photo');
    return { stream: createReadStream(full), contentType: 'image/jpeg', length: statSync(full).size };
  }
}
