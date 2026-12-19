import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { useAction } from '../../state/useAction.js';

// The video's own cover (YouTube/Bilibili thumbnail). Saved at download; a movie without it gets a "Get" button that
// fetches it now, and a failure says why (yt-dlp's message) instead of hiding the row.
export function SiteCover({ videoId, hint }: { videoId: string; hint: string }) {
  const [v, setV] = useState(0);
  const [have, setHave] = useState(true); // False once the picture fails to load
  const url = `/files/${encodeURIComponent(videoId)}/cover/site?v=${v}`;
  const get = useAction(async () => {
    await api.fetchSiteCover(videoId);
    setHave(true);
    setV((n) => n + 1);
    return 'Got the video’s cover.';
  });
  return (
    <div class="gemini-site-cover">
      {have ? (
        <>
          <img src={url} alt="The video's own cover" width={160} onError={() => setHave(false)} />
          <span class="hint">{hint}</span>
          <Button icon="image" href={url} download={`cover-${videoId}.jpg`}>Download cover</Button>
        </>
      ) : (
        <>
          <span class="hint">This movie has no copy of the video's own cover yet (YouTube or Bilibili thumbnail).</span>
          <Button icon="image" busy={get.busy} busyLabel="Getting…" onClick={() => void get.run()}>Get the video's cover</Button>
        </>
      )}
      <ErrorBox message={get.error} />
    </div>
  );
}
