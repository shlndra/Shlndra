// The three smaller cards of the commit tracker: streaks, the last 31 days, and stats.
// commit-calendar.mjs collects the numbers and saves the pictures.

import { COLORS, FONT, REDUCED_MOTION, plural, round, shortDate } from "./style.mjs";

const card = (width, height, title, css, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="t" ${FONT}><title id="t">${title}</title><style>${css}${REDUCED_MOTION}</style><rect width="${width}" height="${height}" rx="5" fill="${COLORS.card}"/>${body}</svg>`;

// ---------- streaks ----------

const nextDay = (iso) => new Date(Date.parse(iso) + 86_400_000).toISOString().slice(0, 10);

// Groups the active days into runs of days in a row.
export function findStreaks(history, today) {
  const dates = Object.keys(history).filter((d) => history[d] > 0 && d <= today).sort();
  const runs = [];
  for (const date of dates) {
    const run = runs.at(-1);
    if (run && nextDay(run.end) === date) {
      run.end = date;
      run.length += 1;
    } else {
      runs.push({ start: date, end: date, length: 1 });
    }
  }
  const last = runs.at(-1);
  const stillGoing = last && (last.end === today || nextDay(last.end) === today); // today may not have a commit yet
  return {
    total: dates.reduce((sum, d) => sum + history[d], 0),
    first: dates[0],
    current: stillGoing ? last : null,
    longest: runs.reduce((top, run) => (!top || run.length >= top.length ? run : top), null),
  };
}

export function drawStreak(history, today) {
  const { total, first, current, longest } = findStreaks(history, today);
  const day = (iso) => (iso.slice(0, 4) === today.slice(0, 4) ? shortDate(iso) : `${shortDate(iso)} ${iso.slice(0, 4)}`);
  const range = (run) => (run.length === 1 ? day(run.start) : `${day(run.start)} to ${day(run.end)}`);

  const column = (x, number, label, dates) =>
    `<text x="${x}" y="86" font-size="38" font-weight="700" fill="${COLORS.title}">${number}</text><text x="${x}" y="119" font-size="17" fill="${COLORS.title}">${label}</text><text x="${x}" y="145" font-size="14" fill="${COLORS.text}">${dates}</text>`;
  const line = (x) => `<path d="M${x} 36V160" stroke="${COLORS.muted}" stroke-opacity=".7"/>`;

  const flame = `<g transform="translate(320 33)"><g class="flame"><path fill="${COLORS.title}" d="M1-17C2-9 12-6 12 4A12 12 0 0 1-12 4C-12-2-8-5-7-10-5-8-4-6-3-4-1-8-2-13 1-17Z"/><path fill="${COLORS.number}" d="M1-1C2 3 6 4 6 9A6 6 0 0 1-6 9C-6 6-4 5-3 2-2 3-1 4-1 5 0 3 0 1 1-1Z"/></g></g>`;
  const middle = `${flame}<path d="M340 41A43 43 0 1 1 300 41" fill="none" stroke="${COLORS.title}" stroke-width="6" stroke-linecap="round"/><text x="320" y="91" font-size="33" font-weight="700" fill="${COLORS.number}">${current?.length ?? 0}</text><text x="320" y="149" font-size="17" font-weight="700" fill="${COLORS.number}">Current streak</text><text x="320" y="173" font-size="14" fill="${COLORS.text}">${current ? range(current) : "Starts with the next commit"}</text>`;

  const css = ".flame{transform-origin:0 16px;animation:flame 1.6s ease-in-out infinite}@keyframes flame{0%,100%{transform:scale(1)}50%{transform:scale(.95,1.14)}}";
  const title = `${plural(total, "contribution")} in total, current streak ${plural(current?.length ?? 0, "day")}, longest streak ${plural(longest?.length ?? 0, "day")}`;
  return card(640, 196, title, css, `<g text-anchor="middle">${column(107, total, "Total contributions", first ? `Since ${day(first)}` : "")}${middle}${column(533, longest?.length ?? 0, "Longest streak", longest ? range(longest) : "")}</g>${line(213)}${line(427)}`);
}

// ---------- last 31 days ----------

// A smooth line through the points that never dips below the lowest one.
function smoothLine(points) {
  const gap = points[1][0] - points[0][0];
  const slope = points.slice(1).map(([, y], i) => (y - points[i][1]) / gap);
  const lean = points.map((_, i) => {
    const [before, after] = [slope[i - 1] ?? slope[i], slope[i] ?? slope[i - 1]];
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  return points.slice(1).reduce((path, [x, y], i) => {
    const [px, py] = points[i];
    return `${path}C${round(px + gap / 3)} ${round(py + (lean[i] * gap) / 3)} ${round(x - gap / 3)} ${round(y - (lean[i + 1] * gap) / 3)} ${x} ${y}`;
  }, `M${points[0].join(" ")}`);
}

export function drawMonth(days) {
  const month = days.slice(-31);
  const total = month.reduce((sum, d) => sum + d.count, 0);
  const most = Math.max(...month.map((d) => d.count));
  const step = [1, 2, 5, 10, 20, 50, 100, 200].find((s) => most / s <= 5) ?? 500; // at most 5 lines above zero
  const top = Math.max(step, Math.ceil(most / step) * step);
  const [left, right, ceiling, floor] = [38, 618, 62, 206];
  const x = (i) => round(left + (i * (right - left)) / (month.length - 1));
  const y = (count) => round(floor - (count / top) * (floor - ceiling));
  const points = month.map((d, i) => [x(i), y(d.count)]);
  const path = smoothLine(points);

  const grid = Array.from({ length: top / step + 1 }, (_, i) => i * step)
    .map((n) => `<path d="M${left} ${y(n)}H${right}" stroke="${COLORS.muted}" stroke-opacity=".28"/><text x="${left - 9}" y="${y(n) + 4}" font-size="12" text-anchor="end" fill="${COLORS.muted}">${n}</text>`)
    .join("");
  const dates = month
    .map((d, i) => ((month.length - 1 - i) % 5 === 0 ? `<text x="${x(i)}" y="229" font-size="12" text-anchor="${i === month.length - 1 ? "end" : "middle"}" fill="${COLORS.text}">${shortDate(d.date)}</text>` : ""))
    .join("");
  const dots = points.map(([px, py]) => `<circle cx="${px}" cy="${py}" r="3.2"/>`).join("");
  const peak = month.findLastIndex((d) => d.count === most);
  const peakLabel = most > 0
    ? `<text x="${Math.min(points[peak][0], right - 8)}" y="${points[peak][1] - 9}" font-size="13" font-weight="700" text-anchor="middle" fill="${COLORS.number}" stroke="${COLORS.card}" stroke-width="6" paint-order="stroke">${most}</text>`
    : "";
  // A light that runs along the line. It stays hidden where animation is not supported.
  const runner = `<circle class="moving" r="6" fill="#fff" fill-opacity=".85" opacity="0"><set attributeName="opacity" to="1"/><animateMotion dur="9s" repeatCount="indefinite" path="${path}"/></circle>`;

  const heading = `<text x="18" y="30" font-size="16" font-weight="600" fill="${COLORS.title}">Daily activity</text><text x="${right}" y="30" font-size="13" text-anchor="end" fill="${COLORS.text}"><tspan fill="${COLORS.number}" font-weight="700">${total}</tspan> ${total === 1 ? "contribution" : "contributions"} in the last 31 days</text>`;
  const area = `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${COLORS.title}" stop-opacity=".45"/><stop offset="1" stop-color="${COLORS.title}" stop-opacity=".04"/></linearGradient></defs><path fill="url(#g)" d="${path}V${floor}H${left}z"/>`;
  return card(640, 244, `Line graph of ${plural(total, "contribution")} in the last 31 days, with a peak of ${most}`, "", `${heading}${grid}${area}<path d="${path}" fill="none" stroke="${COLORS.title}" stroke-width="3" stroke-linejoin="round"/><g fill="${COLORS.number}">${dots}</g>${runner}${peakLabel}${dates}`);
}

// ---------- stats ----------

const ICONS = {
  day: '<rect x="1" y="1" width="14" height="14" rx="3"/><path d="M5 8.2 7.2 10.4 11.2 6"/>',
  star: '<path d="m8 1.2 2.1 4.4 4.8.6-3.5 3.3.9 4.8L8 12l-4.3 2.3.9-4.8L1.1 6.2l4.8-.6z"/>',
  pull: '<circle cx="4" cy="3.6" r="2.1"/><circle cx="4" cy="12.4" r="2.1"/><circle cx="12" cy="12.4" r="2.1"/><path d="M4 5.7v4.6M12 10.3V6.4a2 2 0 0 0-2-2H8"/>',
  issue: '<circle cx="8" cy="8" r="6.6"/><circle cx="8" cy="8" r="1"/>',
  repo: '<path d="M13.4 14.6H4.6a2 2 0 0 1 0-3.8h8.8V1.4H4.6a2 2 0 0 0-2 2v9.3"/>',
};

export function drawStats(days, stats) {
  const rows = [
    ["day", "Active days", days.filter((d) => d.count > 0).length],
    ["star", "Stars", stats.stars],
    ["pull", "Pull requests", stats.pullRequests],
    ["issue", "Issues", stats.issues],
    ["repo", "Repos worked on", stats.repos],
  ].map(([icon, label, value], i) => {
    const y = 74 + i * 24;
    return `<g transform="translate(30 ${y - 13})" fill="none" stroke="${COLORS.number}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[icon]}</g><text x="54" y="${y}" font-size="14" fill="${COLORS.text}">${label}</text><text x="190" y="${y}" font-size="14" font-weight="700" text-anchor="end" fill="${COLORS.text}">${value}</text>`;
  });

  // Which weekday gets the most commits.
  const perWeekday = Array.from({ length: 7 }, (_, y) => days.filter((d) => d.y === y).reduce((sum, d) => sum + d.count, 0));
  const most = Math.max(...perWeekday, 1);
  const best = perWeekday.indexOf(most);
  const bars = perWeekday.map((count, i) => {
    const height = Math.max(3, (count / most) * 88);
    const x = 218 + i * 14.5;
    return `<rect x="${x}" y="${round(158 - height)}" width="10.5" height="${round(height)}" rx="2.5" fill="${COLORS.green[i === best ? 4 : 2]}"/><text x="${x + 5.2}" y="173" font-size="10.5" text-anchor="middle" fill="${COLORS.muted}">${"SMTWTFS"[i]}</text>`;
  });
  const bestName = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"][best];
  const caption = best < 0 ? "" : `<text x="266" y="56" font-size="11.5" text-anchor="middle" fill="${COLORS.text}">Busiest on ${bestName}</text>`;

  return card(340, 200, "GitHub stats and commits by weekday", "", `<text x="30" y="40" font-size="22" fill="${COLORS.title}">Stats</text>${rows.join("")}${caption}${bars.join("")}`);
}
