import { hydrateRoot } from 'react-dom/client';
import '@/index.css';
import { Home } from './home';

hydrateRoot(document.getElementById('root')!, <Home />);
