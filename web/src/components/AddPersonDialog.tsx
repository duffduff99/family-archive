import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useGraph, useTreeMutations } from '../lib/queries';
import { lifespanOf } from '../lib/search';
import type { GraphPerson, Sex } from '../lib/types';
import { PersonSearchBox } from './PersonPicker';
import { useToast } from './toast';
import { Avatar, Button, Dialog, Field, Input, Segmented, Select } from './ui';

export type RelationType = 'parent' | 'child' | 'spouse' | 'sibling';

const TITLES: Record<RelationType, string> = { parent: 'Add a parent', child: 'Add a child', spouse: 'Add a partner', sibling: 'Add a brother or sister' };

export function AddPersonDialog({
  treeId,
  open,
  onClose,
  relation,
}: {
  treeId: string;
  open: boolean;
  onClose: () => void;
  relation?: { type: RelationType; of: string; ofName: string; ofSurname?: string; families?: { id: string; label: string }[] };
}) {
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [form, setForm] = useState({ given: '', surname: '', sex: 'U' as Sex, birthDate: '', birthPlace: '', deathDate: '', deathPlace: '' });
  const [existing, setExisting] = useState<GraphPerson | null>(null);
  const [familyId, setFamilyId] = useState<string>('');
  const m = useTreeMutations(treeId);
  const graph = useGraph(treeId);
  const toast = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    setMode('new');
    setExisting(null);
    const inherit = relation && (relation.type === 'child' || relation.type === 'sibling') ? relation.ofSurname ?? '' : '';
    setForm({ given: '', surname: inherit, sex: 'U', birthDate: '', birthPlace: '', deathDate: '', deathPlace: '' });
    setFamilyId(relation?.families?.[0]?.id ?? '');
  }, [open, relation]);

  const exclude = useMemo(() => new Set(relation ? [relation.of] : []), [relation]);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const busy = m.createPerson.isPending || m.connect.isPending;

  const submit = () => {
    if (mode === 'existing' && relation) {
      if (!existing) return;
      m.connect.mutate(
        { type: relation.type, personId: relation.of, otherId: existing.id, familyId: familyId || undefined },
        {
          onSuccess: () => {
            toast.success(`${existing.name} added as ${relation.type === 'sibling' ? 'a sibling' : `a ${relation.type}`} of ${relation.ofName}.`);
            onClose();
          },
          onError: toast.error,
        },
      );
      return;
    }
    if (!form.given.trim() && !form.surname.trim()) return toast.error('Please enter at least a first name or a surname.');
    m.createPerson.mutate(
      { person: form, relation: relation ? { type: relation.type, of: relation.of, familyId: familyId || undefined } : undefined },
      {
        onSuccess: ({ id }) => {
          toast.success(`${[form.given, form.surname].filter(Boolean).join(' ')} was added.`);
          onClose();
          if (!relation) navigate(`/t/${treeId}/person/${id}`);
        },
        onError: toast.error,
      },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={relation ? TITLES[relation.type] : 'Add a person'}
      description={relation ? `For ${relation.ofName}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} loading={busy} disabled={mode === 'existing' && !existing}>
            {mode === 'existing' ? 'Connect' : 'Add person'}
          </Button>
        </>
      }
    >
      {relation && (
        <Segmented
          className="mb-4"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'new', label: 'New person' },
            { value: 'existing', label: 'Someone already in the tree' },
          ]}
        />
      )}
      {relation?.type === 'child' && relation.families && relation.families.length > 1 && (
        <Field label="Which family?" className="mb-4">
          {(id) => (
            <Select id={id} value={familyId} onChange={(e) => setFamilyId(e.target.value)}>
              {relation.families!.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      {mode === 'new' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="First and middle names">{(id) => <Input id={id} value={form.given} onChange={set('given')} autoFocus />}</Field>
          <Field label="Surname" hint="Use the birth (maiden) name.">{(id) => <Input id={id} value={form.surname} onChange={set('surname')} />}</Field>
          <Field label="Sex" className="sm:col-span-2">
            {() => (
              <Segmented
                value={form.sex}
                onChange={(v) => setForm((f) => ({ ...f, sex: v }))}
                options={[
                  { value: 'F', label: 'Female' },
                  { value: 'M', label: 'Male' },
                  { value: 'X', label: 'Other' },
                  { value: 'U', label: 'Unknown' },
                ]}
              />
            )}
          </Field>
          <Field label="Born" hint="e.g. 12 Mar 1890, abt 1890, before 1900">{(id) => <Input id={id} value={form.birthDate} onChange={set('birthDate')} />}</Field>
          <Field label="Birthplace">{(id) => <Input id={id} value={form.birthPlace} onChange={set('birthPlace')} placeholder="Town, County, State, Country" />}</Field>
          <Field label="Died">{(id) => <Input id={id} value={form.deathDate} onChange={set('deathDate')} />}</Field>
          <Field label="Place of death">{(id) => <Input id={id} value={form.deathPlace} onChange={set('deathPlace')} />}</Field>
        </div>
      ) : existing ? (
        <div className="flex items-center gap-3 rounded-xl border border-line p-3">
          <Avatar name={existing.name} photo={existing.photo} sex={existing.sex} size={40} />
          <div className="min-w-0 flex-1">
            <div className="font-medium">{existing.name}</div>
            <div className="text-xs text-muted">{lifespanOf(existing)}</div>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setExisting(null)}>
            Change
          </Button>
        </div>
      ) : (
        <PersonSearchBox people={graph.data?.people ?? []} exclude={exclude} onSelect={setExisting} inline autoFocus />
      )}
    </Dialog>
  );
}
