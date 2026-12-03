import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { SaveToDownloadsModule } from '../../modules/save-to-downloads';

import { authHeaders } from '@/api/client';
import { API_URL } from '@/api/config';
import type { ToastMessage } from '@/components/ui/Toast';

import type { PdfResult } from './deckPdf';

const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/**
 * Downloads the deck as a PowerPoint file (GET /decks/:id/pptx, made on the server) that opens
 * fully editable in PowerPoint, Keynote and Google Slides.
 * - Android 10+: saves it into the phone's Downloads folder.
 * - iOS and older Android: opens the share sheet ("Save to Files", or open in PowerPoint).
 * - Web: the browser downloads it.
 */
export async function downloadDeckPptx(deck: { id: string; title: string }, clientName: string, onReady?: () => void): Promise<PdfResult> {
  const name = `${clientName} - ${deck.title}.pptx`.replace(/[\\/:*?"<>|]+/g, '');
  const url = `${API_URL}/decks/${deck.id}/pptx`;

  if (Platform.OS === 'web') {
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) throw new Error('The PowerPoint file could not be made');
    const href = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
    onReady?.();
    return { savedTo: 'shared' };
  }

  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  const saved = await File.downloadFileAsync(url, file, { headers: authHeaders(), idempotent: true });
  // A failed request still writes its (JSON) body: a real .pptx is a zip, which starts with "PK".
  const head = saved.bytesSync().subarray(0, 2);
  if (head[0] !== 0x50 || head[1] !== 0x4b) {
    saved.delete();
    throw new Error('The PowerPoint file could not be made');
  }

  const downloads = Platform.OS === 'android' ? SaveToDownloadsModule : null;
  if (downloads?.isAvailable) {
    const out = await downloads.save(saved.uri, name, PPTX);
    onReady?.();
    return { savedTo: 'downloads', name: out.name, open: () => downloads.open(out.uri, PPTX) };
  }

  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  onReady?.();
  await new Promise((resolve) => setTimeout(resolve, 250));
  await Sharing.shareAsync(saved.uri, { mimeType: PPTX, UTI: 'org.openxmlformats.presentationml.presentation', dialogTitle: `${clientName} — ${deck.title} (PowerPoint)` });
  return { savedTo: 'shared' };
}

/** Runs the download and reports it in the screen's toast: "Saved to Downloads" with Open, or what went wrong. */
export async function downloadPptxWithToast(make: () => Promise<PdfResult>, toast: (t: ToastMessage) => void) {
  try {
    const result = await make();
    if (result.savedTo !== 'downloads') return;
    toast({
      message: 'PowerPoint saved to Downloads',
      action: { label: 'Open', onPress: () => void result.open().catch(() => toast({ message: 'Install PowerPoint or Google Slides to open it', tone: 'error' })) },
    });
  } catch (e) {
    if (__DEV__) console.warn('[DriveFlow] PowerPoint download failed:', e);
    toast({ message: 'Could not create the PowerPoint file', tone: 'error' });
  }
}
