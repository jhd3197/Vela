import { Badge } from '@cacao/ui';

export default function StatusBadge({ app }) {
  if (app.kind === 'connected-web') return <Badge className="badge badge-installed">Web app</Badge>;
  if (!app.supported) {
    return <Badge className="badge badge-unsupported">Unsupported</Badge>;
  }
  if (app.running) {
    return (
      <Badge className="badge badge-running" dot dotClassName="pulse-dot">
        Running
      </Badge>
    );
  }
  if (app.installed) {
    return <Badge className="badge badge-installed">Installed</Badge>;
  }
  return <Badge className="badge badge-available">Available</Badge>;
}
