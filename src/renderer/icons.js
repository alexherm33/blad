// One hand-drawn set on a 20px grid, so the toolbar reads as one tool.
const PATHS = {
  home: 'M3.5 9 10 3.5 16.5 9v7.5h-4.5v-5h-4v5H3.5z',
  plus: 'M10 4v12M4 10h12',
  close: 'm5.5 5.5 9 9m0-9-9 9',
  rail: 'M3 3.5h14v13H3zM8 3.5v13M4.8 6.5h1.4M4.8 9.5h1.4M4.8 12.5h1.4',
  save: 'M3.5 3.5h10l3 3v10h-13zM6.5 3.5V8h6V3.5M6 16.5V12h8v4.5',
  print: 'M6 7V3h8v4M6 14H3.5V7h13v7H14M6 11.5h8V17H6z',
  up: 'm5 12 5-5 5 5',
  down: 'm5 8 5 5 5-5',
  minus: 'M4.5 10h11',
  select: 'M5.5 3.5 15 10l-4.4 1L8.700 15.500z',
  highlight: 'm6.500 11 6.500-7.500 3.500 3L10 14l-3.700.6zM3 17h9',
  draw: 'M3.500 14.500c2-6 4.500-9.500 6-8.500s-3 7.500-1 8 3-5 4.500-4.500-.5 4 1 4.300 2-.8 2.500-1.300',
  text: 'M4.500 6V4h11v2M10 4v12M7.500 16h5',
  underline: 'M6 3.500v5.500a4 4 0 0 0 8 0V3.500M4.500 16.500h11',
  strike: 'M14 6c-.6-1.600-2-2.500-4-2.500-2.300 0-4 1.200-4 3 0 1.500 1 2.500 3 3M3 10h14M13.500 12c.3.5.5 1 .5 1.500 0 1.800-1.700 3-4 3-2.200 0-3.800-1-4.300-2.700',
  line: 'M4 16 16 4',
  arrow: 'M4 16 16 4M8.500 4H16v7.500',
  box: 'M3.500 5h13v10h-13z',
  stamp: 'M8.200 9.500c0-2-1.200-2.600-1.200-4a3 3 0 0 1 6 0c0 1.400-1.200 2-1.200 4M4 13.500c0-2.500 1.500-4 4-4h4c2.500 0 4 1.500 4 4zM4 16.500h12',
  image: 'M3 4h14v12H3zM3.500 14l4-4.500 3.500 4 2-2 3.500 3M12.800 7.500h.01',
  sign: 'M3 16.500h14M4 13c3-1 6-9.500 8-9.500s-2.500 8-4 9 .8-3 3-3 .3 3 2 3 2.200-.8 3-1.500',
  find: 'M8.500 3.500a5 5 0 1 1 0 10 5 5 0 0 1 0-10M12.200 12.200 16.500 16.500',
  view: 'M2.500 10c2-3.700 4.500-5.500 7.500-5.500s5.500 1.800 7.500 5.500c-2 3.700-4.500 5.500-7.500 5.500S4.500 13.700 2.500 10M10 7.500a2.500 2.500 0 1 1 0 5 2.500 2.500 0 0 1 0-5',
  more: 'M4.500 10h.01M10 10h.01M15.500 10h.01',
  rotateRight: 'M15.500 6.500A6.500 6.500 0 1 0 16.500 10M15.800 3v3.800H12',
  rotateLeft: 'M4.500 6.500A6.500 6.500 0 1 1 3.500 10M4.200 3v3.800H8',
  copy: 'M7 6.500h9.500v10H7zM13 6.500v-3H3.500v10H7',
  trash: 'M4 5.500h12M8 5.500v-2h4v2M5.500 5.500l.7 11h7.600l.7-11M8.500 8.500v5M11.500 8.500v5',
  extract: 'M11 3.500H4.500v13h11V12M10 10l6.500-6.500M12.500 3.500h4v4',
  pages: 'M6.500 3.500h10v10h-10zM13.500 13.500v3h-10v-10h3',
  bookmark: 'M5.500 3.500h9v13L10 13l-4.500 3.500z',
  note: 'M3.500 4h13v9.500H10L6.500 17v-3.500h-3z',
  summary: 'M4.500 3h11v14h-11zM7 6.500h.01M9.500 6.500H13M7 10h.01M9.500 10H13M7 13.500h.01M9.500 13.500H13',
  blackOut: 'M3 4.500h14M3 15.500h9M3 8h14v4H3zM3.500 10h13',
  cover: 'M3 5.500h5M14.500 5.500H17M3 14.500h14M3 8.500h14v3.500H3z',
  update: 'M10 3v9.500M6 8.500l4 4 4-4M4 16.500h12',
  timer: 'M10 4.500a6 6 0 1 1 0 12 6 6 0 0 1 0-12M10 4.500v-2M8 2.500h4M10 7.500v3.300l2.200 1.300',
  cup: 'M4 7.500h9.500V12a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM13.500 9H15a1.700 1.700 0 0 1 0 3.400h-1.500M7 2.800v2M10.500 2.800v2',
  combine: 'M4 3.500h7v5M4 3.500v9h4.500M8.500 8.500h7.500v8H8.500z',
  speaker: 'M3.500 8v4h2.700L10 15.500v-11L6.200 8zM12.500 7.800a3.200 3.200 0 0 1 0 4.400M14.800 5.500a6.400 6.400 0 0 1 0 9',
  play: 'M6.500 4 15.500 10l-9 6z',
  pause: 'M7 4.500v11M13 4.500v11',
  stop: 'M5.500 5.500h9v9h-9z',
  nextSentence: 'm7.500 5 5 5-5 5',
  previousSentence: 'm12.500 5-5 5 5 5',
  nextParagraph: 'm4.500 5 5 5-5 5M10.500 5l5 5-5 5',
  previousParagraph: 'm15.500 5-5 5 5 5M9.500 5l-5 5 5 5',
  pin: 'M7 3.500h6M8 3.500 7.500 9 5 11.500h10L12.500 9 12 3.500M10 11.500v5',
  grip: 'M7.500 5h.01M12.500 5h.01M7.500 10h.01M12.500 10h.01M7.500 15h.01M12.500 15h.01',
  grid: 'M3.500 3.500h5.500V9H3.500zM11 3.500h5.500V9H11zM3.500 11H9v5.500H3.500zM11 11h5.500v5.500H11z',
  list: 'M3.500 5.500h.01M7 5.500h9.500M3.500 10h.01M7 10h9.500M3.500 14.500h.01M7 14.500h9.500',
  settings: 'M3 6h6M13.500 6H17M3 14h3.500M11 14h6M11.300 3.800a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400M8.700 11.800a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400',
  keyboard: 'M2.500 5h15v10h-15zM5.500 8h.01M8.500 8h.01M11.500 8h.01M14.500 8h.01M6.500 12h7',
  reopen: 'M4.500 6.500A6.500 6.500 0 1 1 3.500 10M4.200 3v3.800H8M10 6.800V10l2.300 1.500',
  split: 'M3 4h14v12H3zM10 4v12',
  theme: 'M10 3.500a6.500 6.500 0 1 0 0 13c1.300 0 1.500-1 1-1.800-.6-1 0-2 1.200-2h1.800c1.500 0 2.500-1 2.500-2.700 0-3.600-3-6.500-6.500-6.500M6.800 9.500h.01M9 6.800h.01M12.500 7.300h.01',
  folder: 'M3 4.500h5l1.700 2H17v9H3z',
  file: 'M5 3h7l3.500 3.500V17H5zM12 3v3.500h3.500',
};
const DOTS = new Set(['more', 'grip']);

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', PATHS[name]);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', DOTS.has(name) ? '2.6' : '1.5');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

export function fillIcons(root = document) {
  for (const element of root.querySelectorAll('[data-icon]')) {
    element.prepend(icon(element.dataset.icon));
    element.removeAttribute('data-icon');
  }
}
