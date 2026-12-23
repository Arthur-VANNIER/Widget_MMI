const paths = {
  plus: 'M12 5v14M5 12h14',
  volume: 'M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13',
  muted: 'M11 5 6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6',
  close: 'm6 6 12 12M6 18 18 6',
  focus: 'M9 3h6M12 3v3M18 7l2-2M12 10v4l2 1',
  calendar: 'M8 3v4M16 3v4M4 10h16M4 5h16v16H4z',
  hourglass: 'M6 3h12M6 21h12M7 3v5l5 4-5 4v5M17 3v5l-5 4 5 4v5',
  note: 'M5 3h14v14l-4 4H5zM9 8h6M9 12h6M14 21v-5h5',
  activity: 'M3 12h4l3-7 4 14 3-7h4',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  check: 'm5 7 2 2 4-4M14 7h6M5 17l2 2 4-4M14 17h6',
  clipboard: 'M9 4H5v17h14V4h-4M9 2h6v5H9z',
  clock: 'M12 7v5l3 2',
  music: 'M9 18V5l11-2v13M9 9l11-2M9 18c0 3-6 4-6 1s6-4 6-1M20 16c0 3-6 4-6 1s6-4 6-1',
  play: 'm9 5 11 7-11 7z',
  pause: 'M8 5v14M16 5v14',
  reset: 'M4 10a8 8 0 1 1 1 8M4 4v6h6',
  settings: 'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z',
  sun: 'M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1',
  moon: 'M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10',
  more: 'M5 12h.5M12 12h.5M19 12h.5',
  move: 'M12 2v20M2 12h20m-7-7-3-3-3 3m6 14-3 3-3-3M5 9l-3 3 3 3m14-6 3 3-3 3',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  unlock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 7-3M12 14v3',
  desktop: 'M3 4h18v13H3zM8 21h8M12 17v4',
  remove: 'M5 5h14M9 5V3h6v2M7 5l1 16h8l1-16M10 9v8M14 9v8',
  back: 'M15 5l-7 7 7 7',
  pin: 'M9 3h6M10 3v6l-3 4h10l-3-4V3M12 13v8',
  search: 'm20 20-4.5-4.5M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  image: 'M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15.5 8.5h.01',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  text: 'M5 6h14M5 10h14M5 14h10M5 18h7',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  color: 'M12 21a9 9 0 1 1 9-9c0 2.5-2 3-3.5 3H15a2 2 0 0 0-1 3.7A2 2 0 0 1 12 21z',
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  drag: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  compose: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  previous: 'M6 5v14M18 6l-9 6 9 6z',
  next: 'M18 5v14M6 6l9 6-9 6z',
  bars: 'M4 20h16M7 20v-6M12 20V8M17 20v-10',
  chevron: 'm6 9 6 6 6-6',
  tick: 'm5 12 5 5 9-10',
  tree: 'M3 9h6v6H3zM15 3h6v6h-6zM15 15h6v6h-6zM9 12h3M15 6h-3v12h3',
  layers: 'M12 3 3 8l9 5 9-5zM3 13l9 5 9-5',
  keyboard: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  shield: 'M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6z',
  duplicate: 'M8 8h12v12H8zM4 16V4h12',
  edit: 'M4 20h4L19 9l-4-4L4 16z',
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name] || paths.grid);
  svg.append(path);
  if (['focus', 'clock', 'settings', 'sun'].includes(name)) {
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', name === 'focus' ? '14' : '12');
    circle.setAttribute('r', name === 'focus' ? '8' : name === 'clock' ? '9' : '4');
    svg.prepend(circle);
  }
  return svg;
}

