/**
 * Every console screen, in a real browser.
 *
 * `admin-render.js` checks ten hand-picked screens for the things that were
 * once broken there. This is the opposite: it walks the whole registry —
 * every model's list, add, change, history and delete URL — at three widths
 * and reports what the browser computed.
 *
 * It exists because the console is ninety-odd screens and the defects that
 * survived a green `admin-render` were all on the screens nobody had listed:
 * an inline table wider than its card, a form control hanging past its row, a
 * heading painted white on white.
 *
 *   · status            — anything that is not 200
 *   · docOverflow       — the document itself scrolls sideways
 *   · controlOverflow   — an input, select or textarea crosses its form row
 *   · clippedTable      — a table wider than a container that hides overflow,
 *                         so columns are unreachable rather than scrollable
 *   · clippedText       — text cut off with no ellipsis and no scroll
 *   · contrast          — body text under WCAG AA for its size
 *   · tinyTarget        — a link or button under 24x24 CSS px (WCAG 2.2 AA)
 *   · h1UnderBar        — the page heading starts underneath the fixed bar
 *
 * Usage:
 *   python manage.py runserver 8010                 # backend/, data seeded
 *   node screens.js                                 # ADMIN_BASE / ADMIN_USER /
 *                                                   # ADMIN_PASSWORD / CHROME_PATH
 *
 * Writes `screens-report.json` next to itself. Exit code is 1 when anything
 * was found, so it can gate a pipeline.
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const BASE = (process.env.ADMIN_BASE || 'http://127.0.0.1:8010').replace(/\/$/, '');
const USER = process.env.ADMIN_USER || 'admin';
const PASSWORD = process.env.ADMIN_PASSWORD || 'admin12345';
const WIDTHS = [1440, 1024, 390];
const REPORT = path.join(__dirname, 'screens-report.json');
// Below WCAG AA a reader is squinting; the check is not a style opinion.
const AA_TEXT = 4.5;
const MIN_TARGET = 24;

/** The palette the console draws on, for the contrast maths. */
const SURFACES = ['#ffffff', '#f6f7fb', '#fbfbfe', '#0e1729'];

function luminance(hex) {
  const v = hex.replace('#', '');
  const parts = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  const f = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * f(parts[0]) + 0.7152 * f(parts[1]) + 0.0722 * f(parts[2]);
}

function contrast(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** Ask the admin for its registry, so the list cannot drift from the product. */
async function screens() {
  const listed = process.env.SCREENS_FILE;
  if (listed) return JSON.parse(fs.readFileSync(listed, 'utf8'));
  throw new Error(
    'Set SCREENS_FILE to a JSON array of {label, url} entries.\n' +
      'Generate it with:\n\n' +
      '  cd backend && ../.venv-django/bin/python manage.py shell -c "\n' +
      '    from django.contrib import admin; import json\n' +
      '    out=[]\n' +
      '    for m,ma in admin.site._registry.items():\n' +
      '        b=f\'/admin/{m._meta.app_label}/{m._meta.model_name}/\'\n' +
      '        out.append({\'label\':m._meta.label_lower,\'url\':b})\n' +
      '    print(json.dumps(out))" > /tmp/screens.json'
  );
}

/** Runs in the page: everything the browser can see, measured. */
function audit(LIMITS) {
  const MIN_TARGET = LIMITS.minTarget;
  const issues = [];
  const root = document.documentElement;
  const bar = document.querySelector('#header');
  const barBottom = bar ? bar.getBoundingClientRect().bottom : 0;
  const surfaces = ['#ffffff', '#f6f7fb', '#fbfbfe', '#0e1729'];

  if (root.scrollWidth > root.clientWidth + 2) {
    issues.push({ kind: 'docOverflow', msg: `${root.scrollWidth} > ${root.clientWidth}` });
  }

  const h1 = document.querySelector('#content h1');
  if (h1) {
    const r = h1.getBoundingClientRect();
    if (r.height && r.top < barBottom - 1) {
      issues.push({ kind: 'h1UnderBar', msg: `h1 top ${Math.round(r.top)} < bar ${Math.round(barBottom)}` });
    }
  }

  const seen = new Set();
  const push = (i) => {
    const k = i.kind + i.msg;
    if (!seen.has(k)) {
      seen.add(k);
      issues.push(i);
    }
  };

  for (const el of document.querySelectorAll('#content *, .ss-topbar-main *')) {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    if (el.closest('.visually-hidden, [hidden], [aria-hidden="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    const tag = el.tagName.toLowerCase();
    const name = `${tag}.${String(el.className || '').slice(0, 24)}`;

    // A control that crosses the right edge of its own form row.
    if (/^(input|select|textarea)$/.test(tag) && el.type !== 'checkbox' && el.type !== 'radio') {
      const row = el.closest('.form-row');
      if (row) {
        const over = r.right - row.getBoundingClientRect().right;
        if (over > 2) push({ kind: 'controlOverflow', msg: `${name} ${Math.round(over)}px past its row` });
      }
    }

    // A table hidden by an ancestor that clips rather than scrolls.
    if (tag === 'table') {
      let n = el.parentElement;
      while (n && n !== document.body) {
        const nc = getComputedStyle(n);
        if (nc.overflowX === 'hidden' && el.offsetWidth > n.clientWidth + 2) {
          push({
            kind: 'clippedTable',
            msg: `${name || 'table'} ${el.offsetWidth}px in ${n.clientWidth}px ${n.tagName.toLowerCase()}.${String(n.className).slice(0, 20)}`
          });
          break;
        }
        n = n.parentElement;
      }
    }

    if (/^(a|button|summary)$/.test(tag)) {
      if (r.width < MIN_TARGET || r.height < MIN_TARGET) {
        const label = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24);
        if (label) push({ kind: 'tinyTarget', msg: `${name} "${label}" ${Math.round(r.width)}x${Math.round(r.height)}` });
      }
    }

    // Text: clipping and contrast.
    const own = [...el.childNodes]
      .filter((n) => n.nodeType === 3 && n.textContent.trim())
      .map((n) => n.textContent.trim())
      .join(' ');
    if (own) {
      if (cs.overflow === 'hidden' && cs.textOverflow !== 'ellipsis' && el.scrollHeight > el.clientHeight + 4) {
        push({ kind: 'clippedText', msg: `${name} h=${el.clientHeight} sh=${el.scrollHeight}` });
      }
    }
  }

  return { issues, surfaces };
}

(async () => {
  const list = await screens();
  const launch = {
    executablePath: process.env.CHROME_PATH,
    headless: 'shell',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    ...(process.env.CHROME_PATH ? {} : { channel: 'chrome' })
  };
  const browser = await puppeteer.launch(launch);
  const page = await browser.newPage();
  await page.setCacheEnabled(false);

  await page.goto(`${BASE}/admin/login/`, { waitUntil: 'networkidle0' });
  await page.type('#id_username', USER);
  await page.type('#id_password', PASSWORD);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('input[type=submit]')]);

  const report = [];
  for (const screen of list) {
    for (const width of WIDTHS) {
      await page.setViewport({ width, height: 900 });
      let status = 0;
      try {
        const res = await page.goto(BASE + screen.url, { waitUntil: 'networkidle0', timeout: 25000 });
        status = res ? res.status() : 0;
      } catch (err) {
        status = -1;
      }
      if (status !== 200) {
        report.push({ ...screen, width, issues: [{ kind: 'status', msg: String(status) }] });
        continue;
      }
      const { issues } = await page.evaluate(audit, { minTarget: MIN_TARGET });
      // Contrast needs the computed colour, which only the Node side can score.
      const contrastIssues = await page.evaluate((surfaces) => {
        const parse = (s) => (s.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number);
        const out = [];
        for (const el of document.querySelectorAll('#content *')) {
          if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
          if (el.closest('.visually-hidden, [hidden]')) continue;
          const txt = [...el.childNodes]
            .filter((n) => n.nodeType === 3 && n.textContent.trim().length > 1)
            .map((n) => n.textContent.trim())
            .join(' ');
          if (!txt) continue;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          const cs = getComputedStyle(el);
          const fg = parse(cs.color);
          if (fg.length < 3) continue;
          // The nearest ancestor with an opaque background is what it lands on.
          let bg = [255, 255, 255];
          let n = el;
          while (n) {
            const c = getComputedStyle(n).backgroundColor;
            const m = c.match(/rgba?\(([^)]+)\)/);
            if (m) {
              const p = m[1].split(',').map(Number);
              if ((p[3] === undefined ? 1 : p[3]) > 0.85) {
                bg = p.slice(0, 3);
                break;
              }
            }
            n = n.parentElement;
          }
          const hex = (a) => '#' + a.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
          out.push({
            text: txt.slice(0, 30),
            cls: String(el.className || '').slice(0, 26),
            fg: hex(fg),
            bg: hex(bg),
            size: parseFloat(cs.fontSize),
            bold: parseInt(cs.fontWeight, 10) >= 600
          });
        }
        return out;
      }, SURFACES);

      for (const c of contrastIssues) {
        const ratio = contrast(c.fg, c.bg);
        const need = c.size >= 24 || (c.size >= 18.66 && c.bold) ? 3 : AA_TEXT;
        if (ratio < need - 0.05) {
          issues.push({
            kind: 'contrast',
            msg: `"${c.text}" ${ratio.toFixed(2)}:1 / ${need} (${c.fg} on ${c.bg}, ${c.size}px)`
          });
        }
      }

      if (issues.length) report.push({ ...screen, width, issues });
      process.stdout.write('.');
    }
  }
  await browser.close();
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 1));

  const byKind = {};
  for (const r of report) for (const i of r.issues) byKind[i.kind] = (byKind[i.kind] || 0) + 1;
  console.log(`\n${report.length} screens with findings of ${list.length * WIDTHS.length} renders`);
  console.log(JSON.stringify(byKind, null, 1));
  console.log(`report: ${REPORT}`);
  process.exit(Object.keys(byKind).length ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
