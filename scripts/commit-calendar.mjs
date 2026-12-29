// Draws the commit tracker for the profile README:
//   assets/commit-snake.svg   a snake that eats the green squares of my commit calendar
//   assets/commit-3d.svg      the same year as 3D blocks
//   assets/commit-streak.svg  total, current streak and longest streak
//   assets/commit-month.svg   a line graph of the last 31 days
//   assets/commit-stats.svg   active days, stars, pull requests, issues and repos
//
// The counts come from GitHub's own calendar, private repos included. That calendar skips commits
// whose email is not linked to my account, so those are added here:
//   - unlinked-commits.json has the older ones and the private ones, as dates and counts only
//   - new ones in my public repos are looked up on every run, by my name
//
// Runs from .github/workflows/commit-calendar.yml and needs no packages.
// To try it with saved data: node scripts/commit-calendar.mjs --data saved.json

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { drawMonth, drawStats, drawStreak } from "./commit-cards.mjs";
import { COLORS, FONT, MONTHS, REDUCED_MOTION, pct, plural, round, shortDate } from "./style.mjs";

// ---------- data ----------

async function ask(query, variables) {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${process.env.GITHUB_TOKEN}`, "Content-Type": "application/json", "User-Agent": variables.login },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) throw new Error(`GitHub answered with status ${response.status}`);
  const { data, errors } = await response.json();
  if (errors?.length || !data?.user) throw new Error(errors?.[0]?.message ?? `No GitHub user called ${variables.login}`);
  return data.user;
}

async function fetchFromGitHub(login, checkedUntil) {
  const user = await ask(`query ($login: String!) {
    user(login: $login) {
      name
      pullRequests { totalCount }
      issues { totalCount }
      repositoriesContributedTo(first: 1, includeUserRepositories: true, contributionTypes: [COMMIT, ISSUE, PULL_REQUEST, REPOSITORY]) { totalCount }
      repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, orderBy: { field: PUSHED_AT, direction: DESC }) {
        nodes { name pushedAt stargazerCount }
      }
      contributionsCollection {
        contributionYears
        contributionCalendar { weeks { contributionDays { date weekday contributionCount } } }
      }
    }
  }`, { login });
  const { contributionYears, contributionCalendar } = user.contributionsCollection;
  const repos = user.repositories.nodes;
  const recentRepos = repos.filter((repo) => repo.pushedAt?.slice(0, 10) >= checkedUntil).map((repo) => repo.name);

  return {
    days: contributionCalendar.weeks.flatMap((week, x) =>
      week.contributionDays.map((day) => ({ x, y: day.weekday, date: day.date, count: day.contributionCount })),
    ),
    history: await fetchHistory(login, contributionYears),
    unlinked: await fetchUnlinked(login, user.name ?? login, recentRepos, checkedUntil),
    stats: {
      stars: repos.reduce((sum, repo) => sum + repo.stargazerCount, 0),
      pullRequests: user.pullRequests.totalCount,
      issues: user.issues.totalCount,
      repos: user.repositoriesContributedTo.totalCount,
    },
  };
}

// Counts for every day since the account was made, for the total and the streaks.
async function fetchHistory(login, years) {
  const year = (y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") {
    contributionCalendar { weeks { contributionDays { date contributionCount } } }
  }`;
  const user = await ask(`query ($login: String!) { user(login: $login) { ${years.map(year).join("\n")} } }`, { login });
  const history = {};
  for (const y of years) {
    for (const { contributionDays } of user[`y${y}`].contributionCalendar.weeks) {
      for (const day of contributionDays) if (day.date.startsWith(y)) history[day.date] = day.contributionCount;
    }
  }
  return history;
}

// New commits in my public repos that carry my name, but that GitHub has not linked to any account.
async function fetchUnlinked(login, name, repos, checkedUntil) {
  const letters = (text) => text.toLowerCase().replace(/[^\p{L}]/gu, ""); // skips spaces and invisible characters
  const found = {};
  for (const repo of repos) {
    let cursor = null;
    do {
      const user = await ask(`query ($login: String!, $repo: String!, $since: GitTimestamp!, $cursor: String) {
        user(login: $login) {
          repository(name: $repo) {
            defaultBranchRef { target { ... on Commit {
              history(first: 100, since: $since, after: $cursor) {
                pageInfo { hasNextPage endCursor }
                nodes { author { name date user { login } } }
              }
            } } }
          }
        }
      }`, { login, repo, since: `${checkedUntil}T00:00:00Z`, cursor });
      const commits = user.repository?.defaultBranchRef?.target.history;
      for (const { author } of commits?.nodes ?? []) {
        const date = author?.date?.slice(0, 10); // the day on my own clock, which is how GitHub counts too
        if (date > checkedUntil && !author.user && letters(author.name ?? "") === letters(name)) found[date] = (found[date] ?? 0) + 1;
      }
      cursor = commits?.pageInfo.hasNextPage ? commits.pageInfo.endCursor : null;
    } while (cursor);
  }
  return found;
}

function addUp(a, b) {
  const sum = { ...a };
  for (const [date, count] of Object.entries(b)) sum[date] = (sum[date] ?? 0) + count;
  return sum;
}

// Like GitHub, splits the active days into four groups of about the same size, from few commits to many.
function withLevels(days) {
  const counts = days.map((d) => d.count).filter((n) => n > 0).sort((a, b) => a - b);
  const limits = [1, 2, 3].map((quarter) => counts[Math.floor((counts.length * quarter) / 4)]);
  return days.map((d) => ({ ...d, level: d.count === 0 ? 0 : 1 + limits.filter((limit) => d.count > limit).length }));
}

function summarize(days) {
  const active = days.filter((d) => d.count > 0);
  const best = active.reduce((top, d) => (!top || d.count >= top.count ? d : top), null);
  return {
    total: active.reduce((sum, d) => sum + d.count, 0),
    activeDays: active.length,
    best,
    weeks: Math.max(...days.map((d) => d.x)) + 1,
  };
}

// One label per month, on the first week that contains the 1st.
function monthLabels(days) {
  return days
    .filter((d) => d.date.endsWith("-01"))
    .map((d) => ({ x: d.x, name: MONTHS[Number(d.date.slice(5, 7)) - 1] }));
}

// ---------- snake ----------

const SNAKE_LENGTH = 6;

// Shortest walk from the head to a goal, one square at a time, without touching the body.
function walk(from, isGoal, body, weeks) {
  const key = (x, y) => `${x},${y}`;
  const blocked = new Set(body.map((p) => key(p.x, p.y)));
  const cameFrom = new Map([[key(from.x, from.y), null]]);
  const queue = [from];
  for (const here of queue) {
    if (isGoal(here)) {
      const path = [];
      for (let p = here; p && p !== from; p = cameFrom.get(key(p.x, p.y))) path.unshift(p);
      return path;
    }
    for (const [dx, dy] of [[1, 0], [0, 1], [0, -1], [-1, 0]]) {
      const next = { x: here.x + dx, y: here.y + dy };
      const inside = next.x >= -5 && next.x <= weeks + 5 && next.y >= -1 && next.y <= 7;
      if (!inside || blocked.has(key(next.x, next.y)) || cameFrom.has(key(next.x, next.y))) continue;
      cameFrom.set(key(next.x, next.y), here);
      queue.push(next);
    }
  }
  return null;
}

// Plans the whole route: enter on the left, eat every green square, leave on the right.
function planRoute(days, weeks) {
  const food = new Map(days.filter((d) => d.level > 0).map((d) => [`${d.x},${d.y}`, d]));
  const route = [{ x: -5, y: 3 }];
  const eaten = [];
  const go = (path) => {
    for (const step of path) {
      route.push(step);
      const day = food.get(`${step.x},${step.y}`);
      if (day) {
        eaten.push({ ...day, step: route.length - 1 });
        food.delete(`${step.x},${step.y}`);
      }
    }
  };

  while (food.size > 0) {
    const head = route.at(-1);
    const body = route.slice(-SNAKE_LENGTH, -1);
    const leftmost = Math.min(...[...food.values()].map((d) => d.x));
    // Prefer close squares, but do not leave older weeks behind.
    const cost = (d) => Math.abs(d.x - head.x) + Math.abs(d.y - head.y) + 0.9 * (d.x - leftmost);
    const target = [...food.values()].sort((a, b) => cost(a) - cost(b))[0];
    const atTarget = (p) => p.x === target.x && p.y === target.y;
    go(walk(head, atTarget, body, weeks) ?? walk(head, atTarget, [], weeks));
  }
  const atExit = (p) => p.x === weeks + 5 && p.y === 3;
  go(walk(route.at(-1), atExit, route.slice(-SNAKE_LENGTH, -1), weeks) ?? []);
  return { route, eaten };
}

function drawSnake(days) {
  const { total, weeks } = summarize(days);
  const { route, eaten } = planRoute(days, weeks);
  const width = 860;
  const height = 212;
  const step = Math.min(15, 795 / weeks);
  const cell = step - 3;
  const left = 46;
  const top = 64;
  const at = (p) => [round(left + p.x * step + cell / 2), round(top + p.y * step + cell / 2)];

  const stepTime = Math.min(0.11, 40 / route.length); // busy years stay under a minute
  const duration = round(route.length * stepTime + 3);
  const when = (i) => (i * stepTime) / duration;
  const regrow = pct((route.length * stepTime + 1.5) / duration); // squares come back after the snake has left
  const css = [];

  // The snake only needs a keyframe where it turns.
  const turns = route.filter((p, i) => {
    const before = route[i - 1];
    const after = route[i + 1];
    return !before || !after || after.x - p.x !== p.x - before.x || after.y - p.y !== p.y - before.y;
  });
  const frames = turns.map((p) => {
    const [x, y] = at(p);
    return `${pct(when(route.indexOf(p)))}{transform:translate(${x}px,${y}px)}`;
  });
  const [endX, endY] = at(route.at(-1));
  css.push(`@keyframes s{${frames.join("")}100%{transform:translate(${endX}px,${endY}px)}}`);
  css.push(`.s{animation:s ${duration}s linear infinite}`);
  css.push(`.c,.b{animation-duration:${duration}s;animation-iteration-count:infinite;animation-timing-function:linear}`);

  const eatenAt = new Map(eaten.map((d, i) => [`${d.x},${d.y}`, i]));
  const squares = days.map((d) => {
    const x = round(left + d.x * step);
    const y = round(top + d.y * step);
    const i = eatenAt.get(`${d.x},${d.y}`);
    const base = `<rect x="${x}" y="${y}" width="${round(cell)}" height="${round(cell)}" rx="2.5"`;
    if (i === undefined) return `${base} fill="${COLORS.empty}"/>`;
    return `${base} fill="${COLORS.green[d.level]}" class="c" style="animation-name:c${i}"/>`;
  });

  // The bar below fills up as the snake eats.
  const barWidth = round(weeks * step - 3);
  let barX = left;
  const bar = eaten.map((d, i) => {
    const color = COLORS.green[d.level];
    const start = pct(when(d.step));
    const after = pct(when(d.step) + 0.002);
    const w = (d.count / total) * barWidth;
    css.push(`@keyframes c${i}{0%,${start}{fill:${color}}${after},${regrow}{fill:${COLORS.empty}}100%{fill:${color}}}`);
    css.push(`@keyframes b${i}{0%,${start}{opacity:0}${after},${regrow}{opacity:1}100%{opacity:0}}`);
    const part = `<rect x="${round(barX)}" y="184" width="${round(w + 0.4)}" height="9" fill="${color}" opacity="0" class="b" style="animation-name:b${i}"/>`;
    barX += w;
    return part;
  });

  const bodyColors = ["#FE428E", "#F0479F", "#DD4DB3", "#C653C8", "#AE5ADB", "#9661EA"];
  const snake = Array.from({ length: SNAKE_LENGTH }, (_, i) => {
    const size = round((cell + 2) * (1 - i * 0.075));
    const [x, y] = at(route[Math.min(route.length - 1, 14 - i)]);
    const eyes = i === 0
      ? `<circle cx="-2.6" cy="-2" r="1.9" fill="#fff"/><circle cx="2.6" cy="-2" r="1.9" fill="#fff"/><circle cx="-2.6" cy="-2" r=".9" fill="#141321"/><circle cx="2.6" cy="-2" r=".9" fill="#141321"/>`
      : "";
    const delay = i === 0 ? 0 : -round((duration - i * stepTime) * 100) / 100;
    return `<g class="s" style="animation-delay:${delay}s" transform="translate(${x} ${y})"><rect x="${-size / 2}" y="${-size / 2}" width="${size}" height="${size}" rx="${round(size * 0.34)}" fill="${bodyColors[i]}"/>${eyes}</g>`;
  }).reverse();

  const months = monthLabels(days).map(
    (m) => `<text x="${round(left + m.x * step)}" y="56" font-size="11" fill="${COLORS.muted}">${m.name}</text>`,
  );
  const weekdays = [["Mon", 1], ["Wed", 3], ["Fri", 5]].map(
    ([name, y]) => `<text x="16" y="${round(top + y * step + cell - 2)}" font-size="10" fill="${COLORS.muted}">${name}</text>`,
  );

  css.push(REDUCED_MOTION);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="t" ${FONT}><title id="t">A snake eats the green squares of a commit calendar with ${plural(total, "contribution")} in the last year</title><style>${css.join("")}</style><rect width="${width}" height="${height}" rx="6" fill="${COLORS.card}"/><text x="16" y="31" font-size="18" font-weight="600" fill="${COLORS.title}">Commit snake</text><text x="${width - 22}" y="31" font-size="14" text-anchor="end" fill="${COLORS.text}"><tspan fill="${COLORS.number}" font-weight="700">${total}</tspan> ${total === 1 ? "contribution" : "contributions"} in the last year</text>${months.join("")}${weekdays.join("")}${squares.join("")}<rect x="${left}" y="184" width="${barWidth}" height="9" rx="2" fill="${COLORS.empty}"/>${bar.join("")}${snake.join("")}</svg>`;
}

// ---------- 3D blocks ----------

function shade(hex, amount) {
  const channel = (i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * amount).toString(16).padStart(2, "0");
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

function draw3D(days) {
  const { total, activeDays, best, weeks } = summarize(days);
  const width = 860;
  const height = 412;
  const along = { x: 720 / weeks, y: 212 / weeks }; // one week to the right
  const down = { x: -8.4, y: 6.2 }; // one day towards the viewer
  const origin = { x: 99, y: 112 };
  const size = 0.84; // leaves a gap between blocks
  const point = (w, d, lift = 0) => [round(origin.x + w * along.x + d * down.x), round(origin.y + w * along.y + d * down.y - lift)];
  const shape = (...points) => `M${points.map((p) => p.join(" ")).join("L")}z`;

  const faces = (d, lift) => {
    const [a, b, c, e] = [[0, 0], [size, 0], [size, size], [0, size]].map(([w, k]) => [d.x + w, d.y + k]);
    const up = (p) => point(...p, lift);
    const ground = (p) => point(...p);
    return {
      top: shape(up(a), up(b), up(c), up(e)),
      front: shape(up(e), up(c), ground(c), ground(e)),
      side: shape(up(c), up(b), ground(b), ground(c)),
    };
  };

  const flat = days.filter((d) => d.level === 0).map((d) => faces(d, 2.5));
  const floor = [["top", 1.12], ["front", 0.85], ["side", 0.68]]
    .map(([face, light]) => `<path fill="${shade(COLORS.empty, light)}" d="${flat.map((f) => f[face]).join("")}"/>`)
    .join("");

  // Blocks at the back are drawn first, so the ones in front cover them.
  const most = best?.count ?? 1;
  const blocks = days
    .filter((d) => d.level > 0)
    .sort((a, b) => a.x - b.x || a.y - b.y)
    .map((d) => {
      const f = faces(d, 8 + 84 * (d.count / most) ** 0.85);
      const color = COLORS.green[d.level];
      const delay = Math.round(d.x * 4.5) / 100; // the wave travels from January to December
      return `<g class="k" style="animation-delay:${delay}s"><path fill="${shade(color, 0.72)}" d="${f.front}"/><path fill="${shade(color, 0.5)}" d="${f.side}"/><path fill="${color}" d="${f.top}"/></g>`;
    });

  const months = monthLabels(days).map((m) => {
    const [x, y] = point(m.x, 7.5);
    return `<text x="${x - 6}" y="${y + 12}" font-size="11" fill="${COLORS.muted}">${m.name}</text>`;
  });

  const legend = COLORS.green
    .map((color, i) => `<rect x="${58 + i * 17}" y="373" width="12" height="12" rx="2.5" fill="${color}"/>`)
    .join("");
  const facts = [
    [plural(total, "contribution"), "in the last year"],
    [plural(activeDays, "active day"), ""],
    best ? [shortDate(best.date), `was the busiest, with ${best.count}`] : null,
  ].filter(Boolean);
  const factLines = facts
    .map(([strong, rest], i) => `<text x="${width - 22}" y="${64 + i * 23}" font-size="14" text-anchor="end" fill="${COLORS.text}"><tspan fill="${COLORS.number}" font-weight="700">${strong}</tspan> ${rest}</text>`)
    .join("");

  const css = [
    ".k{transform-box:fill-box;transform-origin:50% 100%;animation:wave 7s ease-in-out infinite}",
    "@keyframes wave{0%,14%,100%{transform:scaleY(1)}7%{transform:scaleY(1.28)}}",
    REDUCED_MOTION,
  ].join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="t" ${FONT}><title id="t">3D commit calendar: ${plural(total, "contribution")} on ${plural(activeDays, "active day")} in the last year</title><style>${css}</style><rect width="${width}" height="${height}" rx="6" fill="${COLORS.card}"/><text x="${width - 22}" y="36" font-size="18" font-weight="600" text-anchor="end" fill="${COLORS.title}">Commits in 3D</text>${factLines}${floor}${months.join("")}${blocks.join("")}<text x="22" y="383" font-size="11" fill="${COLORS.muted}">Less</text>${legend}<text x="148" y="383" font-size="11" fill="${COLORS.muted}">More</text></svg>`;
}

// ---------- run ----------

const saved = JSON.parse(await readFile(new URL("unlinked-commits.json", import.meta.url), "utf8"));
const dataFlag = process.argv.indexOf("--data");
const github = dataFlag > -1
  ? JSON.parse(await readFile(process.argv[dataFlag + 1], "utf8"))
  : await fetchFromGitHub(process.env.GITHUB_LOGIN, saved.publicReposCheckedUntil);

const unlinked = addUp(saved.days, github.unlinked);
const days = withLevels(github.days.map((d) => ({ ...d, count: d.count + (unlinked[d.date] ?? 0) })));
const history = addUp(github.history, unlinked);
const today = days.at(-1).date;

const pictures = {
  "commit-snake.svg": drawSnake(days),
  "commit-3d.svg": draw3D(days),
  "commit-streak.svg": drawStreak(history, today),
  "commit-month.svg": drawMonth(days),
  "commit-stats.svg": drawStats(days, github.stats),
};
const assets = new URL("../assets/", import.meta.url);
await mkdir(assets, { recursive: true });
for (const [name, svg] of Object.entries(pictures)) await writeFile(new URL(name, assets), svg);

const fromGitHub = summarize(github.days).total;
const { total } = summarize(days);
console.log(`Drew ${plural(total, "contribution")} for the last year: ${fromGitHub} from GitHub's calendar and ${total - fromGitHub} it can't link to me.`);
