const shapes = {
  "/societes": '<path d="M3 20V7l9-4v17m0-10h8v10M2 20h20M7 9h1m-1 4h1m7 0h2m-2 4h2"/>',
  "/candidatures": '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M9 5V3h6v2m-7 6h8m-8 4h5"/>',
  "/pilotage":
    '<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/>',
  "/a-traiter":
    '<path d="m3 13 3-7h12l3 7v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 13h5l2 3h4l2-3h5"/>',
  "/livraisons":
    '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5zM3.5 7.5 12 12l8.5-4.5M12 12v9M8 5.2l8 4.5"/>',
  "/tournees":
    '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4m8-4v4M3 10h18m-13 6h8"/>',
  "/incidents": '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v4m0 4h.01"/>',
  "/decisions":
    '<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 3h6v4H9zM9 13l2 2 4-4"/>',
  "/livreurs":
    '<path d="M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0z"/><circle cx="12" cy="10" r="2.4"/>',
  "/finance":
    '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M17 11h4v4h-4a2 2 0 1 1 0-4zM6 6l10-3"/>',
  "/diagnostic": '<path d="M4 17v4h16v-4M5 12h4l2-6 3 11 2-5h3"/>',
  "/equipe":
    '<circle cx="9" cy="8" r="3"/><path d="M3 19v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M17 6a3 3 0 0 1 0 6m1 2c2 .3 3 1.7 3 3.5V19"/>',
  "/acces": '<circle cx="8" cy="12" r="4"/><path d="M12 12h9m-3 0v3m-3-3v2"/>',
  "/diffusions":
    '<path d="m4 10 14-5v14L4 14zm0 0H3v4h1m4 1 2 6h3l-2-5m10-6v4"/>',
  spaces:
    '<rect x="4" y="4" width="6" height="6" rx="1.6"/><rect x="14" y="4" width="6" height="6" rx="1.6"/><rect x="4" y="14" width="6" height="6" rx="1.6"/><rect x="14" y="14" width="6" height="6" rx="1.6"/>',
  search: '<circle cx="11" cy="11" r="5.5"/><path d="m15 15 4 4"/>',
  "arrow-right": '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  "arrow-up-right": '<path d="M6 18 18 6M8 6h10v10"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
};

export function navigationIcon(key) {
  return `<svg class="navigation-icon" viewBox="0 0 24 24" width="20" height="20"
    fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
    stroke-linejoin="round" aria-hidden="true" focusable="false">${shapes[key] || shapes.spaces}</svg>`;
}
