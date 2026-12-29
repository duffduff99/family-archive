/**
 * Types shared by the server API and the web app (the web app imports them type-only).
 */

export type Role = 'admin' | 'editor' | 'viewer';
export type Sex = 'M' | 'F' | 'X' | 'U';

export interface Me {
  id: number;
  username: string;
  displayName: string;
  role: Role;
}

export interface UserInfo extends Me {
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface TreeInfo {
  id: string;
  name: string;
  people: number;
  families: number;
  mediaLinks: number;
  updatedAt: string;
  homePersonId?: string;
}

/** A rectangle in the original image's pixels (GEDCOM 7 CROP). */
export interface Crop {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PhotoRef {
  /** Path relative to the archive root. */
  path: string;
  crop?: Crop;
}

export interface GraphPerson {
  id: string;
  name: string;
  given: string;
  surname: string;
  sex: Sex;
  born?: string;
  died?: string;
  birthYear?: number;
  deathYear?: number;
  birthPlace?: string;
  living: boolean;
  photo?: PhotoRef;
  /** Families this person is a child in. */
  famc: string[];
  /** Families this person is a partner in. */
  fams: string[];
}

export interface GraphFamily {
  id: string;
  partners: string[];
  children: string[];
  married?: string;
}

export interface TreeGraph {
  treeId: string;
  treeName: string;
  homePersonId?: string;
  people: GraphPerson[];
  families: GraphFamily[];
}

export interface EventView {
  /** Position of the event among the record's children; used to edit or delete it. */
  index: number;
  tag: string;
  label: string;
  type?: string;
  value?: string;
  date?: string;
  dateValue?: string;
  datePhrase?: string;
  place?: string;
  sortKey?: number;
  note?: string;
}

export interface PersonRef {
  id: string;
  name: string;
  sex: Sex;
  lifespan: string;
  photo?: PhotoRef;
}

export interface SpouseFamilyView {
  id: string;
  partner?: PersonRef;
  children: PersonRef[];
  events: EventView[];
}

export interface ParentFamilyView {
  id: string;
  parents: PersonRef[];
  siblings: PersonRef[];
  pedigree?: string;
}

export type FileRefView =
  | { kind: 'local'; path: string; fileKind: FileKind; exists: boolean }
  | { kind: 'external'; url: string }
  | { kind: 'absolute'; path: string };

export type FileKind = 'image' | 'pdf' | 'video' | 'audio' | 'other';

export interface MediaLinkView {
  mediaId: string;
  file: FileRefView;
  title?: string;
  crop?: Crop;
  /** True for the profile photo (the first photo linked directly to the person). */
  primary: boolean;
  /** Set when the link sits under an event or citation rather than the person. */
  via?: string;
  direct: boolean;
}

export interface SourceView {
  title: string;
  page?: string;
  via?: string;
}

export interface PersonDetail {
  id: string;
  treeId: string;
  name: {
    full: string;
    given: string;
    surname: string;
    prefix: string;
    suffix: string;
    nickname: string;
  };
  otherNames: string[];
  sex: Sex;
  living: boolean;
  lifespan: string;
  photo?: PhotoRef;
  events: EventView[];
  /** The person's main free-text note ("general info"). */
  note: string;
  otherNotes: string[];
  parentFamilies: ParentFamilyView[];
  spouseFamilies: SpouseFamilyView[];
  media: MediaLinkView[];
  sources: SourceView[];
}

export interface FileLink {
  treeId: string;
  treeName: string;
  /** The media record (OBJE) the person is linked through. */
  mediaId: string;
  personId: string;
  personName: string;
  lifespan: string;
  crop?: Crop;
}

export interface LibraryFile {
  path: string;
  name: string;
  kind: FileKind;
  size: number;
  mtime: string;
  links: FileLink[];
}

export interface LibraryFolder {
  path: string;
  name: string;
  fileCount: number;
  unlinkedCount: number;
}

export interface LibraryListing {
  dir: string;
  folders: LibraryFolder[];
  files: LibraryFile[];
  total: number;
  totals: { files: number; linked: number; unlinked: number };
  scannedAt: string | null;
}

export interface LibraryFileDetail extends LibraryFile {
  width?: number;
  height?: number;
  /** Media records that point at a file that is missing from the share. */
}

export interface FaceStatus {
  available: boolean;
  running: { done: number; total: number } | null;
  /** Photos on the share, and how many of them are new or changed since faces were last looked for. */
  photos: number;
  waiting: number;
  faces: number;
  unreadable: number;
  error: string | null;
}

/** "This face looks like ..." */
export interface FaceSuggestion {
  faceId: number;
  path: string;
  crop: Crop;
  score: number;
  strong: boolean;
  /** The person is already linked to the photo, but their face is not tagged. */
  linked: boolean;
  treeId: string;
  treeName: string;
  personId: string;
  personName: string;
  personPhoto?: PhotoRef;
}

/** "Which of these faces is ...?" */
export interface FaceNameHint {
  path: string;
  reason: 'linked' | 'filename';
  treeId: string;
  treeName: string;
  personId: string;
  personName: string;
  personPhoto?: PhotoRef;
  faces: { faceId: number; crop: Crop }[];
}

export interface FaceInFile {
  faceId: number;
  crop: Crop;
  tagged: boolean;
  guesses: FaceSuggestion[];
}

export interface MissingFile {
  treeId: string;
  treeName: string;
  mediaId: string;
  path: string;
  people: { id: string; name: string }[];
}

export interface ImportResult {
  tree: TreeInfo;
  warnings: string[];
  stats: { people: number; families: number; media: number; localFiles: number; externalFiles: number };
}

export interface HistoryEntry {
  file: string;
  createdAt: string;
  size: number;
  kind: 'snapshot' | 'original-import';
}

export interface NewPersonInput {
  given?: string;
  surname?: string;
  sex?: Sex;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
}

export interface EventInput {
  tag: string;
  type?: string;
  value?: string;
  date?: string;
  place?: string;
}
