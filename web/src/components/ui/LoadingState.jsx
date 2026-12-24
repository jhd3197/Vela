import { LoadingState as CacaoLoadingState } from '@cacao/ui';

export default function LoadingState({ children = 'Loading…' }) {
  return (
    <CacaoLoadingState
      className="state-block"
      indicator={<div className="spinner" aria-hidden="true" />}
    >
      {children}
    </CacaoLoadingState>
  );
}
