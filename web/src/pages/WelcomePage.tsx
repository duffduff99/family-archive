import { FileUp, TreePine } from 'lucide-react';
import { useNavigate } from 'react-router';
import { Button, EmptyState } from '../components/ui';
import { useApp } from '../lib/context';

export function WelcomePage() {
  const { isAdmin } = useApp();
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-2xl px-6 py-16">
      <EmptyState
        icon={<TreePine />}
        title="No family trees yet"
        action={
          isAdmin ? (
            <Button variant="primary" icon={<FileUp className="size-4" />} onClick={() => navigate('/settings/trees?import=1')}>
              Import a GEDCOM file
            </Button>
          ) : undefined
        }
      >
        {isAdmin
          ? 'Start by importing a GEDCOM file exported from Ancestry (or any genealogy program), or create an empty tree in Settings.'
          : 'An admin needs to import a family tree first.'}
      </EmptyState>
    </div>
  );
}
