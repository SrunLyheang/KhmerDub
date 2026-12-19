import { Menu } from '../../ui/Menu.js';

export function CheckButton({ id, ep, kind = 'secondary', size }: { id: string; ep: string; kind?: 'primary' | 'secondary'; size?: 'sm' }) {
  return (
    <Menu
      label="Check translation"
      trigger={{ text: 'Check translation', icon: 'sub', kind, size }}
      items={[
        { label: 'Open in the editor', icon: 'film', href: `#movie/${id}/check/${ep}`, hint: 'See each line on the picture while you fix it.' },
        { label: 'Quick list', icon: 'list', href: `#movie/${id}/lines/${ep}`, hint: 'Every line in one list, fastest for reading.' },
      ]}
    />
  );
}
