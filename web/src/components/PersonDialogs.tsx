import { useEffect, useState } from 'react';
import { useTreeMutations } from '../lib/queries';
import type { EventView, PersonDetail, Sex } from '../lib/types';
import { useToast } from './toast';
import { Button, Dialog, Field, Input, Segmented, Select } from './ui';

export function EditPersonDialog({ treeId, person, open, onClose }: { treeId: string; person: PersonDetail; open: boolean; onClose: () => void }) {
  const m = useTreeMutations(treeId);
  const toast = useToast();
  const [f, setF] = useState({ given: '', surname: '', prefix: '', suffix: '', nickname: '', sex: 'U' as Sex });
  useEffect(() => {
    if (open) setF({ ...person.name, sex: person.sex });
  }, [open, person]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = () =>
    m.updatePerson.mutate(
      { pid: person.id, patch: { given: f.given, surname: f.surname, prefix: f.prefix, suffix: f.suffix, nickname: f.nickname, sex: f.sex } },
      { onSuccess: () => (toast.success('Saved.'), onClose()), onError: toast.error },
    );
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Edit name"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save} loading={m.updatePerson.isPending}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="First and middle names">{(id) => <Input id={id} value={f.given} onChange={set('given')} autoFocus />}</Field>
        <Field label="Surname" hint="The birth (maiden) name.">{(id) => <Input id={id} value={f.surname} onChange={set('surname')} />}</Field>
        <Field label="Title before the name" hint="e.g. Rev., Dr., Capt.">{(id) => <Input id={id} value={f.prefix} onChange={set('prefix')} />}</Field>
        <Field label="Suffix" hint="e.g. Jr., Sr., III">{(id) => <Input id={id} value={f.suffix} onChange={set('suffix')} />}</Field>
        <Field label="Nickname" className="sm:col-span-2">{(id) => <Input id={id} value={f.nickname} onChange={set('nickname')} />}</Field>
        <Field label="Sex" className="sm:col-span-2">
          {() => (
            <Segmented
              value={f.sex}
              onChange={(v) => setF((x) => ({ ...x, sex: v }))}
              options={[
                { value: 'F', label: 'Female' },
                { value: 'M', label: 'Male' },
                { value: 'X', label: 'Other' },
                { value: 'U', label: 'Unknown' },
              ]}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

const PERSON_EVENTS: [string, string][] = [
  ['BIRT', 'Birth'], ['CHR', 'Christening'], ['BAPM', 'Baptism'], ['DEAT', 'Death'], ['BURI', 'Burial'], ['CREM', 'Cremation'],
  ['RESI', 'Residence'], ['OCCU', 'Occupation'], ['EDUC', 'Education'], ['GRAD', 'Graduation'], ['RETI', 'Retirement'],
  ['EMIG', 'Emigration'], ['IMMI', 'Immigration'], ['NATU', 'Naturalization'], ['CENS', 'Census'], ['RELI', 'Religion'],
  ['CONF', 'Confirmation'], ['FCOM', 'First communion'], ['ORDN', 'Ordination'], ['ADOP', 'Adoption'], ['BARM', 'Bar mitzvah'], ['BASM', 'Bat mitzvah'],
  ['PROB', 'Probate'], ['WILL', 'Will'], ['TITL', 'Title'], ['NATI', 'Nationality'], ['DSCR', 'Physical description'], ['PROP', 'Property'],
  ['EVEN', 'Other event…'], ['FACT', 'Other fact…'],
];
const FAMILY_EVENTS: [string, string][] = [
  ['MARR', 'Marriage'], ['ENGA', 'Engagement'], ['MARL', 'Marriage license'], ['MARB', 'Marriage banns'], ['DIV', 'Divorce'], ['ANUL', 'Annulment'],
  ['RESI', 'Residence'], ['CENS', 'Census'], ['EVEN', 'Other event…'],
];
/** The date as the person would type it: the original wording, or the friendly form (which reads back the same). */
function editableDate(e: EventView): string {
  if (e.datePhrase) return e.datePhrase;
  if (!e.date) return '';
  return e.date.includes('(') ? (e.dateValue ?? '') : e.date;
}

/** Facts whose main content is a value (what), not just a date and place. */
const VALUE_TAGS: Record<string, string> = {
  OCCU: 'Occupation', EDUC: 'School or degree', RELI: 'Religion', TITL: 'Title', NATI: 'Nationality', DSCR: 'Description', PROP: 'Property', FACT: 'Value', RESI: 'Address (optional)',
};

export function EventDialog({
  treeId,
  recordId,
  family,
  event,
  open,
  onClose,
  defaultTag,
}: {
  treeId: string;
  recordId: string;
  family?: boolean;
  event?: EventView;
  open: boolean;
  onClose: () => void;
  defaultTag?: string;
}) {
  const m = useTreeMutations(treeId);
  const toast = useToast();
  const options = family ? FAMILY_EVENTS : PERSON_EVENTS;
  const [f, setF] = useState({ tag: 'BIRT', type: '', value: '', date: '', place: '' });
  useEffect(() => {
    if (!open) return;
    if (event) setF({ tag: event.tag, type: event.type ?? '', value: event.value ?? '', date: editableDate(event), place: event.place ?? '' });
    else setF({ tag: defaultTag ?? options[0][0], type: '', value: '', date: '', place: '' });
  }, [open, event, defaultTag, options]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const known = options.some(([t]) => t === f.tag);
  const needsType = f.tag === 'EVEN' || f.tag === 'FACT';
  const busy = m.addEvent.isPending || m.updateEvent.isPending;

  const save = () => {
    if (needsType && !f.type.trim()) return toast.error('Please describe the event, e.g. “Moved to Ohio”.');
    const payload = { tag: f.tag, type: needsType ? f.type : undefined, value: VALUE_TAGS[f.tag] ? f.value : undefined, date: f.date, place: f.place };
    const opts = { onSuccess: () => onClose(), onError: toast.error };
    if (event) m.updateEvent.mutate({ rid: recordId, index: event.index, expectedTag: event.tag, event: payload }, opts);
    else m.addEvent.mutate({ rid: recordId, event: payload }, opts);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={event ? `Edit ${event.label.toLowerCase()}` : family ? 'Add a family event' : 'Add a life event'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save} loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4">
        {known ? (
          <Field label="What happened">
            {(id) => (
              <Select id={id} value={f.tag} onChange={set('tag')}>
                {options.map(([t, l]) => (
                  <option key={t} value={t}>
                    {l}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : (
          <p className="text-sm text-muted">This is a {event?.label ?? f.tag} record from the original file.</p>
        )}
        {needsType && <Field label="Description">{(id) => <Input id={id} value={f.type} onChange={set('type')} placeholder="e.g. Moved to Ohio, Military service" autoFocus />}</Field>}
        {VALUE_TAGS[f.tag] && <Field label={VALUE_TAGS[f.tag]}>{(id) => <Input id={id} value={f.value} onChange={set('value')} />}</Field>}
        <Field label="Date" hint="Examples: 12 Mar 1890 · Mar 1890 · 1890 · abt 1890 · before 1890 · between 1888 and 1890 · from 1901 to 1905">
          {(id) => <Input id={id} value={f.date} onChange={set('date')} />}
        </Field>
        <Field label="Place">{(id) => <Input id={id} value={f.place} onChange={set('place')} placeholder="Town, County, State, Country" />}</Field>
      </div>
    </Dialog>
  );
}
