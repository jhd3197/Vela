import { EmptyState as CacaoEmptyState } from '@cacao/ui';

export default function EmptyState({ title, description, children }) {
  return (
    <CacaoEmptyState className="state-block" title={title} description={description}>
      {children}
    </CacaoEmptyState>
  );
}
