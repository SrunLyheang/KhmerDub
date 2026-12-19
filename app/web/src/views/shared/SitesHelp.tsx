import { useState } from 'preact/hooks';
import { NOT_A_SITE, SITE_RULES, SITES } from '../../logic/sites.js';
import { prefs } from '../../state/prefs.js';
import { Icon } from '../../ui/Icon.js';
import { Pill } from '../../ui/Pill.js';

export function SitesHelp({ id }: { id: string }) {
  const [open, setOpen] = useState(() => prefs.adv('sites'));
  const toggle = (now: boolean) => {
    setOpen(now);
    prefs.setAdv('sites', now);
  };
  const panel = `${id}-sites`;
  return (
    <div
      class="siteshelp"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.stopPropagation();
        toggle(false);
        document.getElementById(`${id}-sites-btn`)?.focus();
      }}
    >
      <button
        type="button"
        class="btn sm ghost siteshelp-btn"
        id={`${id}-sites-btn`}
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => toggle(!open)}
      >
        <Icon name="link" />
        Which links work?
        <span class="mono siteshelp-n">{SITES.length} sites</span>
        <span class="siteshelp-chev" aria-hidden="true"><Icon name="down" size={14} /></span>
      </button>
      {open && (
        <div class="sites" id={panel}>
          <ul class="sites-grid">
            {SITES.map((s) => (
              <li key={s.name} class="site">
                <b>{s.name}</b>
                {s.shapes.map((sh) => <code key={sh}>{sh}</code>)}
                <Pill tone={s.tone}>{s.note}</Pill>
              </li>
            ))}
          </ul>
          <p class="site is-no"><b>{NOT_A_SITE.name}</b> <span class="hint">{NOT_A_SITE.why}</span></p>
          <ul class="sites-rules">
            {SITE_RULES.map((r) => <li key={r}>{r}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
