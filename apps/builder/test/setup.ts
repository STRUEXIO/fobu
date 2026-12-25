import '@testing-library/react';

import { configure } from "@testing-library/react";
// Unter Last (CI, paralleles Bauen) brauchen findBy/waitFor mehr Luft als die Standard-Sekunde.
configure({ asyncUtilTimeout: 5000 });

// Existing German fixtures must not depend on the host locale.
localStorage.setItem("fobu.editor.language", "de");
