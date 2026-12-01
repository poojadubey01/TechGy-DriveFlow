/** Shapes of the API's JSON (see backend/README.md). */

export type ApiUser = {
  id: string;
  name: string;
  email: string;
  company?: string;
  /** Contact details shown on the Thank you page at the end of every deck. */
  phone?: string;
  website?: string;
  provider: 'email' | 'google';
  hasPassword: boolean;
  emailVerified: boolean;
  createdAt: string;
};

export type ApiDrive = {
  connected: boolean;
  account: string | null;
  folder: { id: string; name: string } | null;
  lastSync: string | null;
  provider: 'google' | 'mock' | null;
};

export type ApiSettings = {
  defaultSlides: 8 | 12 | 15;
  defaultTemplate: 'classic' | 'editorial' | 'split' | 'bold';
  notifyReady: boolean;
  notifyViews: boolean;
  notifyPhotos: boolean;
};

export type ApiBrand = { on: boolean; name: string; accent: string; displayName: string };

export type ApiMe = { user: ApiUser; drive: ApiDrive; settings: ApiSettings; brand: ApiBrand; unreadNotifications: number };

export type ApiSignedIn = { token: string; user: ApiUser; isNew?: boolean };

export type ApiPhoto = {
  id: string;
  name: string;
  kind: 'exterior' | 'interior' | 'night' | null;
  /*
   * What the photo shows, from the API's photo analysis (Claude looking at the image, or the file
   * name). Optional: an older API doesn't send them, and the app then goes by `kind`.
   */
  scene?: 'exterior' | 'interior' | 'other' | null;
  night?: boolean | null;
  subject?: string | null;
  caption?: string | null;
  tags?: string[];
  analysis?: 'ai' | 'rules' | null;
  width: number | null;
  height: number | null;
  url: string;
};

export type ApiClientSummary = { id: string; name: string; meta: string; photos: number; decks: number; cover: ApiPhoto | null };
/** `notes`: the README / notes files in the client's Drive folder that Claude reads (an older API sends none). */
export type ApiClientDetail = { id: string; name: string; meta: string; removed: boolean; cover: ApiPhoto | null; photos: ApiPhoto[]; notes?: { name: string; chars: number }[] };

/** Who sent a deck: the contact section of its Thank you page. */
export type ApiSender = { name: string; email: string; company?: string; phone?: string; website?: string };

export type ApiShare = { id: string; url: string; active: boolean; allowPdf: boolean };

export type ApiDeckSummary = {
  id: string;
  client: { id: string; name: string };
  type: 'Portfolio' | 'Proposal' | 'Moodboard';
  title: string;
  template: ApiSettings['defaultTemplate'];
  /** Palette and title typeface Claude chose; null for decks built by the rules (and from an older API). */
  design?: { palette: string; type: string } | null;
  slides: number;
  builtSlides: number;
  edited: boolean;
  cover: { photoId: string; url: string } | null;
  share: ApiShare;
  opens: number;
  createdAt: string;
  updatedAt: string;
};

export type ApiDeckDetail = ApiDeckSummary & {
  client: { id: string; name: string; meta: string };
  sourcePhotoIds: string[] | null;
  sender: ApiSender;
  /** `caption`, `layout`, `photo2`, `body`, `facts`: what Claude designed (empty for decks built by the rules). */
  slideList: ApiSlide[];
};

export type ApiSlideExtras = {
  /** 'cover' | 'photo' | 'feature' | 'pair' | 'text' | 'closing'; null = cover first, photo elsewhere. */
  layout?: string | null;
  body?: string | null;
  facts?: { label: string; value: string }[];
};

export type ApiSlide = ApiSlideExtras & {
  photoId: string;
  title: string;
  caption?: string | null;
  url: string;
  missing: boolean;
  /** The second photo of a 'pair' slide. */
  photo2?: { photoId: string; url: string; missing: boolean } | null;
};

/** POST /decks also says who wrote the deck and Claude's sentence about it (for the chat). */
export type ApiNewDeck = ApiDeckDetail & { writer?: 'ai' | 'rules'; note?: string | null };

/** GET /templates: the deck templates, and whether Claude can choose one (`ai`). */
export type ApiTemplate = { id: string; name: string; blurb: string; bestFor?: string };
export type ApiTemplates = { templates: ApiTemplate[]; ai: boolean; palettes?: { id: string; name: string; mood: string }[] };

export type ApiActivity = {
  opens: number;
  totalSeconds: number;
  downloads: number;
  perSlide: number[];
  visits: { id: string; startedAt: string; lastSeenAt: string; device: 'phone' | 'laptop' | 'tablet'; seconds: number; downloaded: boolean }[];
};

export type ApiNotification = {
  id: string;
  kind: 'ready' | 'viewed' | 'photos' | 'team';
  title: string;
  body: string;
  target: { pathname: '/ready' | '/clients' | '/profile' | '/client/[id]' | '/activity'; params?: Record<string, string> };
  read: boolean;
  createdAt: string;
};

export type ApiDriveFolder = { id: string; name: string; clientFolders: number; updated: string | null; recommended: boolean };

export type ApiPublicDeck = {
  title: string;
  type: ApiDeckSummary['type'];
  template: ApiSettings['defaultTemplate'];
  design?: { palette: string; type: string } | null;
  allowPdf: boolean;
  client: { name: string; meta: string };
  sender: ApiSender;
  brand: { on: boolean; name: string; accent: string };
  slides: (ApiSlideExtras & { title: string; caption?: string | null; url: string; missing: boolean; photo2?: { url: string; missing: boolean } | null })[];
};
