import { Check, X } from 'lucide-react';
import { Link } from 'react-router';
import { fileName, folderOf, thumbUrl, viewerHref } from '../lib/files';
import type { FaceSuggestion } from '../lib/types';

/** One "is this them?" question: the face, how sure the match is, and Yes / No. */
export function FaceMatch({ match, onYes, onNo }: { match: FaceSuggestion; onYes: () => void; onNo: () => void }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
      <Link to={viewerHref(match.path)} title={`Open ${match.path}`} className="focus-ring block">
        <img src={thumbUrl(match.path, 256, match.crop)} alt={`Face in ${fileName(match.path)}`} loading="lazy" className="aspect-square w-full bg-surface-2 object-cover" />
      </Link>
      <div className="px-2.5 pt-2">
        <div className="flex items-center gap-1.5 text-xs font-medium">
          <span aria-hidden className={match.strong ? 'size-2 rounded-full bg-accent' : 'size-2 rounded-full border-2 border-gold'} />
          {match.strong ? 'Strong match' : 'Possible match'}
        </div>
        <div className="mt-0.5 truncate text-[11px] text-muted" title={match.path}>
          {fileName(match.path)}
          {folderOf(match.path) && ` · ${folderOf(match.path)}`}
        </div>
      </div>
      <div className="flex gap-1.5 p-2">
        <button type="button" onClick={onYes} aria-label={`Yes, this is ${match.personName}`} className="focus-ring flex h-9 flex-1 items-center justify-center gap-1 rounded-lg bg-accent-soft text-sm font-medium text-accent hover:brightness-95">
          <Check className="size-4" /> Yes
        </button>
        <button type="button" onClick={onNo} aria-label={`No, this is not ${match.personName}`} className="focus-ring flex h-9 flex-1 items-center justify-center gap-1 rounded-lg bg-surface-2 text-sm font-medium text-muted hover:text-ink">
          <X className="size-4" /> No
        </button>
      </div>
    </div>
  );
}
