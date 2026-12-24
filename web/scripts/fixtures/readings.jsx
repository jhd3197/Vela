import SurfaceView from '../../src/components/SurfaceView.jsx';
import { WidgetBody } from '../../src/desk/widgets/AppWidget.jsx';
import { WidgetMeter, WidgetStat } from '../../src/desk/widgets/primitives.jsx';

const surface = {
  surface: 1,
  root: {
    type: 'panel',
    tone: 'warn',
    children: ['good', 'warn', 'bad', 'info', 'neutral', undefined].map((tone) => ({
      type: 'progress',
      label: tone || 'Inherited',
      value: 37.5,
      tone,
    })),
  },
};

// A widget can inherit the desk base, or reassert the opposite base in a preview.
export default function ReadingFixtures() {
  return ['light', 'dark'].map((base) => (
    <section key={base} data-theme={base} data-readings={base}>
      <div className="desk-frame" data-default-meter>
        <WidgetStat value={0} unit="%" caption="Disk used" />
        <WidgetStat value={null} unit="%" />
        <WidgetBody layout="stat" summary={{ value: '12', unit: 'MB' }} />
        <WidgetMeter label="Untinted" percent={0} />
        <WidgetBody layout="progress" summary={{ value: 'Waiting', caption: 'Measuring…' }} />
      </div>
      <WidgetBody layout="progress" summary={{ value: 'Sync', progress: 0 }} />
      <WidgetMeter label="Storage" percent={null} detail="Reading disk…" />
      <SurfaceView surface={surface} />
    </section>
  ));
}
