import { FormField as CacaoFormField } from '@cacao/ui';

// Keep the label, control and help as direct siblings in Vela's field grids.
export default function FormField(props) {
  return <CacaoFormField {...props} slots={{ hint: 'panel-note' }} />;
}
