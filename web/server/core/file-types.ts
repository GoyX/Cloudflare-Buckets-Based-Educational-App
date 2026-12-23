/**
 * The one place that says which files may be attached to a course. `check` picks the content inspection in
 * inspect/. Never add anything a browser would render or run (html, svg, scripts, installers). ZIP is absent
 * on purpose: the admin's browser unpacks it, so each file inside is checked like any other.
 */
export interface FileType { mime: string; check: "pdf" | "ole" | "ooxml" | "odf" | "rtf" | "text" | "csv"; stream?: string; altStream?: string; part?: string }
const OOXML = "application/vnd.openxmlformats-officedocument";
const ODF = "application/vnd.oasis.opendocument";
export const TYPES: Record<string, FileType> = {
  pdf: { mime: "application/pdf", check: "pdf" },
  doc: { mime: "application/msword", check: "ole", stream: "WordDocument" },
  docx: { mime: `${OOXML}.wordprocessingml.document`, check: "ooxml", part: "word/document.xml" },
  ppt: { mime: "application/vnd.ms-powerpoint", check: "ole", stream: "PowerPoint Document" },
  pptx: { mime: `${OOXML}.presentationml.presentation`, check: "ooxml", part: "ppt/presentation.xml" },
  xls: { mime: "application/vnd.ms-excel", check: "ole", stream: "Workbook", altStream: "Book" },
  xlsx: { mime: `${OOXML}.spreadsheetml.sheet`, check: "ooxml", part: "xl/workbook.xml" },
  odt: { mime: `${ODF}.text`, check: "odf" },
  odp: { mime: `${ODF}.presentation`, check: "odf" },
  ods: { mime: `${ODF}.spreadsheet`, check: "odf" },
  rtf: { mime: "application/rtf", check: "rtf" },
  txt: { mime: "text/plain", check: "text" },
  csv: { mime: "text/csv", check: "csv" },
};
/** ZIP can be switched off like a type, although it is never stored. */
export const FILE_TYPES = [...Object.keys(TYPES), "zip"];
export const extensionOf = (name: string) => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toLowerCase() ?? "";
