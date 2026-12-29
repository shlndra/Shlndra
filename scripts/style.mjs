// Colours and small helpers shared by every picture in the commit tracker.

export const COLORS = {
  card: "#141321",
  title: "#FE428E",
  number: "#F8D847",
  text: "#A9FEF7",
  muted: "#8B88B5",
  empty: "#2B2950",
  green: ["#2B2950", "#14713F", "#1FA354", "#37D273", "#8BFFB0"], // level 0 to 4
};
export const FONT = `font-family="'Segoe UI', Ubuntu, 'Helvetica Neue', Arial, sans-serif"`;
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const REDUCED_MOTION = "@media (prefers-reduced-motion:reduce){*{animation:none!important}.moving{display:none}}";

export const round = (n) => Math.round(n * 10) / 10;
export const pct = (n) => `${Math.round(n * 10000) / 100}%`;
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const shortDate = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
