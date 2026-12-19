import { useEffect, useRef, useState } from 'preact/hooks';
import type { AgentTurn } from '../../api/types.js';
import { agentStore, clearAgent, sendToAgent, toggleAgent } from '../../state/agent.js';
import { useStore } from '../../state/store.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';

const STARTERS: { label: string; send?: string; fill?: string }[] = [
  { label: 'How are my posts doing?', send: 'How are my posts doing?' },
  { label: 'Read my latest numbers', send: 'Read my latest numbers from Zernio.' },
  { label: 'Record a result', fill: 'TikTok, Part 1 of ' },
];

function TurnView({ turn }: { turn: AgentTurn }) {
  return (
    <div class={`agent-turn ${turn.role}`}>
      <p class="agent-text">{turn.content}</p>
      {turn.done?.map((d, i) => (
        <p key={i} class={`agent-done ${d.ok ? 'ok' : 'bad'}`}>
          <Icon name={d.ok ? 'check' : 'alert'} size={14} /> {d.text}
        </p>
      ))}
    </div>
  );
}

// The assistant. A drawer on the right on every page (the whole screen on a phone), opened from the top bar. It
// records the results the user types and answers from their own numbers; it never plans or sends a post.
export function AgentDrawer() {
  const { open, turns, ready, sending, error, loaded } = useStore(agentStore, (s) => s, (a, b) => a === b);
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const clear = useAction(async () => {
    await clearAgent();
    setAsking(false);
  });

  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [turns.length, sending, open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      toggleAgent(false);
      document.getElementById('agent-toggle')?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  const submit = async (message: string) => {
    setText('');
    const back = await sendToAgent(message);
    if (back) setText(back);
  };
  const options = !sending ? (turns.at(-1)?.options ?? []) : [];
  return (
    <aside class="agent" aria-label="Assistant">
      <div class="agent-head">
        <h2>
          <Icon name="message" size={18} /> Assistant
        </h2>
        <Button kind="ghost" icon="redo" disabled={!turns.length || !!sending} onClick={() => setAsking(true)}>New chat</Button>
        <Button kind="ghost" icon="x" ariaLabel="Close the assistant" title="Close (Esc)" onClick={() => toggleAgent(false)} />
      </div>
      {asking && (
        <Confirm text="Start a new chat? This one is kept in a file, and what the assistant noted about your results stays." yesLabel="Yes, new chat" busyLabel="Clearing…" busy={clear.busy} error={clear.error} onYes={() => void clear.run()} onNo={() => setAsking(false)} />
      )}
      <div class="agent-turns" ref={list} aria-live="polite">
        {loaded && !turns.length && !sending && (
          <div class="agent-hello">
            <p>Hi! I keep track of how your posts do. Tell me a post's numbers ("Part 3 of The CEO on TikTok: 12 400 views, 800 likes") or paste a table, and I'll record them for Analytics and Best times. Ask me what works and I'll answer from your own results.</p>
            <div class="agent-chips">
              {STARTERS.map((s) => (
                <button key={s.label} type="button" class="agent-chip" disabled={!ready} onClick={() => (s.send ? void submit(s.send) : (setText(s.fill ?? ''), box.current?.focus()))}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((t, i) => (
          <TurnView key={`${t.at}-${i}`} turn={t} />
        ))}
        {sending && (
          <>
            <div class="agent-turn user">
              <p class="agent-text">{sending}</p>
            </div>
            <div class="agent-turn assistant" role="status">
              <p class="agent-text muted">
                <span class="spin" aria-hidden="true" /> Thinking…
              </p>
            </div>
          </>
        )}
      </div>
      {options.length > 0 && (
        <div class="agent-chips agent-options">
          {options.map((o) => (
            <button key={o} type="button" class="agent-chip" onClick={() => void submit(o)}>
              {o}
            </button>
          ))}
        </div>
      )}
      {!ready && (
        <p class="hint agent-key">
          Add a DeepSeek key in <a href="#settings/keys">Settings → AI keys</a> to use the assistant.
        </p>
      )}
      <form class="agent-form" onSubmit={(e) => { e.preventDefault(); void submit(text); }}>
        <label class="sr" for="agent-box">Message to the assistant</label>
        <textarea
          id="agent-box"
          ref={box}
          rows={3}
          value={text}
          placeholder="Type a result or a question… (Enter sends, Shift+Enter for a new line)"
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              void submit(text);
            }
          }}
        />
        <Button kind="primary" type="submit" icon="send" busy={!!sending} busyLabel="Sending…" disabled={!text.trim() || !ready}>Send</Button>
      </form>
      <ErrorBox message={error} />
    </aside>
  );
}
