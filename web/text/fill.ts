/** "{name} ..." with its values put in. */
export const fill = (template: string, values: Record<string, string | number>) => template.replace(/\{(\w+)\}/g, (whole, key) => (key in values ? String(values[key]) : whole));
/** Arabic nouns change with the number (1, 2, 3-10, 11 and more); English needs two forms, written into the same four places. */
export interface Forms { one: string; two: string; few: string; many: string }
export const count = (n: number, forms: Forms) => (n === 1 ? forms.one : n === 2 ? forms.two : fill(n % 100 >= 3 && n % 100 <= 10 ? forms.few : forms.many, { n }));
/** 3725 -> "1:02:05" */
export const clock = (seconds: number) => {
  const total = Math.max(0, Math.round(seconds || 0));
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), String(total % 60).padStart(2, "0")];
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};
export const bytes = (size: number) => (size < 1024 ? `${size} B` : size < 1048576 ? `${Math.round(size / 1024)} KB` : size < 1073741824 ? `${(size / 1048576).toFixed(1)} MB` : `${(size / 1073741824).toFixed(2)} GB`);
