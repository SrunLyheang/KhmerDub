import type { JSX } from 'preact';
import { plural, size } from '../../logic/format.js';
import { dataStore, loadGlossary } from '../../state/data.js';
import { useEffect } from 'preact/hooks';
import { useStore } from '../../state/store.js';
import { Icon, type IconName } from '../../ui/Icon.js';
import type { SettingsSection } from '../../logic/route.js';
import { DiskSection } from './DiskSection.js';
import { GlossarySection } from './GlossarySection.js';
import { KeysSection } from './KeysSection.js';
import { LogoSection } from './LogoSection.js';
import { CaptionsSection } from './CaptionsSection.js';
import { NetworkSection } from './NetworkSection.js';
import { NotifySection } from './NotifySection.js';
import { PresetsSection } from './PresetsSection.js';

const TOC: { id: SettingsSection; label: string; icon: IconName }[] = [
  { id: 'keys', label: 'AI keys', icon: 'key' },
  { id: 'captions', label: 'Captions', icon: 'sub' },
  { id: 'network', label: 'Network', icon: 'globe' },
  { id: 'notifications', label: 'Notifications', icon: 'bell' },
  { id: 'presets', label: 'Presets', icon: 'bookmark' },
  { id: 'glossary', label: 'Glossary', icon: 'book' },
  { id: 'logo', label: 'Logo', icon: 'image' },
  { id: 'disk', label: 'Disk space', icon: 'disk' },
];

// The eight sections as boxes across the top (icon, name, and its state in mono where the page knows it); the one
// picked (#settings/<section>, AI keys by default) shows in full below.
function useStates(): Partial<Record<SettingsSection, string>> {
  const keys = useStore(dataStore, (s) => s.keys);
  const ui = useStore(dataStore, (s) => s.ui);
  const presets = useStore(dataStore, (s) => s.presets);
  const disk = useStore(dataStore, (s) => s.disk);
  const glossary = useStore(dataStore, (s) => s.glossary);
  const saved = keys ? Object.values(keys).filter((k) => k.saved).length : 0;
  const lines = glossary === null ? null : glossary.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length;
  return {
    ...(keys ? { keys: `${saved} of ${Object.keys(keys).length} saved` } : {}),
    ...(ui ? { network: ui.proxy ? 'Proxy on' : 'No proxy', notifications: !ui.supported ? 'Mac-only' : ui.notify ? 'On' : 'Off' } : {}),
    ...(presets ? { presets: plural(presets.length, 'preset') } : {}),
    ...(lines !== null ? { glossary: plural(lines, 'line') } : {}),
    ...(disk ? { disk: `${size(disk.freeBytes)} free` } : {}),
  };
}

const SECTIONS: Record<SettingsSection, () => JSX.Element> = { keys: KeysSection, captions: CaptionsSection, network: NetworkSection, notifications: NotifySection, presets: PresetsSection, glossary: GlossarySection, logo: LogoSection, disk: DiskSection };

export function SettingsView({ section }: { section?: SettingsSection }) {
  const now: SettingsSection = section ?? 'keys';
  const states = useStates();
  useEffect(() => void loadGlossary(), []);
  const Section = SECTIONS[now];
  return (
    <>
      <h1 data-heading tabIndex={-1}>Settings</h1>
      <nav class="setboxes" aria-label="Settings sections">
        <ul>
          {TOC.map((t) => (
            <li key={t.id}>
              <a class="setbox" href={`#settings/${t.id}`} aria-current={t.id === now ? 'page' : undefined}>
                <span class="setbox-ico" aria-hidden="true"><Icon name={t.icon} /></span>
                <span class="setbox-name">{t.label}</span>
                <span class="mono setbox-state">{states[t.id] ?? ''}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div class="settingsbody">
        <Section />
      </div>
    </>
  );
}
