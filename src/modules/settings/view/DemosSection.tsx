import { useRef } from 'react';
import { InfoTip } from '@dela-agent/ui/info-tip';
import { DemoMedia, releaseDemos } from '../../update/view';
import { settingsSectionLabels } from '../contract';
import { SectionHeader } from './SectionHeader';

export function DemosSection() {
  const playing = useRef<HTMLVideoElement>(null);
  return (
    <div className="grid gap-6" data-setting-id="demos">
      <SectionHeader title={settingsSectionLabels.demos} />
      <div
        className="grid gap-8"
        onPlayCapture={({ target }) => {
          if (!(target instanceof HTMLVideoElement) || target === playing.current) return;
          playing.current?.pause();
          playing.current = target;
        }}
      >
        {releaseDemos.map((item) => (
          <section className="grid min-w-0 gap-3" key={item.video ?? item.image}>
            <div className="flex items-center gap-1">
              <h2 className="text-base font-medium text-ink">{item.title}</h2>
              <InfoTip label={`${item.title}说明`} align="start" side="bottom">
                {item.description}
              </InfoTip>
            </div>
            <div className="relative aspect-video w-full overflow-hidden rounded-card bg-inset shadow-hairline">
              <DemoMedia item={item} />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
