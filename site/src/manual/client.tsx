import { hydrateRoot } from 'react-dom/client';
import '@/index.css';
import { Manual } from './manual';

// O texto já está na página: não vai de novo no JavaScript.
hydrateRoot(document.getElementById('root')!, <Manual content={document.getElementById('manual')!.innerHTML} />);
