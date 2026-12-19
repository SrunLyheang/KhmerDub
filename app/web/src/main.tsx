import { render } from 'preact';
import './styles/index.css';
import { App } from './app.js';
import { loadAll } from './state/data.js';
import { startLive } from './state/live.js';

render(<App />, document.getElementById('app')!);
loadAll();
startLive();
