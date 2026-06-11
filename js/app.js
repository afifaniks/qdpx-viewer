let projectName = '';
let codesFlat = new Map();   // guid -> {guid, name, colorAttr, path, children, solid, bg}
let codeTree = [];
let sources = [];            // {guid, name, text, selections, segments}
let codingCounts = new Map();
let enabledCodes = new Map(); // guid -> bool (default true)
let focusedCodes = new Set();  // codes to spotlight with a background highlight
let currentSource = null;

// ---------- helpers ----------
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function normalizeQuotes(s) {
  return s.replace(/[‘’ʼ′]/g, "'").replace(/[“”″]/g, '"');
}
function isBlackOrEmpty(c) {
  if (!c) return true;
  const v = c.toLowerCase().replace('#', '');
  return v === '000' || v === '000000' || v === '';
}
function hexToRgb(hex) {
  hex = hex.replace('#', '');
  if (hex.length === 3) hex = hex.split('').map(ch => ch + ch).join('');
  const num = parseInt(hex, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

// Resolve a PlainTextSelection's character range against the (possibly edited)
// source text by searching for its literal quoted text first, then a
// whitespace/quote-normalized regex, then falling back to stored offsets.
function resolveRange(text, sel) {
  const { name, start, end } = sel;
  if (name) {
    let from = 0, idx, best = -1, bestDist = Infinity;
    while ((idx = text.indexOf(name, from)) !== -1) {
      const dist = Math.abs(idx - start);
      if (dist < bestDist) { bestDist = dist; best = idx; }
      from = idx + 1;
    }
    if (best !== -1) return { start: best, end: best + name.length, approx: false };

    const normName = normalizeQuotes(name).trim();
    if (normName) {
      const parts = normName.split(/\s+/).map(escapeRegExp);
      const pattern = new RegExp(parts.join('\\s+'));
      const normText = normalizeQuotes(text);
      const m = normText.match(pattern);
      if (m) return { start: m.index, end: m.index + m[0].length, approx: false };
    }
  }
  const s = Math.max(0, Math.min(start, text.length));
  const e = Math.max(s, Math.min(end, text.length));
  return { start: s, end: e, approx: true };
}

// Assign each range a vertical "track" (0, 1, 2, ...) so overlapping codes
// stack as separate underlines instead of colliding. Returns the number of
// tracks used (the max simultaneous overlap in this document).
function assignTracks(ranges) {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const trackEnds = [];
  sorted.forEach(r => {
    let track = trackEnds.findIndex(end => end <= r.start);
    if (track === -1) { track = trackEnds.length; trackEnds.push(r.end); }
    else { trackEnds[track] = r.end; }
    r.track = track;
  });
  return trackEnds.length;
}

function getContrastColor(colorStr) {
  let r, g, b;
  if (colorStr.startsWith('#')) {
    ({ r, g, b } = hexToRgb(colorStr));
  } else {
    const m = colorStr.match(/hsl\(([\d.]+),\s*([\d.]+)%,\s*([\d.]+)%\)/);
    if (m) return parseFloat(m[3]) > 55 ? '#000' : '#fff';
    return '#fff';
  }
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#000' : '#fff';
}

function buildSegments(textLength, ranges) {
  const valid = ranges.filter(r => r.end > r.start);
  const pointsSet = new Set([0, textLength]);
  valid.forEach(r => { pointsSet.add(r.start); pointsSet.add(r.end); });
  const points = Array.from(pointsSet).filter(p => p >= 0 && p <= textLength).sort((a, b) => a - b);
  const segments = [];
  for (let i = 0; i < points.length - 1; i++) {
    const s = points[i], e = points[i + 1];
    if (s >= e) continue;
    const active = valid.filter(r => r.start <= s && r.end >= e);
    segments.push({ start: s, end: e, ranges: active });
  }
  return segments;
}

// ---------- parsing ----------
function parseCodeChildren(parentEl, parentPath) {
  const result = [];
  for (const el of Array.from(parentEl.children)) {
    if (el.tagName !== 'Code') continue;
    const guid = el.getAttribute('guid');
    const name = el.getAttribute('name') || '(unnamed)';
    const colorAttr = el.getAttribute('color');
    const path = parentPath ? parentPath + ' › ' + name : name;
    const node = { guid, name, colorAttr, path, children: [] };
    codesFlat.set(guid, node);
    node.children = parseCodeChildren(el, path);
    result.push(node);
  }
  return result;
}

function assignColors() {
  let colorIdx = 0;
  for (const code of codesFlat.values()) {
    if (isBlackOrEmpty(code.colorAttr)) {
      const hue = (colorIdx * 137.508) % 360;
      code.solid = `hsl(${hue}, 65%, 42%)`;
      code.bg = `hsla(${hue}, 85%, 60%, 0.55)`;
      colorIdx++;
    } else {
      const { r, g, b } = hexToRgb(code.colorAttr);
      code.solid = code.colorAttr;
      code.bg = `rgba(${r}, ${g}, ${b}, 0.5)`;
    }
  }
}

async function loadQdpx(file) {
  try {
    const buf = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);

    let qdeFile = (zip.file(/\.qde$/i) || [])[0];
    if (!qdeFile) qdeFile = zip.file('project.qde');
    if (!qdeFile) throw new Error('No project.qde found inside this file.');
    const qdeText = await qdeFile.async('string');

    const xml = new DOMParser().parseFromString(qdeText, 'application/xml');
    if (xml.getElementsByTagName('parsererror').length) {
      throw new Error('Could not parse project.qde as XML.');
    }

    projectName = xml.documentElement.getAttribute('name') || file.name;

    codesFlat = new Map();
    const codesRoot = xml.getElementsByTagName('Codes')[0];
    codeTree = codesRoot ? parseCodeChildren(codesRoot, '') : [];
    assignColors();

    sources = [];
    const tsEls = xml.getElementsByTagName('TextSource');
    for (const tsEl of tsEls) {
      const guid = tsEl.getAttribute('guid');
      const name = tsEl.getAttribute('name') || guid;
      const plainTextPath = tsEl.getAttribute('plainTextPath') || '';
      const fileName = plainTextPath.replace(/^internal:\/\//, '');

      let textFile = zip.file('sources/' + fileName);
      if (!textFile && fileName) {
        const matches = zip.file(new RegExp(escapeRegExp(fileName) + '$'));
        textFile = matches && matches[0];
      }
      const text = textFile ? await textFile.async('string') : '';

      const selections = [];
      for (const selEl of tsEl.getElementsByTagName('PlainTextSelection')) {
        const sName = selEl.getAttribute('name') || '';
        const start = parseInt(selEl.getAttribute('startPosition'), 10) || 0;
        const end = parseInt(selEl.getAttribute('endPosition'), 10) || 0;
        const codeGuids = [];
        for (const refEl of selEl.getElementsByTagName('CodeRef')) {
          codeGuids.push(refEl.getAttribute('targetGUID'));
        }
        if (codeGuids.length) selections.push({ name: sName, start, end, codeGuids });
      }
      sources.push({ guid, name, text, selections, segments: [], maxTracks: 0 });
    }

    codingCounts = new Map();
    sources.forEach(src => {
      const ranges = [];
      src.selections.forEach(sel => {
        const r = resolveRange(src.text, sel);
        if (r.end <= r.start) return;
        sel.codeGuids.forEach(cg => {
          ranges.push({ start: r.start, end: r.end, codeGuid: cg, approx: r.approx, selName: sel.name });
          codingCounts.set(cg, (codingCounts.get(cg) || 0) + 1);
        });
      });
      src.maxTracks = assignTracks(ranges);
      src.segments = buildSegments(src.text.length, ranges);
    });

    enabledCodes = new Map();
    currentSource = sources[0] || null;

    document.querySelector('#dropzone').classList.add('hidden');
    document.querySelector('.main').classList.remove('hidden');

    renderHeader();
    renderSourceList();
    renderCodeTree();
    renderDocument(currentSource);
  } catch (err) {
    alert('Could not open this file:\n' + err.message);
    console.error(err);
  }
}

// ---------- rendering ----------
function renderHeader() {
  document.getElementById('projectName').textContent = projectName;
  const totalCodings = Array.from(codingCounts.values()).reduce((a, b) => a + b, 0);
  document.getElementById('projectStats').textContent =
    `${sources.length} document${sources.length === 1 ? '' : 's'} · ${codesFlat.size} codes · ${totalCodings} coded segments`;
}

function renderSourceList() {
  const ul = document.getElementById('sourceList');
  ul.innerHTML = '';
  sources.forEach(src => {
    const li = document.createElement('li');
    li.textContent = src.name;
    if (src === currentSource) li.classList.add('active');
    li.addEventListener('click', () => {
      currentSource = src;
      renderSourceList();
      renderDocument(currentSource);
    });
    ul.appendChild(li);
  });
}

function renderDocument(source, scrollToCode) {
  const titleEl = document.getElementById('docTitle');
  const container = document.getElementById('docContent');
  container.innerHTML = '';
  if (!source) { titleEl.textContent = ''; return; }
  titleEl.textContent = source.name;
  container.style.lineHeight = (2.0 + (source.maxTracks || 0) * 0.45) + 'em';

  const text = source.text;
  let scrollTarget = null;
  source.segments.forEach(seg => {
    const segText = text.slice(seg.start, seg.end);
    const visible = seg.ranges.filter(r => enabledCodes.get(r.codeGuid) !== false);
    if (visible.length === 0) {
      container.appendChild(document.createTextNode(segText));
      return;
    }
    const sorted = [...visible].sort((a, b) => a.track - b.track);
    const focused = visible.filter(r => focusedCodes.has(r.codeGuid));

    const span = document.createElement('span');
    span.className = 'hl';
    span.textContent = segText;
    span.style.boxShadow = sorted
      .map(r => `0 ${(r.track + 1) * 4}px 0 0 ${codesFlat.get(r.codeGuid).solid}`)
      .join(', ');
    if (focused.length > 0) {
      span.classList.add('focused');
      span.style.background = codesFlat.get(focused[0].codeGuid).bg;
    }
    span.addEventListener('click', e => { e.stopPropagation(); showPopup(visible, e.pageX, e.pageY); });
    container.appendChild(span);

    if (scrollToCode && !scrollTarget && visible.some(r => r.codeGuid === scrollToCode)) {
      scrollTarget = span;
    }

    sorted.forEach(r => {
      if (r.end === seg.end) container.appendChild(makeChip(r));
    });
  });

  if (scrollTarget) scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function makeChip(range) {
  const code = codesFlat.get(range.codeGuid);
  const chip = document.createElement('span');
  chip.className = 'tag' + (range.approx ? ' approx' : '');
  if (focusedCodes.has(range.codeGuid)) chip.classList.add('active');
  chip.textContent = (code ? code.name : range.codeGuid) + (range.approx ? ' ≈' : '');
  chip.style.background = code ? code.solid : '#999';
  chip.style.color = code ? getContrastColor(code.solid) : '#fff';
  chip.title = (code ? code.path : range.codeGuid) + (range.approx ? ' — position approximate' : '')
    + ' (click to highlight all passages with this label)';
  chip.addEventListener('click', e => { e.stopPropagation(); toggleFocus(range.codeGuid); });
  return chip;
}

// Toggle the "spotlight" highlight for every passage coded with this label
// (in the current document), like clicking a highlighter switch on/off.
function toggleFocus(guid) {
  let scrollTo = null;
  if (focusedCodes.has(guid)) {
    focusedCodes.delete(guid);
  } else {
    focusedCodes.add(guid);
    scrollTo = guid;
  }
  renderCodeTree();
  renderDocument(currentSource, scrollTo);
}

function showPopup(ranges, x, y) {
  const popup = document.getElementById('popup');
  popup.innerHTML = '';
  const seen = new Set();
  ranges.forEach(r => {
    if (seen.has(r.codeGuid)) return;
    seen.add(r.codeGuid);
    const code = codesFlat.get(r.codeGuid);
    const item = document.createElement('div');
    item.className = 'popup-item';
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = code ? code.solid : '#999';
    item.appendChild(swatch);
    const text = document.createElement('span');
    text.textContent = code ? code.path : r.codeGuid;
    item.appendChild(text);
    popup.appendChild(item);
    if (r.approx) {
      const note = document.createElement('div');
      note.className = 'popup-note';
      note.textContent = 'Position approximate — source text may have changed since coding.';
      popup.appendChild(note);
    }
  });
  popup.style.left = x + 'px';
  popup.style.top = y + 'px';
  popup.style.display = 'block';
}

function renderCodeTree() {
  const container = document.getElementById('codeTree');
  container.innerHTML = '';
  const ul = document.createElement('ul');
  ul.className = 'code-tree-root';
  codeTree.forEach(node => ul.appendChild(buildTreeNode(node)));
  container.appendChild(ul);
}

function buildTreeNode(node) {
  const count = codingCounts.get(node.guid) || 0;
  const li = document.createElement('li');
  if (node.children.length === 0) {
    li.appendChild(makeCodeLabel(node, count));
  } else {
    const details = document.createElement('details');
    details.open = true;
    const summary = document.createElement('summary');
    summary.appendChild(makeCodeLabel(node, count));
    details.appendChild(summary);
    const ul = document.createElement('ul');
    node.children.forEach(c => ul.appendChild(buildTreeNode(c)));
    details.appendChild(ul);
    li.appendChild(details);
  }
  return li;
}

function makeCodeLabel(node, count) {
  const label = document.createElement('label');
  label.className = 'code-label';
  if (focusedCodes.has(node.guid)) {
    label.classList.add('focused');
    label.style.background = node.bg;
  }

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = enabledCodes.get(node.guid) !== false;
  checkbox.addEventListener('click', e => e.stopPropagation());
  checkbox.addEventListener('change', () => {
    setEnabledCascade(node, checkbox.checked);
    renderCodeTree();
    renderDocument(currentSource);
  });
  label.appendChild(checkbox);

  const swatch = document.createElement('span');
  swatch.className = 'swatch';
  swatch.style.background = node.solid;
  label.appendChild(swatch);

  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = node.name;
  name.title = 'Click to highlight all passages coded with this label';
  name.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    toggleFocus(node.guid);
  });
  label.appendChild(name);

  if (count) {
    const countEl = document.createElement('span');
    countEl.className = 'count';
    countEl.textContent = `(${count})`;
    label.appendChild(countEl);
  }
  return label;
}

function setEnabledCascade(node, val) {
  enabledCodes.set(node.guid, val);
  node.children.forEach(c => setEnabledCascade(c, val));
}

document.addEventListener('click', () => { document.getElementById('popup').style.display = 'none'; });

document.getElementById('selectAllBtn').addEventListener('click', () => {
  codeTree.forEach(n => setEnabledCascade(n, true));
  renderCodeTree();
  renderDocument(currentSource);
});
document.getElementById('selectNoneBtn').addEventListener('click', () => {
  codeTree.forEach(n => setEnabledCascade(n, false));
  renderCodeTree();
  renderDocument(currentSource);
});
document.getElementById('clearFocusBtn').addEventListener('click', () => {
  focusedCodes.clear();
  renderCodeTree();
  renderDocument(currentSource);
});

// ---------- file loading ----------
function wireFileInput(el) {
  el.addEventListener('change', e => { if (e.target.files[0]) loadQdpx(e.target.files[0]); });
}
wireFileInput(document.getElementById('fileInput'));
wireFileInput(document.getElementById('fileInput2'));

window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => {
  e.preventDefault();
  if (e.dataTransfer.files[0]) loadQdpx(e.dataTransfer.files[0]);
});
