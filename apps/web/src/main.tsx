import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import './styles.css';

// M0 build scaffold only: the admin shell and workflows are built in M4.
function Scaffold() {
  return (
    <main className="p-6 font-sans">
      <h1 className="text-xl font-semibold">Solovis Entitlements Admin</h1>
      <p className="mt-2 text-sm">Build scaffold. No admin workflows are implemented yet.</p>
    </main>
  );
}

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Root element #root is missing from index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="*" element={<Scaffold />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
